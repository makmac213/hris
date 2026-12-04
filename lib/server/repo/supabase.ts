// Supabase repository. Every request uses the service-role client, scoped to one company here in code:
// every select, update, upsert and remove carries organization_id (docs/security-audit.md, C1 and H1).
// Browsers have no table privileges at all (migration 0019), so the API is the only way in.
// The unscoped instance (orgId null) is the SystemRepository: sign-in lookups and sign-up only.
// Not yet run against a live project: see docs/api.md, "Rollout".
import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_SETTINGS } from "@/lib/payroll";
import { DEFAULT_APPROVAL_SETTINGS } from "@/lib/approvals";
import type { ApprovalSettings, Database, Organization, PayrollSettings, ScheduleSettings, SsoDomain } from "@/lib/types";
import { DEFAULT_SCHEDULE_SETTINGS } from "@/lib/schedule";
import type { ApiKey, PendingSignup, Repository, Row, SettingsKey, StoredResponse, SystemRepository, Table } from "./types";
import { DEFAULT_LOAN_SETTINGS } from "@/lib/loans";
import { DEFAULT_EMPLOYER_REGISTRATION } from "@/lib/filings";
import { DEFAULT_TIMEKEEPING } from "@/lib/geofence";

/** Defaults for each settings object, used until an organization saves its own row. */
const SETTINGS_DEFAULTS: { [K in SettingsKey]: Database[K] } = { loan_settings: DEFAULT_LOAN_SETTINGS, employer_registration: DEFAULT_EMPLOYER_REGISTRATION, timekeeping_settings: DEFAULT_TIMEKEEPING };

/** App table names that differ from the SQL schema. */
const SQL_NAME: Partial<Record<Table, string>> = { correction_requests: "time_correction_requests" };
const sqlName = (t: Table) => SQL_NAME[t] ?? t;

/** Tables that hold a company's rows. Since migration 0019 every one has organization_id. */
const ORG_TABLES: Table[] = ["sso_domains", "invoices", "announcements", "announcement_receipts", "resignations", "offboarding_cases", "clearance_items", "assets", "coe_requests", "hmo_plans", "hmo_enrollments", "dependents", "claim_types", "claims", "job_openings", "candidates", "applications", "interviews", "loans", "document_types", "offense_types", "disciplinary_cases", "competencies", "review_cycles", "goals", "performance_reviews", "departments", "locations", "clients", "employees", "shift_codes", "time_records", "holidays", "payroll_periods", "payslips", "pay_item_types", "audit_log", "leave_types", "shift_assignments", "notifications", "shift_patterns"];
const EMPLOYEE_TABLES: Table[] = [
  "employment_events", "employee_documents", "onboarding_cases", "compensation", "overtime_requests", "correction_requests",
  "employee_payroll_settings", "pay_items", "leave_requests", "leave_adjustments", "payroll_openings", "loan_payments", "employee_statutory", "maternity_claims", "extra_time_reviews",
];
const OTHER_TABLES: Table[] = ["onboarding_template_tasks", "onboarding_tasks"];

