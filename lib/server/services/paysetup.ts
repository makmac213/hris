// Payroll and leave setup (docs/web-sign-in.md, step 2, part 3): company payroll settings, each person's pay and
// contribution overrides, pay items and their types, leave policies and balance adjustments. Admin and HR only,
// because all of it changes what people are paid. Each write keeps the same limits the screens enforce.
import "server-only";

import { z } from "zod";
import type { Compensation, EmployeePayrollSettings, LeaveAdjustment, LeaveType, PayItem, PayItemType } from "@/lib/types";
import { type Ctx, requirePrivileged, requireSomeoneElse, selfId } from "../context";
import { conflict, invalid, notFound } from "../errors";
import { isoDate, parse, patchOf } from "../validate";

const peso = z.number().finite().min(0).max(100_000_000);
const text = (max: number) => z.string().trim().max(max);

const EARNING = ["taxable_allowance", "de_minimis", "other_benefit", "commission", "reimbursement", "adjustment"] as const;
const DEDUCTION = ["sss_loan", "pagibig_loan", "company_loan", "union_dues", "insurance", "loss_damage", "other_authorized"] as const;
const DE_MINIMIS = ["rice", "laundry", "medical_dependents", "uniform", "medical_assistance", "achievement_award", "christmas_gift", "cba_incentive", "ot_meal"] as const;
const SCHEDULE = ["every_cutoff", "first_cutoff", "second_cutoff", "once"] as const;
const TIMING = ["split", "first_cutoff", "second_cutoff"] as const;

/** Earnings take earning categories and deductions deduction ones; only de minimis earnings name a de minimis kind. */
function checkCategory(direction: "earning" | "deduction", category: string, deMinimis: string | null) {
  const allowed: readonly string[] = direction === "earning" ? EARNING : DEDUCTION;
  if (!allowed.includes(category)) throw invalid({ category: `That category isn't for ${direction === "earning" ? "earnings" : "deductions"}.` });
  if (category === "de_minimis" && !deMinimis) throw invalid({ de_minimis_kind: "Say which de minimis benefit this is." });
  if (category !== "de_minimis" && deMinimis) throw invalid({ de_minimis_kind: "Only de minimis benefits have a kind." });
}

async function employee(ctx: Ctx, id: string) {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const e = db.employees.find((x) => x.id === id);
  if (!e) throw notFound("Employee");
  return { db, e };
}

// ---- Company payroll settings ----------------------------------------------------------

export const PayrollSettingsBody = z.object({
  use_regional_minimum_wage: z.boolean(), workdays_per_year: z.union([z.literal(261), z.literal(313), z.literal(365)]),
  minimum_wage_daily: z.number().finite().positive().max(100_000), minimum_wage_label: text(120),
  contribution_timing: z.enum(TIMING), sss_basis: z.enum(["monthly_rate", "actual_compensation"]),
  employer_pays_sss: z.boolean(), employer_pays_philhealth: z.boolean(), employer_pays_pagibig: z.boolean(),
  pay_unworked_special_days: z.boolean(), deduct_managerial_tardiness: z.boolean(), thirteenth_month_for_managerial: z.boolean(),
}).partial().strict();

export async function getPayrollSettings(ctx: Ctx) {
  requirePrivileged(ctx, "payroll:read");
  return (await ctx.repo.snapshot(ctx.orgId)).payroll_settings;
}

export async function patchPayrollSettings(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const patch = parse(PayrollSettingsBody, body);
  await ctx.repo.updateSettings(ctx.orgId, patch);
  return (await ctx.repo.snapshot(ctx.orgId)).payroll_settings;
}

// ---- One person's pay ----------------------------------------------------------------------

export const EmployeePayrollBody = z.object({
  employer_pays_sss: z.boolean().nullable(), employer_pays_philhealth: z.boolean().nullable(), employer_pays_pagibig: z.boolean().nullable(),
  pagibig_voluntary: peso,
}).partial().strict();

