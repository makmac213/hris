// OpenAPI 3.1 spec built from the route table, so it can't drift from the code.
import "server-only";

import { z } from "zod";
import { ROUTES } from "./routes";

/** Zod's own JSON Schema, as a client sends it (defaults may be left out), without the $schema line. */
export function jsonSchema(s: z.ZodType): Record<string, unknown> {
  const { $schema: _s, ...out } = z.toJSONSchema(s, { io: "input", unrepresentable: "any", target: "draft-2020-12" }) as Record<string, unknown>;
  return out;
}

const ERROR = { $ref: "#/components/schemas/Error" };

export function openApiSpec(origin = "") {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) {
    const params = [...r.path.matchAll(/\{(.+?)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    const query = r.query ? Object.entries((jsonSchema(r.query).properties ?? {}) as Record<string, unknown>).map(([name, schema]) => ({ name, in: "query", required: false, schema })) : [];
    (paths[r.path] ??= {})[r.method.toLowerCase()] = {
      tags: [r.tag], summary: r.summary, description: `Who: ${r.who}.`,
      parameters: [...params, ...query, ...(r.method === "POST" ? [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string" } }] : [])],
      ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: jsonSchema(r.body) } } } } : {}),
      responses: {
        [r.created ? "201" : "200"]: { description: "OK", content: { "application/json": { schema: { type: "object" } } } },
        401: { description: "Missing or invalid token", content: { "application/json": { schema: ERROR } } },
        402: { description: "The account is read-only until an invoice is paid or a plan is chosen", content: { "application/json": { schema: ERROR } } },
        403: { description: "Not allowed", content: { "application/json": { schema: ERROR } } },
        404: { description: "Not found", content: { "application/json": { schema: ERROR } } },
        409: { description: "Conflicts with the current state", content: { "application/json": { schema: ERROR } } },
        422: { description: "Validation failed", content: { "application/json": { schema: ERROR } } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Halden HRIS API", version: "1.0.0", description: "Employees, time, requests, leave and Philippine payroll. See docs/api.md." },
    servers: [{ url: `${origin}/api/v1` }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "A Supabase session JWT, or an API key (hk_live_…)." } },
      schemas: {
        Error: { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" }, details: { type: "object", additionalProperties: { type: "string" } } } } } },
      },
    },
    paths,
  };
}
