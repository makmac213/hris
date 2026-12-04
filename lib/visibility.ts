// What one signed-in person's browser receives (docs/web-sign-in.md, docs/security-audit.md C2).
// The server builds this from the company's data and sends nothing else, so hiding a screen is never the only
// thing between a person and someone else's pay, documents or cases. The rules are the API's (lib/server/services):
// each table goes through the same access functions the API uses.

import { DEFAULT_EMPLOYER_REGISTRATION } from "./filings";
import { canApprove } from "./approvals";
import { feedFor } from "./announcements";
import { claimAccess } from "./benefits";
import { caseAccess } from "./discipline";
import { canSeeFile } from "./documents";
import { caseAccess as offboardingAccess } from "./offboarding";
import { canSeeGoals, reviewFor } from "./performance";
import { applicationAccess, applicationFor } from "./recruitment";
import type { Application, Database, DisciplinaryCase, Employee, JobOpening, Organization, PerformanceReview } from "./types";

/** Directory fields everyone sees, plus what the screens need to work (role for approvals, shift for the schedule). */
const DIRECTORY = new Set<string>([
  "id", "organization_id", "employee_number", "first_name", "last_name", "preferred_name", "pronouns", "work_email", "phone", "job_title",
  "department_id", "location_id", "client_id", "manager_id", "employment_type", "status", "start_date", "end_date", "avatar_url", "role", "shift_code_id", "rest_days",
]);

const isHr = (v: Pick<Employee, "role">) => v.role === "admin" || v.role === "hr";

/** The record as someone else sees it: directory fields only, the rest empty. */
export function directoryView(e: Employee): Employee {
  return Object.fromEntries(Object.entries(e).map(([k, val]) => [k, DIRECTORY.has(k) ? val : null])) as unknown as Employee;
}

