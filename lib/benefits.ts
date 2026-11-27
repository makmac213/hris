// Benefits and claims: HMO plans and enrollment, dependents, expense claims paid through payroll (docs/benefits.md).

import type { Claim, ClaimStatus, ClaimType, Database, Dependent, DependentRelationship, Employee, HmoEnrollment, HmoPlan, HmoRoom, PayItem } from "./types";
import { addDays, displayName, formatDate } from "./format";
import { effectiveItems, periodFor } from "./payroll";
import { canApprove } from "./approvals";

// ---- Labels -------------------------------------------------------------------------------

export const ROOM_LABEL: Record<HmoRoom, string> = { ward: "Ward", semi_private: "Semi-private", private: "Private" };
export const RELATIONSHIP_LABEL: Record<DependentRelationship, string> = { spouse: "Spouse", child: "Child", parent: "Parent", sibling: "Sibling" };
export const CLAIM_STATUS_LABEL: Record<ClaimStatus | "paid", string> = { submitted: "Submitted", approved: "Approved", paid: "Paid", rejected: "Rejected", cancelled: "Cancelled" };
/** Age limits for HMO dependents (the usual rule in the Philippines). */
export const AGE_LIMIT: Partial<Record<DependentRelationship, number>> = { child: 21, sibling: 21, parent: 65 };
export const AGING_OUT_DAYS = 60;

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
type Viewer = Pick<Employee, "id" | "role">;
const isHr = (v: Pick<Employee, "role">) => v.role === "admin" || v.role === "hr";

export function ageOn(birth: string, date: string): number {
  const [by, bm, bd] = birth.split("-").map(Number);
  const [y, m, d] = date.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}
/** The day someone reaches an age. */
export const birthday = (birth: string, age: number) => `${Number(birth.slice(0, 4)) + age}${birth.slice(4)}`;

// ---- Eligibility --------------------------------------------------------------------------

export const onProbation = (e: Employee) => e.employment_status_ph === "probationary";

/** Why a person can't have this plan, or null. Contractors and interns never; "regular" plans wait out probation. */
export function planBlocker(db: Database, plan: Pick<HmoPlan, "eligibility">, e: Employee): string | null {
  if (e.status === "offboarded") return "No longer with the company.";
  if (!db.locations.find((l) => l.id === e.location_id)?.ph_region) return "HMO plans cover people in Philippine branches.";
  if (e.employment_type === "contractor" || e.employment_type === "intern") return "Contractors and interns aren't covered.";
  if (plan.eligibility === "regular" && onProbation(e)) return "This plan is for regular employees. They're still on probation.";
  return null;
}

/** Coverage ends on the enrollment's end date, or the person's last day, whichever is first. */
export function enrollmentEnd(db: Database, x: HmoEnrollment): string | null {
  const last = db.employees.find((e) => e.id === x.employee_id)?.end_date ?? null;
  return [x.end_date, last].filter(Boolean).sort()[0] ?? null;
}

/** The current or upcoming enrollment. */
export const activeEnrollment = (db: Database, employeeId: string, date: string) =>
  db.hmo_enrollments.filter((x) => x.employee_id === employeeId && (!enrollmentEnd(db, x) || enrollmentEnd(db, x)! >= date)).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];

// ---- Dependents ---------------------------------------------------------------------------

export const hasSpouse = (db: Database, employeeId: string, exceptId?: string) =>
  db.dependents.some((d) => d.employee_id === employeeId && d.relationship === "spouse" && d.status !== "returned" && d.id !== exceptId);

/** Still within the age limit on a date. */
export const coverable = (d: Pick<Dependent, "relationship" | "birth_date">, date: string) => {
  const limit = AGE_LIMIT[d.relationship];
  return !limit || ageOn(d.birth_date, date) < limit;
};

export interface DependentInput { first_name: string; last_name: string; relationship: DependentRelationship; birth_date: string; proof?: string | null }

