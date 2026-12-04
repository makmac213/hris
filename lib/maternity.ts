// Maternity leave and the SSS maternity benefit (RA 11210 and its IRR, SSS Circular 2019-009). The company advances
// the benefit to the employee, SSS reimburses the company, and the company pays any salary differential.
// Pure functions shared by the web app and the API. Sources and the steps in docs/maternity.md.

import type { Database, Employee, LeaveRequest, MaternityClaim, MaternityKind } from "./types";
import { addDays } from "./format";
import { sssMsc } from "./payroll";

export const MATERNITY_LEAVE_TYPE = "lt-maternity";

/** Days of leave and of benefit by kind. A solo parent gets 15 more; a miscarriage or emergency termination, 60. */
export const MATERNITY_DAYS: Record<MaternityKind, number> = { live_birth: 105, solo_parent: 120, miscarriage: 60 };
export const MATERNITY_KIND_LABEL: Record<MaternityKind, string> = {
  live_birth: "Live birth (105 days)", solo_parent: "Live birth, solo parent (120 days)", miscarriage: "Miscarriage or emergency termination (60 days)",
};

/** The regular SS salary credit is capped at ₱20,000 for benefits; the part above goes to the MPF, which doesn't count here. */
export const BENEFIT_MSC_MAX = 20000;

/** Daily benefit: the six highest monthly salary credits in the 12 months before the semester of contingency, divided by 180. */
export const averageDailySalaryCredit = (mscBasis: number) => Math.round((Math.min(BENEFIT_MSC_MAX, Math.max(0, mscBasis)) * 6 / 180) * 100) / 100;
export const benefitAmount = (c: Pick<MaternityClaim, "kind" | "msc_basis">) => Math.round((Math.min(BENEFIT_MSC_MAX, Math.max(0, c.msc_basis)) * 6 / 180) * MATERNITY_DAYS[c.kind] * 100) / 100;

/** A starting salary credit from current pay, for HR to confirm against the SSS record. */
export function suggestedMsc(db: Database, employeeId: string) {
  const comp = db.compensation.find((c) => c.employee_id === employeeId && c.on_ph_payroll);
  if (!comp) return 0;
  const monthly = comp.pay_basis === "monthly" ? comp.rate : comp.rate * 8 * 261 / 12;
  return Math.min(BENEFIT_MSC_MAX, sssMsc(monthly));
}

/**
 * The salary differential: full pay for the leave less the SSS benefit. Full pay uses the monthly rate over 30 days, because
 * maternity leave counts calendar days. Exempt employers (distressed, small retail and service, micro enterprises) pay none.
 */
export function salaryDifferential(db: Database, c: MaternityClaim) {
  if (c.differential_exempt) return 0;
  const comp = db.compensation.find((x) => x.employee_id === c.employee_id && x.on_ph_payroll);
  if (!comp) return 0;
  const monthly = comp.pay_basis === "monthly" ? comp.rate : comp.rate * 8 * 261 / 12;
  const full = monthly / 30 * MATERNITY_DAYS[c.kind];
  return Math.max(0, Math.round((full - benefitAmount(c)) * 100) / 100);
}

export type MaternityStep = "notify" | "advance" | "file" | "reimbursement" | "done";
export const STEP_LABEL: Record<MaternityStep, string> = {
  notify: "Notify SSS", advance: "Advance the benefit", file: "File for reimbursement", reimbursement: "Waiting for SSS", done: "Reimbursed",
};

export interface ClaimStatus {
  claim: MaternityClaim;
  employee: Employee | undefined;
  leave: LeaveRequest | undefined;
  benefit: number;
  differential: number;
  step: MaternityStep;
  due: string | null; // for the current step
  overdue: boolean;
  shortfall: number; // reimbursed less than advanced
}

/**
 * Where a claim stands. Notify SSS within 5 days of the employee's notice (the leave request); advance the full benefit
 * within 30 days of the leave application; file the reimbursement once the delivery is known.
 */
