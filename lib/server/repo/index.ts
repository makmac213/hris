// Picks the storage from PINOYHRIS_DATA (or the older HALDEN_DATA): "memory" (default) or "supabase".
import "server-only";

import { MemoryRepository } from "./memory";
import { SupabaseRepository, serviceClient } from "./supabase";
import type { PendingSignup, Repository, SystemRepository } from "./types";
import type { Database } from "@/lib/types";
import { ORG_ID } from "@/lib/mock-data";
import { resetRateLimits } from "../ratelimit";
import { resetMemoryObjects } from "../storage";

export type DataMode = "memory" | "supabase";
export const dataMode = (): DataMode => ((process.env.PINOYHRIS_DATA ?? process.env.HALDEN_DATA) === "supabase" ? "supabase" : "memory");

// In memory, each company is its own MemoryRepository; the sample company is the default one.
const tenants = new Map<string, MemoryRepository>();
const pendingSignups = new Map<string, PendingSignup>();
export function memoryRepo(): MemoryRepository {
  let m = tenants.get(ORG_ID);
  if (!m) { m = new MemoryRepository(); tenants.set(ORG_ID, m); }
  return m;
}
/** Tests start from a fresh copy of the sample company, and no other companies. */
export function resetMemoryRepo(repo?: MemoryRepository) {
  tenants.clear();
  pendingSignups.clear();
  resetRateLimits();
  resetMemoryObjects();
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
  async linkUser() { return true; } // in memory an employee's id is their user id
  async savePendingSignup(p: PendingSignup) { pendingSignups.set(p.token_hash, p); }
  async takePendingSignup(tokenHash: string, now: string) {
    const p = pendingSignups.get(tokenHash);
    if (!p || p.used_at || p.expires_at <= now) return null;
    const used = { ...p, used_at: now };
    pendingSignups.set(tokenHash, used);
    return used;
  }
  async createTenant(db: Database) {
    tenants.set(db.organization.id, new MemoryRepository(db));
    return { orgId: db.organization.id, adminId: db.employees[0].id };
  }
}

/** Storage used to check credentials and start companies: lookups across every company. */
export function systemRepo(): SystemRepository {
  return dataMode() === "memory" ? new MemorySystem() : new SupabaseRepository(serviceClient(), null);
}

/**
 * Storage for one request, bound to one company. In Supabase it's the service role with every query scoped to
 * this company in code; browsers have no table access of their own (docs/security-audit.md, C1).
 */
export function repoFor(orgId: string = ORG_ID): Repository {
  if (dataMode() === "memory") {
    const t = tenant(orgId);
    if (!t) throw new Error(`Unknown organization ${orgId}`);
    return t;
  }
  return new SupabaseRepository(serviceClient(), orgId);
}

export type { Repository, SystemRepository } from "./types";