export function validateDependent(db: Database, employeeId: string, input: DependentInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!input.first_name?.trim()) e.first_name = "First name.";
  if (!input.last_name?.trim()) e.last_name = "Last name.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.birth_date ?? "") || input.birth_date > today) e.birth_date = "Their birth date.";
  else if (!coverable(input, today)) e.birth_date = `${({ child: "Children", sibling: "Siblings", parent: "Parents" } as Record<string, string>)[input.relationship]} are covered until they turn ${AGE_LIMIT[input.relationship]}.`;
  const mine = db.dependents.filter((d) => d.employee_id === employeeId && d.status !== "returned");
  if (input.relationship === "spouse" && hasSpouse(db, employeeId)) e.relationship = "A spouse is already declared.";
  if ((input.relationship === "parent" || input.relationship === "sibling") && hasSpouse(db, employeeId)) e.relationship = "Parents and siblings are covered only for single employees. You have a spouse declared.";
  if (input.relationship === "parent" && mine.filter((d) => d.relationship === "parent").length >= 2) e.relationship = "Two parents are already declared.";
  if (mine.some((d) => d.first_name.toLowerCase() === input.first_name?.trim().toLowerCase() && d.last_name.toLowerCase() === input.last_name?.trim().toLowerCase() && d.birth_date === input.birth_date)) e.first_name = "Already declared.";
  if (input.relationship !== "child" && input.relationship !== "spouse" && !input.proof?.trim()) e.proof = "Which document proves it? A birth certificate.";
  if (input.relationship === "spouse" && !input.proof?.trim()) e.proof = "The marriage certificate.";
  if (input.relationship === "child" && !input.proof?.trim()) e.proof = "The birth certificate.";
  return e;
}

export const buildDependent = (employeeId: string, input: DependentInput, id: string, orgId: string, nowIso: string, by: Viewer | null): Dependent => {
  const hr = !!by && isHr(by) && by.id !== employeeId;
  return {
    id, organization_id: orgId, employee_id: employeeId, first_name: input.first_name.trim(), last_name: input.last_name.trim(), relationship: input.relationship,
    birth_date: input.birth_date, proof: input.proof?.trim() || null, status: hr ? "approved" : "pending", note: null, filed_at: nowIso,
    decided_by: hr ? by!.id : null, decided_at: hr ? nowIso : null,
  };
};

export function validateDependentDecision(v: Viewer, d: Dependent, approve: boolean, note: string | null): Record<string, string> {
  if (!isHr(v)) return { body: "Admin or HR approves dependents." };
  if (v.id === d.employee_id) return { body: "Someone else in HR approves your own dependents." };
  if (d.status !== "pending") return { body: "Already decided." };
  if (!approve && (note ?? "").trim().length < 3) return { note: "Say what's missing, so they can fix it." };
  return {};
}

/** Covered dependents who reach the age limit within the next 60 days. */
export function agingOut(db: Database, today: string) {
  const until = addDays(today, AGING_OUT_DAYS);
  return db.hmo_enrollments.filter((x) => !enrollmentEnd(db, x) || enrollmentEnd(db, x)! >= today).flatMap((x) => x.dependent_ids.map((id) => db.dependents.find((d) => d.id === id)!)
    .filter((d) => d && AGE_LIMIT[d.relationship] && birthday(d.birth_date, AGE_LIMIT[d.relationship]!) <= until)
    .map((d) => ({ dependent: d, on: birthday(d.birth_date, AGE_LIMIT[d.relationship]!), enrollment: x })));
}

// ---- Enrollment ---------------------------------------------------------------------------

export const extraDependents = (plan: HmoPlan, count: number) => Math.max(0, count - plan.free_dependents);
/** What the employee pays a month for dependents past the free ones. */
export const employeeShare = (plan: HmoPlan, count: number) => extraDependents(plan, count) * plan.premium;
/** What the company pays a month: the employee and the free dependents. */
export const companyShare = (plan: HmoPlan, count: number) => (1 + Math.min(count, plan.free_dependents)) * plan.premium;

export interface EnrollmentInput { employee_id: string; plan_id: string; start_date: string; dependent_ids: string[]; consent_ref?: string | null }

