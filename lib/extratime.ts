// Time recorded outside the schedule without approved overtime (compliance review M1; docs/extra-time.md).
// Pay follows the schedule, and time outside it is paid only as approved overtime. But hours the company "suffered or
// permitted" are hours worked (Labor Code Art. 84), so before a period is finalized each such day goes to the
// person's approver, who pays it as overtime or records why it wasn't work. Pure functions shared by the app and API.

import type { Database, Employee, ExtraTimeReview, OvertimeRequest, PayrollPeriod } from "./types";
import { computePayslip, extraReviewed, periodFor } from "./payroll";
import { canApprove } from "./approvals";

export interface ExtraDay {
  employee: Employee;
  date: string;
  minutes: number;
  from: string | null; // the stretch to pay as overtime; null when it can't be placed (the day can still be marked not work)
  to: string | null;
}

export const NOT_WORK_REASONS = [
  "Stayed for personal reasons, not work",
  "Forgot to time out",
  "Waiting for a ride or the rain to stop",
] as const;

/** Days in the period with unapproved time outside the schedule and no decision yet. */
export function extraTimeIn(db: Database, period: Omit<PayrollPeriod, "status" | "finalized_at" | "finalized_by"> & Partial<PayrollPeriod>, nowIso: string): ExtraDay[] {
  const p: PayrollPeriod = { status: "open", finalized_at: null, finalized_by: null, ...period };
  return db.employees.flatMap((e) => {
    const slip = computePayslip(db, e, p, nowIso);
    if (!slip) return [];
    return slip.days
      .filter((d) => d.unapprovedExtraMin > 0 && !d.future && !extraReviewed(db, e.id, d))
      .map((d) => ({ employee: e, date: d.date, minutes: d.unapprovedExtraMin, from: d.extraFrom, to: d.extraTo }));
  });
}

/** The same, for the people this approver decides for, in every open period up to today. */
export function extraTimeFor(db: Database, approver: Employee, nowIso: string): ExtraDay[] {
  const open = db.payroll_periods.filter((p) => p.status === "open" && p.start_date <= nowIso.slice(0, 10));
  const periods = open.length ? open : [{ ...periodFor(nowIso.slice(0, 10)), status: "open" as const, finalized_at: null, finalized_by: null }];
  return periods.flatMap((p) => extraTimeIn(db, p, nowIso)).filter((x) => canApprove(db, approver, x.employee.id)).sort((a, b) => a.date.localeCompare(b.date));
}

/** One day's undecided extra time for a person, or null. */
export function extraDayOf(db: Database, employeeId: string, date: string, nowIso: string): ExtraDay | null {
  return extraTimeIn(db, periodFor(date), nowIso).find((x) => x.employee.id === employeeId && x.date === date) ?? null;
}

export type ExtraDecision = { decision: "overtime"; note?: string | null } | { decision: "not_work"; reason: string };

/** Checks a decision. Returns errors by field. */
export function validateExtraDecision(day: ExtraDay | null, d: ExtraDecision): Record<string, string> {
  if (!day) return { decision: "There's no undecided time outside the schedule on this day." };
  if (d.decision === "overtime" && (!day.from || !day.to)) return { decision: "This time can't be placed after the schedule. Ask them to file an overtime request, or mark it as not work." };
  if (d.decision === "overtime" && Date.parse(day.to!) - Date.parse(day.from!) > 12 * 3600_000) return { decision: "More than 12 hours in one stretch. Ask them to file overtime for the hours they worked, or mark it as not work." };
  if (d.decision === "not_work" && d.reason.trim().length < 5) return { reason: "Say why it wasn't work, so the record shows it." };
  return {};
}

/** An approved overtime request for the day's extra time, filed by the approver. */
export function overtimeFromExtra(day: ExtraDay, approverId: string, nowIso: string, id: string, note?: string | null): OvertimeRequest {
  return {
    id, employee_id: day.employee.id, work_date: day.date, start_at: day.from!, end_at: day.to!,
    reason: "Time recorded outside the schedule, approved at payroll review",
    status: "approved", filed_at: nowIso, decided_by: approverId, decided_at: nowIso, decision_note: note?.trim() || null,
  };
}

export function notWorkReview(day: ExtraDay, approverId: string, nowIso: string, id: string, reason: string): ExtraTimeReview {
  return { id, employee_id: day.employee.id, work_date: day.date, minutes: day.minutes, reason: reason.trim(), decided_by: approverId, decided_at: nowIso };
}

/** The written overtime policy shown to everyone when they file overtime. */
export const OVERTIME_POLICY = [
  "Overtime needs your approver's approval. File it before you work it when you can, or by the next workday.",
  "Only time your records show you worked is paid: 125% of your hourly rate on ordinary days, more on rest days and holidays.",
  "Time recorded outside your schedule without a request goes to your approver before payroll closes. They pay it as overtime or record why it wasn't work, and your payslip shows which.",
  "You can be required to work overtime only in the cases the Labor Code allows (Art. 89).",
] as const;
