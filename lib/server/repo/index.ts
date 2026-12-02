// Picks the storage from HALDEN_DATA: "memory" (default) or "supabase".

import { MemoryRepository } from "./memory";
import { SupabaseRepository, serviceClient, userClient } from "./supabase";
import type { Repository, SystemRepository } from "./types";
import type { Database } from "@/lib/types";
import { ORG_ID } from "@/lib/mock-data";

export type DataMode = "memory" | "supabase";
export const dataMode = (): DataMode => (process.env.HALDEN_DATA === "supabase" ? "supabase" : "memory");

// In memory, each company is its own MemoryRepository; the sample company is the default one.
const tenants = new Map<string, MemoryRepository>();
export function memoryRepo(): MemoryRepository {
  let m = tenants.get(ORG_ID);
  if (!m) { m = new MemoryRepository(); tenants.set(ORG_ID, m); }
  return m;
}
/** Tests start from a fresh copy of the sample company, and no other companies. */
export function resetMemoryRepo(repo?: MemoryRepository) {
  tenants.clear();
  const m = repo ?? new MemoryRepository();
  tenants.set(m.orgId, m);
  return m;
}
const tenant = (orgId: string) => (orgId === ORG_ID ? memoryRepo() : tenants.get(orgId));

class MemorySystem implements SystemRepository {
  private all() { memoryRepo(); return [...tenants.values()]; }
  async findEmployeeByUser(userId: string) {
    for (const t of this.all()) { const hit = await t.findEmployeeByUser(userId); if (hit) return hit; }
    return null;
  }
  async findApiKey(hash: string) { return this.all().flatMap((t) => t.keyList()).find((k) => k.hash === hash) ?? null; }
  async touchApiKey(id: string, at: string) { for (const t of this.all()) await t.touchApiKey(id, at); }
  async workEmailTaken(email: string) { return this.all().some((t) => t.peek().employees.some((e) => e.work_email.toLowerCase() === email)); }
  async findDomain(domain: string) {
    const t = this.all().find((x) => x.peek().sso_domains.some((d) => d.domain === domain));
    return t ? { org: t.peek().organization, domains: t.peek().sso_domains } : null;
  }
  async createTenant(db: Database) {
    tenants.set(db.organization.id, new MemoryRepository(db));
    return { orgId: db.organization.id, adminId: db.employees[0].id };
  }
}

/** Storage used to check credentials and start companies: lookups across every company. */
export function systemRepo(): SystemRepository {
  return dataMode() === "memory" ? new MemorySystem() : new SupabaseRepository(serviceClient(), true);
}

/** Storage for one request, as the caller: a user's session goes through row-level security. */
export function repoFor(principal: { kind: "user"; accessToken: string | null } | { kind: "key" }, orgId: string = ORG_ID): Repository {
  if (dataMode() === "memory") {
    const t = tenant(orgId);
    if (!t) throw new Error(`Unknown organization ${orgId}`);
    return t;
  }
  if (principal.kind === "user" && principal.accessToken) return new SupabaseRepository(userClient(principal.accessToken), false);
  return new SupabaseRepository(serviceClient(), true);
}

export type { Repository, SystemRepository } from "./types";