export function validateEnrollment(db: Database, v: Viewer, input: EnrollmentInput): Record<string, string> {
  const e: Record<string, string> = {};
  if (!isHr(v)) return { body: "Admin or HR enrolls people." };
  const emp = db.employees.find((x) => x.id === input.employee_id);
  const plan = db.hmo_plans.find((p) => p.id === input.plan_id);
  if (!emp) return { employee_id: "Choose the person." };
  if (!plan || !plan.active) e.plan_id = "Choose an active plan.";
  else { const b = planBlocker(db, plan, emp); if (b) e.plan_id = b; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.start_date ?? "")) e.start_date = "When coverage starts.";
  else if (input.start_date < emp.start_date) e.start_date = `From their start date, ${formatDate(emp.start_date)}, on.`;
  const current = db.hmo_enrollments.find((x) => x.employee_id === emp.id && (!x.end_date || x.end_date >= input.start_date));
  if (current && input.start_date <= current.start_date) e.start_date = `They're covered from ${formatDate(current.start_date)}. Changes start after that.`;
  for (const id of input.dependent_ids) {
    const d = db.dependents.find((x) => x.id === id);
    if (!d || d.employee_id !== emp.id) e.dependent_ids = "Only their own dependents.";
    else if (d.status !== "approved") e.dependent_ids = `${d.first_name} isn't approved yet.`;
    else if (!coverable(d, input.start_date)) e.dependent_ids = `${d.first_name} is past the age limit.`;
  }
  if (plan && extraDependents(plan, input.dependent_ids.length) > 0 && !input.consent_ref?.trim())
    e.consent_ref = `${extraDependents(plan, input.dependent_ids.length)} past the ${plan.free_dependents} the company pays for: ${peso(employeeShare(plan, input.dependent_ids.length))} a month from their pay. That needs their signed consent (Art. 113).`;
  return e;
}

export const buildEnrollment = (input: EnrollmentInput, id: string, orgId: string, by: string, nowIso: string, payItemId: string | null): HmoEnrollment => ({
  id, organization_id: orgId, employee_id: input.employee_id, plan_id: input.plan_id, start_date: input.start_date, end_date: null, dependent_ids: [...input.dependent_ids],
  consent_ref: input.consent_ref?.trim() || null, pay_item_id: payItemId, created_by: by, created_at: nowIso,
});

/** The deduction for extra dependents, split across both cutoffs. Null when the company pays for all of them. */
export function enrollmentDeduction(plan: HmoPlan, input: EnrollmentInput, id: string, by: string, nowIso: string): PayItem | null {
  const share = employeeShare(plan, input.dependent_ids.length);
  if (!share) return null;
  return {
    id, type_id: null, employee_id: input.employee_id, direction: "deduction", category: "insurance", de_minimis_kind: null, label: `HMO dependents, ${plan.provider}`,
    amount: Math.round((share / 2) * 100) / 100, schedule: "every_cutoff", start_date: input.start_date, end_date: null, installments: null,
    authorization: input.consent_ref?.trim() || null, created_by: by, created_at: nowIso,
  };
}

/** Eligible people with no coverage today or coming. */
export function notEnrolled(db: Database, today: string) {
  const plans = db.hmo_plans.filter((p) => p.active);
  return db.employees.filter((e) => e.status !== "offboarded" && !activeEnrollment(db, e.id, today) && plans.some((p) => !planBlocker(db, p, e)))
    .sort((a, b) => displayName(a).localeCompare(displayName(b)));
}

// ---- Claims -------------------------------------------------------------------------------

export const claimBlocker = (t: ClaimType, e: Employee) =>
  !t.active ? "This claim type is closed." : e.status === "offboarded" ? "No longer with the company." : t.eligibility === "regular" && onProbation(e) ? "For regular employees, after probation." : null;

