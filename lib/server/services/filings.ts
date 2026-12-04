// Government filings, the bank file and payslip PDFs (docs/filings.md). The files are built by lib/filings.ts, the
// same code the web app's download buttons run, so the API and the screen give the same bytes.
import "server-only";

import { z } from "zod";
import type { EmployeeStatutory } from "@/lib/types";
import {
  alphalistDat, annualFilings, bankFile, bankLines, bir1601cPdf, bir2316Pdf, cleanRegistration, cleanStatutory, EMPTY_STATUTORY,
  monthlyFilings, pagibigMcrf, payslipPdf, philhealthRf1, readiness, registrationOf, sssBreakdownCsv, sssR3, thirteenthCsv, type FileOut, type FilingKind,
} from "@/lib/filings";
import { slipFor } from "@/lib/payslips";
import { type Ctx, isPrivileged, requirePrivileged, requireScope, requireSomeoneElse, selfId } from "../context";
import { forbidden, invalid, notFound } from "../errors";
import { parse } from "../validate";

/** A file answer: the HTTP layer sends the bytes with this type instead of JSON. */
export interface FileBody { __file: string | Uint8Array; filename: string; contentType: string }
const asFile = (f: FileOut): FileBody => ({ __file: f.body, filename: f.filename, contentType: f.contentType });

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-11.");
const year = z.coerce.number().int().min(2000).max(2100);

// ---- Employer registration ------------------------------------------------------------------

const t = (max: number) => z.string().trim().max(max);
export const RegistrationBody = z.object({
  registered_name: t(200), tin: t(20), branch_code: t(10), rdo_code: t(5), address: t(300), zip_code: t(8),
  sss_employer_no: t(20), philhealth_employer_no: t(20), pagibig_employer_no: t(20), payroll_bank: t(10), payroll_account_no: t(30),
  signatory_name: t(120), signatory_title: t(120), line_of_business: t(200), contact_phone: t(40),
}).partial().strict();

export async function getRegistration(ctx: Ctx) {
  requirePrivileged(ctx, "payroll:read");
  return registrationOf(await ctx.repo.snapshot(ctx.orgId));
}

export async function putRegistration(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const { value, errors } = cleanRegistration(parse(RegistrationBody, body));
  if (Object.keys(errors).length) throw invalid(errors);
  return ctx.repo.putSettings(ctx.orgId, "employer_registration", value);
}

// ---- One person's numbers and bank account -----------------------------------------------------

export const StatutoryBody = z.object({
  middle_name: t(80).nullable(), sex: z.enum(["M", "F"]).nullable(), tin: t(20).nullable(), sss_no: t(20).nullable(),
  philhealth_no: t(20).nullable(), pagibig_mid: t(20).nullable(), bank_code: t(10).nullable(), bank_account_no: t(30).nullable(), bank_account_name: t(120).nullable(),
}).partial().strict();

export async function getStatutory(ctx: Ctx, id: string) {
  requireScope(ctx, "payroll:read");
  if (id !== selfId(ctx) && !isPrivileged(ctx)) throw forbidden();
  const db = await ctx.repo.snapshot(ctx.orgId);
  if (!db.employees.some((e) => e.id === id)) throw notFound("Employee");
  return db.employee_statutory.find((s) => s.employee_id === id) ?? EMPTY_STATUTORY(id);
}

/** Admin and HR keep these, never for themselves: a changed bank account moves someone's pay. */
export async function putStatutory(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const db = await ctx.repo.snapshot(ctx.orgId);
  if (!db.employees.some((e) => e.id === id)) throw notFound("Employee");
  requireSomeoneElse(ctx, db, id, "government numbers and bank account");
  const { value, errors } = cleanStatutory(parse(StatutoryBody, body));
  if (Object.keys(errors).length) throw invalid(errors);
  const existing = db.employee_statutory.find((s) => s.employee_id === id);
  if (existing) return (await ctx.repo.update("employee_statutory", "employee_id", id, value))[0];
  const row: EmployeeStatutory = { ...EMPTY_STATUTORY(id), ...value };
  return ctx.repo.insert("employee_statutory", row);
}

// ---- Filings -------------------------------------------------------------------------------------

export const FilingsQuery = z.object({ month: month.optional(), year: year.optional() }).strict();