function env(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. See docs/api.md, "Configuration".`);
  return v;
}

export function serviceClient(): SupabaseClient {
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
}

export class SupabaseRepository implements Repository, SystemRepository {
  readonly kind = "supabase" as const;
  /** orgId: the one company this instance may touch. null only for the SystemRepository. */
  constructor(private sb: SupabaseClient, private orgId: string | null) {}

  /** The bound company. A scoped call for any other company is a bug, so it throws. */
  private org(asked?: string): string {
    if (!this.orgId) throw new Error("This repository isn't scoped to a company.");
    if (asked && asked !== this.orgId) throw new Error(`Scoped to ${this.orgId}, asked for ${asked}.`);
    return this.orgId;
  }

  private async rows<T extends Table>(table: T, orgId: string): Promise<Row<T>[]> {
    const { data, error } = await this.sb.from(sqlName(table)).select("*").eq("organization_id", this.org(orgId));
    if (error) throw new Error(`${table}: ${error.message}`);
    return (data ?? []) as Row<T>[];
  }

  async snapshot(orgId: string): Promise<Database> {
    this.org(orgId);
    const all = [...ORG_TABLES, ...EMPLOYEE_TABLES, ...OTHER_TABLES];
    const loaded = await Promise.all(all.map((t) => this.rows(t, orgId)));
    const db = Object.fromEntries(all.map((t, i) => [t, loaded[i]])) as unknown as Database;
    const { data: org, error: orgError } = await this.sb.from("organizations").select("*").eq("id", orgId).single();
    if (orgError) throw new Error(`organizations: ${orgError.message}`);
    db.organization = org as Organization;
    const { data: settings } = await this.sb.from("payroll_settings").select("*").eq("organization_id", orgId).maybeSingle();
    db.payroll_settings = { ...DEFAULT_SETTINGS, ...(settings ?? {}) } as PayrollSettings;
    const { data: sched } = await this.sb.from("schedule_settings").select("horizon_days, short_notice_hours").eq("organization_id", orgId).maybeSingle();
    db.schedule_settings = { ...DEFAULT_SCHEDULE_SETTINGS, ...(sched ?? {}) } as ScheduleSettings;
    const { data: appr } = await this.sb.from("approval_settings").select("approver_roles").eq("organization_id", orgId).maybeSingle();
    db.approval_settings = { ...DEFAULT_APPROVAL_SETTINGS, ...(appr ?? {}) } as ApprovalSettings;
    for (const key of Object.keys(SETTINGS_DEFAULTS) as SettingsKey[]) {
      const { data: row } = await this.sb.from(key).select("*").eq("organization_id", orgId).maybeSingle();
      const { organization_id: _o, ...rest } = (row ?? {}) as Record<string, unknown>;
      (db as unknown as Record<string, unknown>)[key] = { ...SETTINGS_DEFAULTS[key], ...rest };
    }
    return db;
  }

  async insert<T extends Table>(table: T, row: Row<T>): Promise<Row<T>> {
    const { data, error } = await this.sb.from(sqlName(table)).insert({ ...row, organization_id: this.org() } as never).select().single();
    if (error) throw new Error(`${table}: ${error.message}`);
    return data as Row<T>;
  }

  async update<T extends Table>(table: T, key: keyof Row<T> & string, value: string, patch: Partial<Row<T>>): Promise<Row<T>[]> {
    const { organization_id: _ignored, ...safe } = patch as Record<string, unknown>; // a row never moves to another company
    const { data, error } = await this.sb.from(sqlName(table)).update(safe as never).eq(key as string, value).eq("organization_id", this.org()).select();
    if (error) throw new Error(`${table}: ${error.message}`);
    return (data ?? []) as Row<T>[];
  }

  async upsert<T extends Table>(table: T, rows: Row<T>[]): Promise<Row<T>[]> {
    if (!rows.length) return [];
    const org = this.org();
    // An upsert replaces by id: refuse ids that already belong to another company.
    const ids = rows.map((r) => (r as { id?: string }).id).filter((x): x is string => !!x);
    if (ids.length) {
      const { data: hits, error: e } = await this.sb.from(sqlName(table)).select("id, organization_id").in("id", ids);
      if (e) throw new Error(`${table}: ${e.message}`);
      if ((hits ?? []).some((h) => (h as { organization_id: string }).organization_id !== org)) throw new Error(`${table}: id belongs to another organization`);
    }
    const { data, error } = await this.sb.from(sqlName(table)).upsert(rows.map((r) => ({ ...r, organization_id: org })) as never[]).select();
    if (error) throw new Error(`${table}: ${error.message}`);
    return (data ?? []) as Row<T>[];
  }

  async remove<T extends Table>(table: T, key: keyof Row<T> & string, values: string[]): Promise<number> {
    if (!values.length) return 0;
    const { count, error } = await this.sb.from(sqlName(table)).delete({ count: "exact" }).in(key as string, values).eq("organization_id", this.org());
    if (error) throw new Error(`${table}: ${error.message}`);
    return count ?? 0;
  }

  async updateScheduleSettings(orgId: string, patch: Partial<ScheduleSettings>) {
    this.org(orgId);
    const { data, error } = await this.sb.from("schedule_settings").upsert({ organization_id: orgId, ...patch } as never).select("horizon_days, short_notice_hours").single();
    if (error) throw new Error(`schedule_settings: ${error.message}`);
    return { ...DEFAULT_SCHEDULE_SETTINGS, ...(data as Partial<ScheduleSettings>) };
  }

  async appendAudit() {
    // The audit trigger on each table writes the log in the same transaction (migration 0010).
  }

  async updateApprovalSettings(orgId: string, patch: Partial<ApprovalSettings>) {
    this.org(orgId);
    const { data, error } = await this.sb.from("approval_settings").upsert({ organization_id: orgId, ...patch } as never).select("approver_roles").single();
    if (error) throw new Error(`approval_settings: ${error.message}`);
    return { ...DEFAULT_APPROVAL_SETTINGS, ...(data as Partial<ApprovalSettings>) };
  }

  async putSettings<K extends SettingsKey>(orgId: string, key: K, patch: Partial<Database[K]>): Promise<Database[K]> {
    this.org(orgId);
    const { data, error } = await this.sb.from(key).upsert({ organization_id: orgId, ...patch } as never).select("*").single();
    if (error) throw new Error(`${key}: ${error.message}`);
    const { organization_id: _o, ...rest } = data as Record<string, unknown>;
    return { ...SETTINGS_DEFAULTS[key], ...rest } as Database[K];
  }

  async updateSettings(orgId: string, patch: Partial<PayrollSettings>) {
    this.org(orgId);
    const { error } = await this.sb.from("payroll_settings").upsert({ organization_id: orgId, ...patch } as never);
    if (error) throw new Error(`payroll_settings: ${error.message}`);
  }

  newId() { return crypto.randomUUID(); }

  async findEmployeeByUser(userId: string) {
    const { data } = await this.sb.from("employees").select("id, organization_id").eq("user_id", userId).maybeSingle();
    return data ? { employeeId: data.id as string, orgId: data.organization_id as string } : null;
  }

  async updateOrganization(orgId: string, patch: Partial<Organization>) {
    this.org(orgId);
    const { data, error } = await this.sb.from("organizations").update(patch as never).eq("id", orgId).select("*").single();
    if (error) throw new Error(`organizations: ${error.message}`);
    return data as Organization;
  }

  async workEmailTaken(email: string) {
    const exact = email.replace(/[\\%_]/g, (c) => `\\${c}`); // ilike, but no wildcards from the caller
    const { count } = await this.sb.from("employees").select("id", { count: "exact", head: true }).ilike("work_email", exact);
    return (count ?? 0) > 0;
  }

  async findDomain(domain: string) {
    const { data: hit } = await this.sb.from("sso_domains").select("organization_id").eq("domain", domain).maybeSingle();
    if (!hit) return null;
    const [{ data: org }, { data: domains }] = await Promise.all([
      this.sb.from("organizations").select("*").eq("id", hit.organization_id).single(),
      this.sb.from("sso_domains").select("*").eq("organization_id", hit.organization_id),
    ]);
    return org ? { org: org as Organization, domains: (domains ?? []) as SsoDomain[] } : null;
  }

  /** The company, its head office, first department and admin; then the defaults copied from the template company (migration 0018). */
  async createTenant(db: Database) {
    const { organization: org, locations: [loc], departments: [dep], employees: [admin], employment_events: [ev] } = db;
    const { error } = await this.sb.from("organizations").insert(org as never);
    if (error) throw new Error(`organizations: ${error.message}`);
    const scoped = new SupabaseRepository(this.sb, org.id);
    await scoped.insert("locations", loc);
    await scoped.insert("departments", { ...dep, head_id: null });
    await scoped.insert("employees", { ...admin, shift_code_id: null });
    await scoped.update("departments", "id", dep.id, { head_id: admin.id });
    await scoped.insert("employment_events", ev);
    const { error: rpc } = await this.sb.rpc("copy_tenant_defaults", { new_org: org.id });
    if (rpc) throw new Error(`copy_tenant_defaults: ${rpc.message}`);
    return { orgId: org.id, adminId: admin.id };
  }

  async linkUser(orgId: string, employeeId: string, userId: string) {
    const { data, error } = await this.sb.from("employees").update({ user_id: userId }).eq("id", employeeId).eq("organization_id", orgId).is("user_id", null).select("id");
    if (error) throw new Error(`employees: ${error.message}`);
    return (data ?? []).length === 1;
  }

  async savePendingSignup(p: PendingSignup) {
    const { error } = await this.sb.from("pending_signups").insert(p as never);
    if (error) throw new Error(`pending_signups: ${error.message}`);
  }

  async takePendingSignup(tokenHash: string, now: string) {
    // Marks it used in the same statement, so a link works once.
    const { data, error } = await this.sb.from("pending_signups").update({ used_at: now }).eq("token_hash", tokenHash).is("used_at", null).gt("expires_at", now).select("*").maybeSingle();
    if (error) throw new Error(`pending_signups: ${error.message}`);
    return (data as PendingSignup | null) ?? null;
  }

  async findApiKey(hash: string) {
    const { data } = await this.sb.from("api_keys").select("*").eq("hash", hash).maybeSingle();
    return (data as ApiKey | null) ?? null;
  }

  async touchApiKey(id: string, at: string) {
    await this.sb.from("api_keys").update({ last_used_at: at }).eq("id", id);
  }

  async getIdempotent(scope: string, key: string, now: string) {
    const { data } = await this.sb.from("api_idempotency").select("status, body, created_at").eq("scope", scope).eq("key", key)
      .gt("created_at", new Date(Date.parse(now) - 24 * 3600 * 1000).toISOString()).maybeSingle();
    return (data as StoredResponse | null) ?? null;
  }

  async putIdempotent(scope: string, key: string, res: StoredResponse) {
    await this.sb.from("api_idempotency").upsert({ scope, key, ...res } as never);
  }
}