/** The year or month a claim's limit is counted in. */
export function limitWindow(t: ClaimType, date: string): [string, string] {
  if (t.limit_per === "year") return [`${date.slice(0, 4)}-01-01`, `${date.slice(0, 4)}-12-31`];
  const [y, m] = date.split("-").map(Number);
  return [`${date.slice(0, 7)}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}

/** Counted against the limit: submitted claims at their amount, approved ones at what was approved. */
export function claimUsed(db: Database, employeeId: string, t: ClaimType, date: string, exceptId?: string) {
  const [from, to] = limitWindow(t, date);
  return db.claims.filter((c) => c.employee_id === employeeId && c.type_id === t.id && c.id !== exceptId && c.expense_date >= from && c.expense_date <= to)
    .reduce((n, c) => n + (c.status === "submitted" ? c.amount : c.status === "approved" ? c.approved_amount ?? 0 : 0), 0);
}
export const claimLeft = (db: Database, employeeId: string, t: ClaimType, date: string, exceptId?: string) =>
  t.limit_amount == null ? null : Math.max(0, t.limit_amount - claimUsed(db, employeeId, t, date, exceptId));

export interface ClaimInput { type_id: string; expense_date: string; amount: number; description: string; receipt_no?: string | null; receipt_name?: string | null }

export function validateClaim(db: Database, e: Employee, input: ClaimInput, today: string): Record<string, string> {
  const err: Record<string, string> = {};
  const t = db.claim_types.find((x) => x.id === input.type_id);
  if (!t) return { type_id: "Choose what you're claiming." };
  const b = claimBlocker(t, e);
  if (b) err.type_id = b;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expense_date ?? "") || input.expense_date > today) err.expense_date = "The date on the receipt, today or earlier.";
  else if (input.expense_date < addDays(today, -t.file_within_days)) err.expense_date = `Claims are filed within ${t.file_within_days} days of the expense. This one was due ${formatDate(addDays(input.expense_date, t.file_within_days))}.`;
  if (!(input.amount > 0)) err.amount = "How much?";
  else if (!err.expense_date) {
    const left = claimLeft(db, e.id, t, input.expense_date);
    if (left != null && input.amount > left) err.amount = left > 0 ? `Only ${peso(left)} is left of your ${peso(t.limit_amount!)} ${t.limit_per === "year" ? "yearly" : "monthly"} limit.` : `You've used your ${peso(t.limit_amount!)} ${t.limit_per === "year" ? "yearly" : "monthly"} limit.`;
  }
  if ((input.description ?? "").trim().length < 5) err.description = "What was it for?";
  if (t.receipt_required && (!input.receipt_no?.trim() || !input.receipt_name?.trim())) err.receipt_no = "The receipt's number and a photo or scan.";
  else if (input.receipt_no?.trim() && db.claims.some((c) => c.type_id === t.id && c.status !== "cancelled" && c.status !== "rejected" && c.receipt_no?.toLowerCase() === input.receipt_no!.trim().toLowerCase()))
    err.receipt_no = "This receipt number is already on another claim.";
  return err;
}

export const buildClaim = (e: Employee, input: ClaimInput, id: string, orgId: string, nowIso: string): Claim => ({
  id, organization_id: orgId, employee_id: e.id, type_id: input.type_id, expense_date: input.expense_date, amount: Math.round(input.amount * 100) / 100,
  description: input.description.trim(), receipt_no: input.receipt_no?.trim() || null, receipt_name: input.receipt_name?.trim() || null, status: "submitted",
  approved_amount: null, decision_note: null, filed_at: nowIso, decided_by: null, decided_at: null, pay_item_id: null,
});

export interface ClaimDecision { approve: boolean; amount?: number | null; note?: string | null }

export function validateClaimDecision(db: Database, v: Employee, c: Claim, d: ClaimDecision): Record<string, string> {
  if (!canApprove(db, v, c.employee_id)) return { body: v.id === c.employee_id ? "Someone else decides your own claims." : "You don't approve this person's claims." };
  if (c.status !== "submitted") return { body: `This claim is ${CLAIM_STATUS_LABEL[c.status].toLowerCase()}.` };
  const amount = d.amount ?? c.amount;
  if (d.approve && (!(amount > 0) || amount > c.amount)) return { amount: `From ₱1 up to the ${peso(c.amount)} claimed.` };
  if ((!d.approve || amount < c.amount) && (d.note ?? "").trim().length < 3) return { note: d.approve ? "Say what isn't covered." : "Say why, so they know what to fix." };
  return {};
}

/** The date a reimbursement goes on payroll: today, or the start of the next period still open. */
export function payStart(db: Database, today: string) {
  let p = periodFor(today);
  while (db.payroll_periods.some((x) => x.start_date === p.start_date && x.status !== "open")) p = periodFor(addDays(p.end_date, 1));
  return p.start_date > today ? p.start_date : today;
}

