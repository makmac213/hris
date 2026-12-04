// Bearer tokens: an API key (hk_live_…), a Supabase session JWT, or, in memory mode outside production,
// a development token "dev:<employee_id>".
import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { ApiError } from "./errors";
import type { Principal } from "./context";
import { dataMode, repoFor, systemRepo } from "./repo";
import type { ApiKey, ApiScope, Repository } from "./repo/types";
import { serviceClient } from "./repo/supabase";
import { domainOf, passwordAllowed, ssoEmployee, ssoIdentityProblem, type SsoIdentity } from "@/lib/saas";
import type { User } from "@supabase/supabase-js";

export const KEY_PREFIX = "hk_live_";
export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** Creates a new API key. The full key is returned once; only its hash is stored. */
export function generateApiKey(orgId: string, name: string, scopes: ApiScope[], now: string): { key: string; row: ApiKey } {
  const key = KEY_PREFIX + randomBytes(24).toString("base64url");
  return {
    key,
    row: { id: `key-${randomBytes(6).toString("hex")}`, organization_id: orgId, name, prefix: key.slice(0, 12), hash: hashKey(key), scopes, created_at: now, expires_at: null, revoked_at: null, last_used_at: null },
  };
}

export const devTokensAllowed = () => dataMode() === "memory" && process.env.NODE_ENV !== "production" && (process.env.PINOYHRIS_DEV_TOKENS ?? process.env.HALDEN_DEV_TOKENS) !== "0";

export interface Authenticated { principal: Principal; orgId: string; repo: Repository }

export async function authenticate(header: string | null, now: string): Promise<Authenticated> {
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) throw new ApiError("unauthenticated", "Send an Authorization: Bearer token.");
  const sys = systemRepo();

  if (token.startsWith(KEY_PREFIX)) {
    const key = await sys.findApiKey(hashKey(token));
    if (!key || key.revoked_at || (key.expires_at && key.expires_at < now)) throw new ApiError("unauthenticated", "This API key isn't valid.");
    await sys.touchApiKey(key.id, now);
    return { principal: { kind: "key", key }, orgId: key.organization_id, repo: repoFor(key.organization_id) };
  }

  let userId: string | null = null;
  let sso: { email: string; provider: string; user: User } | null = null;
  if (token.startsWith("dev:")) {
    if (!devTokensAllowed()) throw new ApiError("unauthenticated", "Development tokens are turned off here.");
    userId = token.slice(4);
  } else if (dataMode() === "supabase") {
    const { data, error } = await serviceClient().auth.getUser(token);
    if (error || !data.user) throw new ApiError("unauthenticated", "Your session has expired. Sign in again.");
    userId = data.user.id;
    sso = { email: data.user.email ?? "", provider: String(data.user.app_metadata?.provider ?? "email"), user: data.user };
  } else {
    throw new ApiError("unauthenticated", "Unknown token.");
  }

  let link = await sys.findEmployeeByUser(userId);
  if (!link && sso && sso.provider !== "email") link = await linkSsoUser(userId, sso.user);
  if (!link) throw new ApiError("forbidden", "This account isn't linked to an employee.");
  const repo = repoFor(link.orgId);
  const db = await repo.snapshot(link.orgId);
  const employee = db.employees.find((e) => e.id === link!.employeeId);
  if (!employee || employee.status === "offboarded") throw new ApiError("forbidden", "This employee no longer has access.");
  if (sso?.provider === "email" && !passwordAllowed(db.organization, db.sso_domains, employee.work_email)) throw new ApiError("forbidden", "Your company signs in with single sign-on. Use it instead of a password.");
  return { principal: { kind: "user", employee, role: employee.role }, orgId: link.orgId, repo };
}

/** What the identity providers said about this Supabase user, for the provider the company uses. */
export function identityOf(user: Pick<User, "email" | "email_confirmed_at" | "identities">, wanted: string): SsoIdentity | null {
  const email = (user.email ?? "").trim().toLowerCase();
  const ids = user.identities ?? [];
  const id = ids.find((i) => i.provider === wanted) ?? ids.find((i) => i.provider === "azure" || i.provider === "google" || i.provider.startsWith("sso:"));
  if (!id) return null;
  const data = (id.identity_data ?? {}) as Record<string, unknown>;
  const claims = (data.custom_claims ?? {}) as Record<string, unknown>;
  const iss = String(data.iss ?? "");
  const tid = String(claims.tid ?? data.tid ?? iss.match(/login\.microsoftonline\.com\/([0-9a-f-]{36})\//i)?.[1] ?? "") || null;
  const idEmail = String(data.email ?? email).trim().toLowerCase();
  return {
    provider: id.provider, email: idEmail, tenantId: tid,
    emailVerified: !!user.email_confirmed_at && data.email_verified !== false && idEmail === email,
  };
}

const SUPABASE_PROVIDER = (org: { sso_provider: string; sso_idp_id: string | null }) =>
  org.sso_provider === "microsoft" ? "azure" : org.sso_provider === "saml" ? `sso:${org.sso_idp_id ?? ""}` : org.sso_provider;

/**
 * The first single sign-on: link the account to the employee with the same work email on a verified domain
 * (docs/saas.md), but only through the company's own provider with a verified email (docs/security-audit.md, H2).
 */
async function linkSsoUser(userId: string, user: User): Promise<{ employeeId: string; orgId: string } | null> {
  const email = user.email ?? "";
  const hit = await systemRepo().findDomain(domainOf(email));
  if (!hit) return null;
  const identity = identityOf(user, SUPABASE_PROVIDER(hit.org));
  const problem = identity ? ssoIdentityProblem(hit.org, identity) : "Sign in with your company's provider.";
  if (problem) throw new ApiError("forbidden", problem);
  const db = await repoFor(hit.org.id).snapshot(hit.org.id);
  const e = ssoEmployee(db, email);
  if ("refused" in e) throw new ApiError("forbidden", e.refused);
  if (!(await systemRepo().linkUser(hit.org.id, e.id, userId))) throw new ApiError("forbidden", "This employee is already linked to another account. Ask HR.");
  return { employeeId: e.id, orgId: hit.org.id };
}