export function visibleTo(db: Database, me: Employee, nowIso: string): Database {
  const hr = isHr(me);
  const scheduler = hr || me.role === "operations";
  const reports = new Set(db.employees.filter((e) => e.manager_id === me.id).map((e) => e.id));
  const self = (id: string) => id === me.id;
  const peers = new Set(me.manager_id ? db.employees.filter((e) => e.manager_id === me.manager_id && e.id !== me.id).map((e) => e.id) : []);
  const own = <T extends { employee_id: string }>(rows: T[]) => (hr ? rows : rows.filter((r) => self(r.employee_id)));
  /** Self, direct reports, anyone the person approves for, admin and HR: time and requests. */
  const team = (id: string) => hr || self(id) || reports.has(id) || canApprove(db, me, id);

  const employees = db.employees.map((e) => (hr || self(e.id) ? e : directoryView(e)));
  const org: Organization = hr ? db.organization : { ...db.organization, tin: null, billing_email: null };

  // Same access as caseFor (lib/discipline.ts), keeping the row's shape so the screens can work out its state.
  const cases = db.disciplinary_cases.flatMap((c): DisciplinaryCase[] => {
    const access = caseAccess(me, c);
    if (access === "full") return [c];
    if (access === "subject") return [{ ...c, reported_by: "", description: "", witnesses: null }];
    if (access === "reporter") {
      return [{
        ...c, nte_text: null, nte_possible_penalty: null, explanation: null, hearing_place: null, hearing_notes: null, preventive_reason: null,
        finding: null, penalty: null, suspension_start: null, suspension_end: null, decision_reasons: null, dropped_reason: null,
      }];
    }
    return [];
  });
  const reviews = db.performance_reviews.map((r) => reviewFor(db, me, r)).filter(Boolean) as PerformanceReview[];
  const apps = db.applications.filter((a) => applicationAccess(db, me, a));
  const appIds = new Set(apps.map((a) => a.id));
  const shownApps = apps.map((a) => {
    const v = applicationFor(db, me, a) as (Application & { candidate?: unknown; interviews?: unknown }) | null;
    if (!v) return null;
    const { candidate: _c, interviews: _i, ...row } = v;
    return { ...a, ...row } as Application;
  }).filter(Boolean) as Application[];
  const candidateIds = new Set(shownApps.map((a) => a.candidate_id));
  const openings: JobOpening[] = db.job_openings
    .filter((o) => hr || o.status === "open" || o.hiring_manager_id === me.id || o.requested_by === me.id)
    .map((o) => (hr || o.hiring_manager_id === me.id || o.requested_by === me.id ? o : { ...o, salary_min: null, salary_max: null } as unknown as JobOpening));
  const offboarding = db.offboarding_cases.filter((k) => offboardingAccess(db, me, k));
  const offIds = new Set(offboarding.map((k) => k.id));
  const fullOff = new Set(offboarding.filter((k) => offboardingAccess(db, me, k) === "hr").map((k) => k.id));
  const feed = hr ? db.announcements : feedFor(db, me, nowIso);
  const feedIds = new Set(feed.map((a) => a.id));

  return {
    ...db,
    organization: org,
    sso_domains: me.role === "admin" ? db.sso_domains : [],
    invoices: me.role === "admin" ? db.invoices : [],
    announcements: feed,
    announcement_receipts: hr ? db.announcement_receipts : db.announcement_receipts.filter((r) => self(r.employee_id) && feedIds.has(r.announcement_id)),
    employees,
    employment_events: db.employment_events.filter((r) => hr || self(r.employee_id)),
    employee_documents: db.employee_documents.filter((d) => canSeeFile(me, d.employee_id)),
    onboarding_cases: db.onboarding_cases.filter((c) => hr || self(c.employee_id) || reports.has(c.employee_id)),
    onboarding_tasks: db.onboarding_tasks.filter((t) => hr || db.onboarding_cases.some((c) => c.id === t.case_id && (self(c.employee_id) || reports.has(c.employee_id)))),
    time_records: db.time_records.filter((r) => team(r.employee_id)),
    compensation: own(db.compensation),
    overtime_requests: db.overtime_requests.filter((r) => team(r.employee_id)),
    correction_requests: db.correction_requests.filter((r) => team(r.employee_id)),
    payslips: own(db.payslips),
    employee_payroll_settings: own(db.employee_payroll_settings),
    // Government numbers and bank accounts: the person, admin and HR. The employer's registrations: admin and HR.
    employee_statutory: own(db.employee_statutory ?? []),
    employer_registration: hr ? db.employer_registration : { ...DEFAULT_EMPLOYER_REGISTRATION, registered_name: db.employer_registration?.registered_name ?? "" },
    pay_items: own(db.pay_items),
    // Operations sees approved leave for the schedule, never the reason.
    // Teammates (same manager) see each other's approved leave on the team calendar: the dates only, without type or reason.
    leave_requests: db.leave_requests.filter((r) => team(r.employee_id) || (r.status === "approved" && (scheduler || peers.has(r.employee_id))))
      .map((r) => (team(r.employee_id) ? r : scheduler ? { ...r, reason: "" } : { ...r, reason: "", leave_type_id: "", decision_note: null, decided_by: null })),
    maternity_claims: own(db.maternity_claims ?? []),
    shift_patterns: scheduler ? db.shift_patterns ?? [] : [],
    leave_adjustments: db.leave_adjustments.filter((r) => team(r.employee_id)),
    payroll_openings: own(db.payroll_openings),
    shift_assignments: db.shift_assignments.filter((a) => scheduler || self(a.employee_id) || reports.has(a.employee_id)),
    notifications: db.notifications.filter((n) => self(n.recipient_id)),
    loans: own(db.loans),
    loan_payments: own(db.loan_payments),
    disciplinary_cases: cases,
    goals: db.goals.filter((g) => canSeeGoals(db, me, g.employee_id)),
    performance_reviews: reviews,
    job_openings: openings,
    candidates: db.candidates.filter((c) => hr || candidateIds.has(c.id)),
    applications: shownApps,
    interviews: db.interviews.filter((i) => appIds.has(i.application_id) && (hr || ["manager"].includes(applicationAccess(db, me, db.applications.find((a) => a.id === i.application_id)!) ?? "") || i.interviewer_id === me.id)),
    hmo_enrollments: own(db.hmo_enrollments),
    dependents: own(db.dependents),
    claims: db.claims.filter((c) => claimAccess(db, me, c)),
    resignations: db.resignations.filter((r) => hr || self(r.employee_id) || reports.has(r.employee_id)),
    offboarding_cases: offboarding.map((k) => (fullOff.has(k.id) ? k : { ...k, exit_interview: null, final_pay_amount: null })),
    clearance_items: db.clearance_items.filter((i) => offIds.has(i.case_id)),
    assets: hr ? db.assets : db.assets.filter((a) => a.employee_id === me.id),
    coe_requests: own(db.coe_requests),
    audit_log: me.role === "admin" ? db.audit_log : [],
  };
}