export function decidedClaim(db: Database, c: Claim, d: ClaimDecision, by: string, nowIso: string, today: string, payItemId: string) {
  const t = db.claim_types.find((x) => x.id === c.type_id)!;
  if (!d.approve) return { claim: { ...c, status: "rejected" as const, decision_note: d.note!.trim(), decided_by: by, decided_at: nowIso }, payItem: null };
  const amount = Math.round((d.amount ?? c.amount) * 100) / 100;
  const payItem: PayItem = {
    id: payItemId, type_id: null, employee_id: c.employee_id, direction: "earning", category: "reimbursement", de_minimis_kind: null, label: `${t.name} claim, ${formatDate(c.expense_date)}`,
    amount, schedule: "once", start_date: payStart(db, today), end_date: null, installments: null, authorization: null, created_by: by, created_at: nowIso,
  };
  return { claim: { ...c, status: "approved" as const, approved_amount: amount, decision_note: d.note?.trim() || null, decided_by: by, decided_at: nowIso, pay_item_id: payItemId }, payItem };
}

/** The payroll period an approved claim is paid in, and whether that payslip is issued. */
export function claimPayment(db: Database, c: Claim) {
  const item = c.pay_item_id ? db.pay_items.find((p) => p.id === c.pay_item_id) : null;
  if (!item) return null;
  const p = periodFor(item.start_date);
  const issued = db.payslips.some((s) => s.employee_id === c.employee_id && s.period_id === p.id);
  return { period: p, paid: issued };
}

export const claimState = (db: Database, c: Claim): ClaimStatus | "paid" => (c.status === "approved" && claimPayment(db, c)?.paid ? "paid" : c.status);

export function claimAccess(db: Database, v: Employee, c: Claim): "self" | "hr" | "approver" | null {
  if (c.employee_id === v.id) return "self";
  if (isHr(v)) return "hr";
  if (canApprove(db, v, c.employee_id)) return "approver";
  return null;
}

// ---- One person's benefits ------------------------------------------------------------------

export function benefitsFor(db: Database, e: Employee, today: string) {
  const enrollment = activeEnrollment(db, e.id, today) ?? null;
  const plan = enrollment ? db.hmo_plans.find((p) => p.id === enrollment.plan_id) ?? null : null;
  const dependents = db.dependents.filter((d) => d.employee_id === e.id);
  const claims = db.claims.filter((c) => c.employee_id === e.id).sort((a, b) => b.filed_at.localeCompare(a.filed_at));
  const limits = db.claim_types.filter((t) => t.active && !claimBlocker(t, e)).map((t) => ({ type: t, used: claimUsed(db, e.id, t, today), left: claimLeft(db, e.id, t, today) }));
  const allowances = effectiveItems(db, e).filter((p) => p.amount > 0 && p.direction === "earning" && p.schedule !== "once" && p.start_date <= today && (!p.end_date || p.end_date >= today)
    && ["de_minimis", "taxable_allowance"].includes(p.category));
  return { enrollment, plan, dependents, claims, limits, allowances, share: plan && enrollment ? employeeShare(plan, enrollment.dependent_ids.length) : 0 };
}

/** What HR should look at: eligible people not enrolled, dependents waiting, dependents aging out, claims waiting. */
export function benefitAlerts(db: Database, v: Employee, today: string) {
  const out: { text: string; link: string; employee?: Employee }[] = [];
  if (isHr(v)) {
    const n = notEnrolled(db, today).length;
    if (n) out.push({ text: `${n} eligible ${n === 1 ? "person isn't" : "people aren't"} enrolled in an HMO plan.`, link: "/benefits" });
    for (const d of db.dependents.filter((x) => x.status === "pending" && x.employee_id !== v.id)) {
      const e = db.employees.find((x) => x.id === d.employee_id)!;
      out.push({ text: `${displayName(e)} declared ${d.first_name} ${d.last_name} (${RELATIONSHIP_LABEL[d.relationship].toLowerCase()}).`, link: "/benefits", employee: e });
    }
    for (const a of agingOut(db, today)) {
      const e = db.employees.find((x) => x.id === a.dependent.employee_id)!;
      out.push({ text: `${a.dependent.first_name}, ${displayName(e)}'s ${RELATIONSHIP_LABEL[a.dependent.relationship].toLowerCase()}, reaches the age limit ${formatDate(a.on)}.`, link: "/benefits", employee: e });
    }
  }
  return out;
}

export const claimsToDecide = (db: Database, v: Employee) => db.claims.filter((c) => c.status === "submitted" && canApprove(db, v, c.employee_id));
