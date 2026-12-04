// Starting a company: the sign-up rules and the defaults every new company gets (docs/saas.md#companies-tenants).

import { DEFAULT_EMPLOYER_REGISTRATION } from "./filings";
import type { Database, Employee, Organization, PhRegion } from "./types";
import { addDays } from "./format";
import { FREE_DOMAINS, TRIAL_DAYS, domainOf } from "./saas";
import { DEFAULT_SETTINGS } from "./payroll";
import { STATUTORY_LEAVES } from "./leave";
import { phDefaultCodes } from "./time";
import { DEFAULT_APPROVAL_SETTINGS } from "./approvals";
import { DEFAULT_LOAN_SETTINGS } from "./loans";
import { DEFAULT_DOCUMENT_TYPES } from "./documents";
import { DEFAULT_OFFENSE_TYPES } from "./discipline";
import { DEFAULT_COMPETENCIES } from "./performance";
import { DEFAULT_SCHEDULE_SETTINGS } from "./schedule";
import { probationEndFor } from "./employment";
import { seed } from "./mock-data";
import { DEFAULT_TIMEKEEPING } from "./geofence";

export interface SignupInput {
  company_name: string;
  admin: { first_name: string; last_name: string; work_email: string; job_title: string };
  region?: PhRegion; // the head office's region, for the minimum wage
}

const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `emails` is every work email already in PinoyHRIS, lowercase. */
export function validateSignup(input: SignupInput, emails: Set<string>): Record<string, string> {
  const e: Record<string, string> = {};
  if ((input.company_name ?? "").trim().length < 2) e.company_name = "The company's name.";
  if (!input.admin?.first_name?.trim()) e.first_name = "Your first name.";
  if (!input.admin?.last_name?.trim()) e.last_name = "Your last name.";
  if (!input.admin?.job_title?.trim()) e.job_title = "Your job title.";
  const w = (input.admin?.work_email ?? "").trim().toLowerCase();
  if (!email.test(w)) e.work_email = "Your work email.";
  else if (emails.has(w)) e.work_email = "This email already belongs to someone in PinoyHRIS. Sign in instead, or use another.";
  return e;
}

/** A free email domain works for the admin, but tells them single sign-on won't. */
export const signupNote = (input: SignupInput) => (FREE_DOMAINS.has(domainOf(input.admin.work_email)) ? "You can't use single sign-on with a free email domain. Add your people with company emails to use it later." : null);

/** A new company's whole database: its account, its first admin, and the Philippine defaults. */
export function newTenantDatabase(input: SignupInput, orgId: string, adminId: string, nowIso: string, newId: (prefix: string) => string = (p) => `${orgId}-${p}`): Database {
  const today = nowIso.slice(0, 10);
  const org: Organization = {
    id: orgId, name: input.company_name.trim(), legal_name: null, tin: null, billing_email: input.admin.work_email.trim().toLowerCase(), plan: "plus", next_plan: null,
    status: "trial", trial_ends_on: addDays(today, TRIAL_DAYS), cancelled_on: null, sso_provider: "password", saml_metadata_url: null, sso_idp_id: null, sso_required: false, created_at: nowIso,
  };
  const region = input.region ?? "NCR";
  const loc = { id: newId("loc"), organization_id: orgId, name: "Head office", city: null, country_code: "PH", timezone: "Asia/Manila", is_remote: false, ph_region: region };
  const dep = { id: newId("dep"), organization_id: orgId, name: "Management", head_id: adminId };
  const admin: Employee = {
    id: adminId, organization_id: orgId, employee_number: "0001", first_name: input.admin.first_name.trim(), last_name: input.admin.last_name.trim(), preferred_name: null, pronouns: null,
    work_email: input.admin.work_email.trim().toLowerCase(), phone: null, job_title: input.admin.job_title.trim(), department_id: dep.id, location_id: loc.id, client_id: null, manager_id: null,
    employment_type: "full_time", status: "active", start_date: today, end_date: null, avatar_url: null, role: "admin", shift_code_id: null,
    employment_status_ph: "probationary", probation_end_date: probationEndFor(today), standards_given_on: null, contract_end_date: null, regularized_on: null, birth_date: null,
    separation_reason: null, separation_notice_date: null,
  };
  const codes = phDefaultCodes(orgId);
  const own = <T extends object>(rows: T[]) => rows.map((r) => ({ ...r, organization_id: orgId }));
  return {
    organization: org, sso_domains: [], invoices: [], announcements: [], announcement_receipts: [],
    departments: [dep], locations: [loc], employees: [{ ...admin, shift_code_id: codes.find((c) => c.is_default)?.id ?? null }],
    employment_events: [{ id: newId("ev"), employee_id: adminId, effective_date: today, kind: "hired", job_title: admin.job_title, department_id: dep.id, note: null }],
    employee_documents: [], document_types: own(DEFAULT_DOCUMENT_TYPES), onboarding_template_tasks: seed.onboarding_template_tasks, onboarding_cases: [], onboarding_tasks: [],
    shift_codes: codes, time_records: [], compensation: [], holidays: seed.holidays.filter((h) => !h.location_ids?.length) /* nationwide only */, overtime_requests: [], correction_requests: [], extra_time_reviews: [],
    payroll_periods: seed.payroll_periods.filter((p) => p.status === "open"), payslips: [], payroll_settings: { ...DEFAULT_SETTINGS }, employee_payroll_settings: [], pay_items: [], pay_item_types: [],
    leave_types: STATUTORY_LEAVES, leave_requests: [], leave_adjustments: [], payroll_openings: [], clients: [], shift_assignments: [], schedule_settings: { ...DEFAULT_SCHEDULE_SETTINGS },
    approval_settings: { ...DEFAULT_APPROVAL_SETTINGS }, notifications: [], loans: [], loan_payments: [], loan_settings: { ...DEFAULT_LOAN_SETTINGS }, employee_statutory: [], maternity_claims: [], shift_patterns: [], timekeeping_settings: { ...DEFAULT_TIMEKEEPING }, employer_registration: { ...DEFAULT_EMPLOYER_REGISTRATION, registered_name: org.legal_name ?? org.name, tin: (org.tin ?? "").replace(/\D/g, "").slice(0, 9) },
    offense_types: own(DEFAULT_OFFENSE_TYPES), disciplinary_cases: [], competencies: own(DEFAULT_COMPETENCIES), review_cycles: [], goals: [], performance_reviews: [],
    job_openings: [], candidates: [], applications: [], interviews: [], hmo_plans: [], hmo_enrollments: [], dependents: [], claim_types: [], claims: [],
    resignations: [], offboarding_cases: [], clearance_items: [], assets: [], coe_requests: [], audit_log: [],
  };
}