/** What's due for a month and a year, and what each file is still missing. */
export async function listFilings(ctx: Ctx, query: unknown) {
  requirePrivileged(ctx, "payroll:read");
  const q = parse(FilingsQuery, query);
  const today = ctx.now.slice(0, 10);
  const m = q.month ?? today.slice(0, 7);
  const y = q.year ?? Number(today.slice(0, 4));
  const db = await ctx.repo.snapshot(ctx.orgId);
  const active = db.employees.filter((e) => e.status !== "offboarded" || (e.end_date ?? "") >= `${y}-01-01`);
  const shape = (f: ReturnType<typeof monthlyFilings>[number]) => {
    const r = readiness(db, f.kind, active);
    return { ...f, missing_employer: r.employer, missing_people: r.people.map((p) => ({ employee_id: p.employee.id, missing: p.missing })) };
  };
  return { month: m, year: y, monthly: monthlyFilings(db, m).map(shape), annual: annualFilings(y).map(shape) };
}

export const FileQuery = z.object({
  month: month.optional(), year: year.optional(), period_id: z.string().optional(), schedule: z.enum(["1", "2"]).optional(), employee_id: z.string().optional(),
}).strict();

export async function getFiling(ctx: Ctx, kind: string, query: unknown) {
  requirePrivileged(ctx, "payroll:read");
  const q = parse(FileQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const need = <T>(v: T | undefined, field: string): T => { if (v === undefined) throw invalid({ [field]: "Required for this file." }); return v; };
  if (kind === "sss-breakdown") return asFile(sssBreakdownCsv(db, need(q.month, "month"), ctx.now));
  switch (kind as FilingKind) {
    case "sss-r3": return asFile(sssR3(db, need(q.month, "month"), ctx.now));
    case "philhealth-rf1": return asFile(philhealthRf1(db, need(q.month, "month"), ctx.now));
    case "pagibig-mcrf": return asFile(pagibigMcrf(db, need(q.month, "month"), ctx.now));
    case "bir-1601c": return asFile(bir1601cPdf(db, need(q.month, "month"), ctx.now));
    case "bir-alphalist": return asFile(alphalistDat(db, need(q.year, "year"), q.schedule === "2" ? 2 : 1, ctx.now));
    case "bir-2316": {
      const f = bir2316Pdf(db, need(q.year, "year"), ctx.now, q.employee_id ? [q.employee_id] : undefined);
      if (!f) throw notFound("Pay for that year");
      return asFile(f);
    }
    case "bank-file": {
      const p = db.payroll_periods.find((x) => x.id === need(q.period_id, "period_id"));
      if (!p) throw notFound("Payroll period");
      return asFile(bankFile(db, p, ctx.now));
    }
    case "dole-13th": return asFile(thirteenthCsv(db, need(q.year, "year"), ctx.now));
    default: throw notFound("Filing");
  }
}

/** Net pay per account for a period, as JSON, with the people who have no account yet. */
export async function bankSummary(ctx: Ctx, periodId: string) {
  requirePrivileged(ctx, "payroll:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const p = db.payroll_periods.find((x) => x.id === periodId);
  if (!p) throw notFound("Payroll period");
  const { lines, missing } = bankLines(db, p, ctx.now);
  return {
    period: p, total: Math.round(lines.reduce((n, l) => n + l.net, 0) * 100) / 100, count: lines.length,
    missing_accounts: missing.map((l) => ({ employee_id: l.employee.id, net: l.net })),
  };
}

// ---- Payslip PDF ------------------------------------------------------------------------------------

/** A payslip as a PDF. Same access as the payslip: the person, admin and HR. */
export async function payslipFile(ctx: Ctx, id: string) {
  requireScope(ctx, "payroll:read");
  const [periodId, employeeId] = id.split(":");
  if (!periodId || !employeeId) throw notFound("Payslip");
  if (employeeId !== selfId(ctx) && !isPrivileged(ctx)) throw forbidden();
  const db = await ctx.repo.snapshot(ctx.orgId);
  const emp = db.employees.find((e) => e.id === employeeId);
  const p = db.payroll_periods.find((x) => x.id === periodId);
  const s = emp && p ? slipFor(db, emp, p, ctx.now) : null;
  if (!s) throw notFound("Payslip");
  return asFile(payslipPdf(db, s));
}