/** Null means "use the company setting". */
export async function putEmployeePayroll(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const patch = parse(EmployeePayrollBody, body);
  const { db } = await employee(ctx, id);
  requireSomeoneElse(ctx, db, id, "pay");
  const existing = db.employee_payroll_settings.find((s) => s.employee_id === id);
  if (existing) return (await ctx.repo.update("employee_payroll_settings", "employee_id", id, patch))[0];
  const row: EmployeePayrollSettings = { employee_id: id, employer_pays_sss: null, employer_pays_philhealth: null, employer_pays_pagibig: null, pagibig_voluntary: 0, ...patch };
  return ctx.repo.insert("employee_payroll_settings", row);
}

export const CompensationBody = z.object({ pay_basis: z.enum(["monthly", "hourly"]), rate: z.number().finite().positive().max(100_000_000), is_managerial: z.boolean() }).partial().strict();

export async function patchCompensation(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const patch = parse(CompensationBody, body);
  const { db } = await employee(ctx, id);
  requireSomeoneElse(ctx, db, id, "pay");
  if (!db.compensation.some((c) => c.employee_id === id)) throw conflict("No pay is on file for this person yet.");
  const rows = await ctx.repo.update("compensation", "employee_id", id, patch as Partial<Compensation>);
  return rows[0];
}

// ---- Pay items ---------------------------------------------------------------------------------

export const PayItemBody = z.object({
  type_id: z.string().nullable().default(null), employee_id: z.string(), direction: z.enum(["earning", "deduction"]),
  category: z.enum([...EARNING, ...DEDUCTION]), de_minimis_kind: z.enum(DE_MINIMIS).nullable().default(null), label: text(120).min(1, "Name the item."),
  amount: peso, schedule: z.enum(SCHEDULE), start_date: isoDate, end_date: isoDate.nullable().default(null),
  installments: z.number().int().min(1).max(600).nullable().default(null), authorization: text(300).nullable().default(null),
}).strict();

export async function addPayItem(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const input = parse(PayItemBody, body);
  const { db } = await employee(ctx, input.employee_id);
  requireSomeoneElse(ctx, db, input.employee_id, "pay");
  checkCategory(input.direction, input.category, input.de_minimis_kind);
  if (input.type_id && !db.pay_item_types.some((t) => t.id === input.type_id)) throw invalid({ type_id: "Unknown pay item type." });
  if (input.end_date && input.end_date < input.start_date) throw invalid({ end_date: "The end can't be before the start." });
  const row: PayItem = { ...input, authorization: input.authorization || null, id: ctx.repo.newId("pi"), created_by: selfId(ctx) ?? "api", created_at: ctx.now };
  return ctx.repo.insert("pay_items", row);
}

