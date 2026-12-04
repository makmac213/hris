// Storage boundary. Services only talk to a Repository, so the same rules run on the in-memory store
// (development, tests) and on Supabase (production).
import "server-only";

import type { ApprovalSettings, AuditEntry, Database, Organization, PayrollSettings, ScheduleSettings, SsoDomain } from "@/lib/types";

/** Tables that hold rows. `payroll_settings`, `schedule_settings` and `approval_settings` are one object per organization, with their own methods. */
export type Table = { [K in keyof Database]: Database[K] extends unknown[] ? K : never }[keyof Database];
/** Settings objects (one row per organization) read and written through `putSettings`. Newer modules add theirs here. */
export type SettingsKey = "loan_settings" | "employer_registration" | "timekeeping_settings";
export type Row<T extends Table> = Database[T][number];

export type ApiScope =
  | "employees:read" | "employees:write" | "time:write" | "requests:read" | "requests:write"
  | "payroll:read" | "payroll:write" | "leave:read" | "schedule:read" | "schedule:write" | "reports:read"
  // Sensitive records get their own scopes, so a directory or BI key doesn't see them (security audit M2).
  | "documents:read" | "documents:write" | "documents:sensitive" | "discipline:read" | "discipline:write"
  | "benefits:read" | "benefits:write" | "offboarding:read" | "offboarding:write";

export interface ApiKey {
  id: string;
  organization_id: string;
  name: string;
  prefix: string; // first 12 characters, for display
  hash: string; // SHA-256 of the full key, hex
  scopes: ApiScope[];
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

export interface PendingSignup {
  id: string;
  email: string; // lowercase
  token_hash: string; // hex SHA-256 of the emailed token
  payload: unknown; // the sign-up form, checked again on confirmation
  created_at: string;
  expires_at: string;
  used_at: string | null;
}

export interface StoredResponse { status: number; body: unknown; created_at: string }

export interface Repository {
  readonly kind: "memory" | "supabase";
  /** Every row the caller's organization can see. The engines (payroll, leave, tax) work on this snapshot. */
  snapshot(orgId: string): Promise<Database>;
  insert<T extends Table>(table: T, row: Row<T>): Promise<Row<T>>;
  /** Updates rows whose `key` column equals `value`. Returns the updated rows. */
  update<T extends Table>(table: T, key: keyof Row<T> & string, value: string, patch: Partial<Row<T>>): Promise<Row<T>[]>;
  /** Inserts rows, replacing any with the same id. */
  upsert<T extends Table>(table: T, rows: Row<T>[]): Promise<Row<T>[]>;
  /** Deletes rows whose `key` column is one of `values`. Returns how many went. */
  remove<T extends Table>(table: T, key: keyof Row<T> & string, values: string[]): Promise<number>;
  updateSettings(orgId: string, patch: Partial<PayrollSettings>): Promise<void>;
  updateScheduleSettings(orgId: string, patch: Partial<ScheduleSettings>): Promise<ScheduleSettings>;
  updateApprovalSettings(orgId: string, patch: Partial<ApprovalSettings>): Promise<ApprovalSettings>;
  /** Merges a patch into one organization's settings object and returns the result. */
  putSettings<K extends SettingsKey>(orgId: string, key: K, patch: Partial<Database[K]>): Promise<Database[K]>;
  /** Add change-log entries. Postgres writes its own from a trigger (migration 0010), so there this does nothing. */
  appendAudit(orgId: string, entries: AuditEntry[]): Promise<void>;
  newId(prefix: string): string;

  findEmployeeByUser(userId: string): Promise<{ employeeId: string; orgId: string } | null>;
  findApiKey(hash: string): Promise<ApiKey | null>;
  touchApiKey(id: string, at: string): Promise<void>;

  getIdempotent(scope: string, key: string, now: string): Promise<StoredResponse | null>; // only keys saved in the 24 hours before now
  putIdempotent(scope: string, key: string, res: StoredResponse): Promise<void>;

  /** The company's account row (name, plan, status, sign-in settings). */
  updateOrganization(orgId: string, patch: Partial<Organization>): Promise<Organization>;
}

/** Lookups across every company, for signing in and signing up. Never handed to a request's services. */
export interface SystemRepository {
  findEmployeeByUser(userId: string): Promise<{ employeeId: string; orgId: string } | null>;
  findApiKey(hash: string): Promise<ApiKey | null>;
  touchApiKey(id: string, at: string): Promise<void>;
  /** Whether any company has an employee with this work email (lowercase). */
  workEmailTaken(email: string): Promise<boolean>;
  /** The company that claimed a domain, if any, with its domains. */
  findDomain(domain: string): Promise<{ org: Organization; domains: SsoDomain[] } | null>;
  /** Links a sign-in account to an employee who has none yet. False if someone else got there first. */
  linkUser(orgId: string, employeeId: string, userId: string): Promise<boolean>;
  /** A sign-up waiting for its email link to be opened (docs/security-audit.md, H4). */
  savePendingSignup(p: PendingSignup): Promise<void>;
  /** The unexpired, unused sign-up for this token hash, marked used; null otherwise. */
  takePendingSignup(tokenHash: string, now: string): Promise<PendingSignup | null>;
  /** Creates a company from a new database (lib/tenants.ts). Returns its admin's employee id. */
  createTenant(db: Database): Promise<{ orgId: string; adminId: string }>;
}