export function claimStatus(db: Database, c: MaternityClaim, today: string): ClaimStatus {
  const leave = c.leave_request_id ? db.leave_requests.find((r) => r.id === c.leave_request_id) : undefined;
  const filed = (leave?.filed_at ?? c.created_at).slice(0, 10);
  const benefit = benefitAmount(c);
  let step: MaternityStep, due: string | null = null;
  if (!c.notified_sss_on) { step = "notify"; due = addDays(filed, 5); }
  else if (!c.advanced_on) { step = "advance"; due = addDays(filed, 30); }
  else if (!c.claim_filed_on) { step = "file"; due = c.actual_delivery ? addDays(c.actual_delivery, 30) : null; }
  else if (!c.reimbursed_on) step = "reimbursement";
  else step = "done";
  return {
    claim: c, employee: db.employees.find((e) => e.id === c.employee_id), leave, benefit, differential: salaryDifferential(db, c),
    step, due, overdue: !!due && due < today,
    shortfall: c.reimbursed_amount !== null && c.advance_amount !== null ? Math.max(0, Math.round((c.advance_amount - c.reimbursed_amount) * 100) / 100) : 0,
  };
}

/** Approved maternity leave nobody is tracking yet. */
export const untracked = (db: Database) =>
  db.leave_requests.filter((r) => r.leave_type_id === MATERNITY_LEAVE_TYPE && r.status === "approved" && !(db.maternity_claims ?? []).some((c) => c.leave_request_id === r.id));

export interface ClaimInput {
  kind?: MaternityKind; expected_delivery?: string; actual_delivery?: string | null; msc_basis?: number;
  notified_sss_on?: string | null; advanced_on?: string | null; advance_amount?: number | null; claim_filed_on?: string | null;
  reimbursed_on?: string | null; reimbursed_amount?: number | null; differential_exempt?: boolean; note?: string | null;
}

/** Checks a change against the claim as it would be. Returns errors by field. */
export function validateClaim(next: MaternityClaim, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(next.expected_delivery)) e.expected_delivery = "Enter the expected delivery date.";
  for (const k of ["actual_delivery", "notified_sss_on", "advanced_on", "claim_filed_on", "reimbursed_on"] as const) {
    const v = next[k];
    if (v && !date.test(v)) e[k] = "Use a date.";
    else if (v && k !== "actual_delivery" && v > today) e[k] = "That date hasn't happened yet.";
  }
  if (!(next.msc_basis >= 0) || next.msc_basis > 100000) e.msc_basis = "Enter the average monthly salary credit.";
  if (next.advanced_on && !(next.advance_amount && next.advance_amount > 0)) e.advance_amount = "Enter the amount advanced.";
  if (next.advanced_on && !next.notified_sss_on) e.advanced_on = "Record the SSS notification first.";
  if (next.claim_filed_on && !next.advanced_on) e.claim_filed_on = "The company files for reimbursement after advancing the benefit.";
  if (next.claim_filed_on && !next.actual_delivery) e.actual_delivery = "The reimbursement claim needs the delivery date.";
  if (next.reimbursed_on && !next.claim_filed_on) e.reimbursed_on = "Record the claim filing first.";
  if (next.reimbursed_on && !(next.reimbursed_amount && next.reimbursed_amount > 0)) e.reimbursed_amount = "Enter the amount SSS paid.";
  return e;
}

export function newClaim(db: Database, leave: LeaveRequest, id: string, nowIso: string): MaternityClaim {
  return {
    id, employee_id: leave.employee_id, leave_request_id: leave.id, kind: "live_birth", expected_delivery: leave.start_date, actual_delivery: null,
    msc_basis: suggestedMsc(db, leave.employee_id), notified_sss_on: null, advanced_on: null, advance_amount: null, claim_filed_on: null,
    reimbursed_on: null, reimbursed_amount: null, differential_exempt: false, note: null, created_at: nowIso,
  };
}