export const EndPayItemBody = z.object({ end_date: isoDate }).strict();
/** Items are never deleted, so past payslips stay explainable: they end. */
export async function endPayItem(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const { end_date } = parse(EndPayItemBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const item = db.pay_items.find((p) => p.id === id);
  if (!item) throw notFound("Pay item");
  requireSomeoneElse(ctx, db, item.employee_id, "pay");
  return (await ctx.repo.update("pay_items", "id", id, { end_date }))[0];
}

export const PayItemTypeBody = z.object({
  name: text(120).min(1, "Give it the name people will see on payslips."), direction: z.enum(["earning", "deduction"]), category: z.enum([...EARNING, ...DEDUCTION]),
  de_minimis_kind: z.enum(DE_MINIMIS).nullable().default(null), description: text(400).nullable().default(null), default_amount: peso.nullable().default(null),
  default_schedule: z.enum(SCHEDULE), applies_to: z.enum(["individual", "all", "rank_and_file", "managerial"]).default("individual"),
  counts_for_13th: z.boolean().default(false), active: z.boolean().default(true),
}).strict();

function checkType(t: Omit<PayItemType, "id" | "is_statutory">) {
  checkCategory(t.direction, t.category, t.de_minimis_kind);
  if (t.direction === "deduction" && t.applies_to !== "individual") throw invalid({ applies_to: "Deductions are added person by person." });
  if (t.applies_to !== "individual" && !t.default_amount) throw invalid({ default_amount: "A type that goes to everyone needs a default amount." });
}

export async function createPayItemType(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const input = parse(PayItemTypeBody, body);
  checkType(input);
  return ctx.repo.insert("pay_item_types", { ...input, id: ctx.repo.newId("pt"), is_statutory: false });
}

/** Built-in statutory types (SSS and Pag-IBIG loans) keep their legal fields: only the name, description and active change. */
export async function updatePayItemType(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const patch = parse(patchOf(PayItemTypeBody), body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const t = db.pay_item_types.find((x) => x.id === id);
  if (!t) throw notFound("Pay item type");
  const locked = ["direction", "category", "de_minimis_kind", "applies_to", "counts_for_13th"] as const;
  if (t.is_statutory && locked.some((k) => k in patch && patch[k] !== t[k])) throw conflict("This is a statutory type. Its legal fields can't change.");
  const next = { ...t, ...patch };
  checkType(next);
  return (await ctx.repo.update("pay_item_types", "id", id, patch as Partial<PayItemType>))[0];
}

// ---- Leave policies and balances ---------------------------------------------------------------

export const LeaveTypeBody = z.object({
  name: text(120).min(1, "Name the leave as people will see it."), days: z.number().finite().positive().max(366), accrual: z.enum(["annual", "monthly", "per_event"]),
  calendar_days: z.boolean().default(false), min_service_months: z.number().finite().min(0).max(120).default(0), paid: z.boolean().default(true),
  convertible: z.boolean().default(false), carry_over_max: z.number().finite().min(0).max(366).default(0), counts_as_sil: z.boolean().default(false),
  requires_document: text(200).nullable().default(null), who: text(200).nullable().default(null), description: text(600).nullable().default(null), active: z.boolean().default(true),
}).strict();

function checkLeave(t: Pick<LeaveType, "days" | "paid" | "counts_as_sil" | "accrual">) {
  if (t.counts_as_sil && (!t.paid || t.days < 5 || t.accrual === "per_event")) throw invalid({ days: "To replace service incentive leave it must be paid and at least 5 days a year." });
}

export async function createLeaveType(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const input = parse(LeaveTypeBody, body);
  checkLeave(input);
  const row: LeaveType = { ...input, id: ctx.repo.newId("lt"), statutory: false, legal_basis: null, legal_min_days: 0 };
  return ctx.repo.insert("leave_types", row);
}

/** Statutory leave can be made more generous, never less: no fewer days, no longer wait, and it stays on. */
export async function updateLeaveType(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const patch = parse(patchOf(LeaveTypeBody), body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const t = db.leave_types.find((x) => x.id === id);
  if (!t) throw notFound("Leave type");
  const next = { ...t, ...patch };
  if (t.statutory) {
    if (next.days < t.legal_min_days) throw invalid({ days: `The law sets at least ${t.legal_min_days} days (${t.legal_basis}). You can give more, not less.` });
    if (next.min_service_months > t.min_service_months) throw invalid({ min_service_months: `The law allows it after ${t.min_service_months} months. You can shorten the wait, not lengthen it.` });
    if (!next.active) throw invalid({ active: "Statutory leave can't be turned off." });
    if (t.paid && !next.paid) throw invalid({ paid: "This statutory leave is paid." });
    if (next.accrual !== t.accrual || next.calendar_days !== t.calendar_days) throw conflict("How statutory leave counts is set by law.");
  }
  checkLeave(next);
  return (await ctx.repo.update("leave_types", "id", id, patch as Partial<LeaveType>))[0];
}

export const LeaveAdjustmentBody = z.object({
  employee_id: z.string(), leave_type_id: z.string(), year: z.number().int().min(2000).max(2100),
  days: z.number().finite().refine((n) => n !== 0 && Number.isInteger(n * 2) && Math.abs(n) <= 366, "Enter days in halves, like 2 or -0.5."),
  note: text(300).min(3, "Say why, for the audit trail."),
}).strict();

export async function adjustLeave(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const input = parse(LeaveAdjustmentBody, body);
  const { db } = await employee(ctx, input.employee_id);
  requireSomeoneElse(ctx, db, input.employee_id, "leave balance");
  if (!db.leave_types.some((t) => t.id === input.leave_type_id)) throw invalid({ leave_type_id: "Unknown leave type." });
  const row: LeaveAdjustment = { ...input, id: ctx.repo.newId("la") };
  return ctx.repo.insert("leave_adjustments", row);
}
