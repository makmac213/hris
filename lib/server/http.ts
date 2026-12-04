// The /api/v1 request pipeline: authenticate, route, validate, run, and shape every response the same way.
import "server-only";

import { actorFor, diffDatabases } from "@/lib/audit";
import { createHash, randomUUID } from "node:crypto";
import { checkLimits, clientIp, limitsFor } from "./ratelimit";
import { authenticate } from "./auth";
import { ApiError } from "./errors";
import { match } from "./routes";
import { openApiSpec } from "./openapi";
import { assertWritable } from "./services/saas";

const json = (status: number, body: unknown, requestId: string, extra: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "x-request-id": requestId, "cache-control": "no-store", ...extra },
  });

/** Request bodies are small JSON: files go to Storage through signed URLs, never through the API. */
export const MAX_BODY_BYTES = 1024 * 1024;

/** Reads the body, refusing it as soon as it passes the cap (a missing or false Content-Length doesn't get around it). */
async function readCapped(req: Request): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) throw new ApiError("payload_too_large", "The request is too large. Send at most 1 MB.");
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { await reader.cancel(); throw new ApiError("payload_too_large", "The request is too large. Send at most 1 MB."); }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const errorBody = (e: ApiError) => ({ error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } });

export async function handle(req: Request, now: () => string = () => new Date().toISOString()): Promise<Response> {
  const given = req.headers.get("x-request-id");
  const requestId = given && UUID.test(given) ? given : randomUUID();
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/v1/, "") || "/";
  try {
    if (req.method === "GET" && path === "/openapi.json") return json(200, openApiSpec(url.origin), requestId);
    const m = match(req.method, path);
    if (!m) throw new ApiError("not_found", `No route for ${req.method} ${path}.`);
    if ("allowed" in m) return json(405, { error: { code: "method_not_allowed", message: `Use ${m.allowed.join(" or ")}.` } }, requestId, { allow: m.allowed.join(", ") });

    // Rate limits before any work: per address, tighter on the open routes, and per token (valid or not).
    const auth0 = req.headers.get("authorization");
    const tokenId = auth0 ? createHash("sha256").update(auth0).digest("hex").slice(0, 32) : null;
    const limited = await checkLimits(limitsFor(clientIp(req.headers), path, tokenId));
    if (!limited.ok) return json(429, errorBody(new ApiError("rate_limited", "Too many requests. Try again shortly.")), requestId, { "retry-after": String(limited.retryAfter) });

    const at = now();
    let body: unknown = undefined;
    if (req.method !== "GET") {
      const text = await readCapped(req);
      if (text) {
        if (!(req.headers.get("content-type") ?? "").includes("application/json")) throw new ApiError("validation_failed", "Send JSON with Content-Type: application/json.");
        try { body = JSON.parse(text); } catch { throw new ApiError("validation_failed", "The body isn't valid JSON."); }
      }
    }
    if (m.route.open) return json(m.route.created ? 201 : m.route.accepted ? 202 : 200, await m.route.open(body, at, req), requestId);

    const auth = await authenticate(req.headers.get("authorization"), at);
    const ctx = { ...auth, now: at, requestId };
    if (req.method !== "GET" && !m.route.whileReadOnly) await assertWritable(ctx);

    // Idempotent retries: same key and caller, same answer, work done once.
    const idemKey = req.method === "POST" ? req.headers.get("idempotency-key") : null;
    const who = auth.principal.kind === "key" ? `key:${auth.principal.key.id}` : `user:${auth.principal.employee.id}`;
    const scope = `${who}:${req.method}:${path}`;
    if (idemKey) {
      const hit = await auth.repo.getIdempotent(scope, idemKey, at);
      if (hit) return json(hit.status, hit.body, requestId, { "idempotent-replayed": "true" });
    }

    const query = Object.fromEntries(url.searchParams);
    const before = req.method !== "GET" && auth.repo.kind === "memory" ? await auth.repo.snapshot(auth.orgId) : null;
    const result = await m.route.run(ctx, m.params, query, body);
    if (before) {
      // Who changed what (lib/audit.ts). In Postgres a trigger does this instead.
      const actor = auth.principal.kind === "key" ? { id: null, label: `API key ${auth.principal.key.prefix}` } : actorFor(auth.principal.employee);
      await auth.repo.appendAudit(auth.orgId, diffDatabases(before, await auth.repo.snapshot(auth.orgId), actor, at, () => auth.repo.newId("aud"), auth.orgId));
    }
    // A repeat of something already saved (e.g. the same punch from a second device) answers 200 with the original.
    const status = m.route.created && !(result as { duplicate?: boolean } | null)?.duplicate ? 201 : 200;
    if (idemKey) await auth.repo.putIdempotent(scope, idemKey, { status, body: result, created_at: at });
    if (result && typeof result === "object" && "__file" in result) {
      const { __file, filename, contentType } = result as { __file: string | Uint8Array; filename: string; contentType: string };
      return new Response(__file as BodyInit, { status: 200, headers: { "content-type": contentType, "content-disposition": `attachment; filename="${filename}"`, "x-request-id": requestId, "cache-control": "no-store" } });
    }
    if (result && typeof result === "object" && "__csv" in result) {
      const { __csv, filename } = result as { __csv: string; filename: string };
      return new Response(__csv, { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${filename}"`, "x-request-id": requestId, "cache-control": "no-store" } });
    }
    return json(status, result, requestId);
  } catch (e) {
    if (e instanceof ApiError) return json(e.status, errorBody(e), requestId);
    console.error(`[api] ${requestId}`, e);
    return json(500, errorBody(new ApiError("internal", "Something went wrong on our side. Quote the request ID to support.")), requestId);
  }
}
