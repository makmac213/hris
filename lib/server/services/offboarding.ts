// Offboarding: resignations, offboarding cases and clearance, the asset register, certificates of employment (docs/offboarding.md).
// Same rules as the web app: lib/offboarding.ts.
import "server-only";

import { z } from "zod";
import {
  buildResignation, caseAccess, caseItems, caseProgress, coeDue, coeNumber, coeText, financeFacts, openCase, openPoints, readyToClose, validateAccept, validateAsset,
  validateCoe, validateFinalPay, validateResignation, validateTick, validate2316, validateWithdraw,
} from "@/lib/offboarding";
import type { Asset, CoeRequest, Database, Employee, OffboardingCase, SeparationReason } from "@/lib/types";
import { type Ctx, isPrivileged, requirePrivileged, requireScope, selfId } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, parse, patchOf } from "../validate";

const today = (ctx: Ctx) => ctx.now.slice(0, 10);
const viewer = (ctx: Ctx) => (ctx.principal.kind === "user" ? ctx.principal.employee : ({ id: "api", role: "admin" } as Employee));
function person(ctx: Ctx) {
  if (ctx.principal.kind !== "user") throw forbidden("A person takes this step, not an API key.");
  return ctx.principal.employee;
}
function check(errors: Record<string, string>) {
  if (!Object.keys(errors).length) return;
  if (errors.body && Object.keys(errors).length === 1) throw conflict(errors.body);
  throw invalid(errors);
}

/** Inserts a case and its checklist: from an accepted resignation, a separation recorded on the profile, or by hand. */
export async function insertCase(ctx: Ctx, db: Database, e: Employee, lastDay: string, reason: SeparationReason, resignationId: string | null) {
  const { kase, items } = openCase(db, e, lastDay, reason, resignationId, viewer(ctx).id, ctx.now, ctx.orgId, (p) => ctx.repo.newId(p));
  const row = await ctx.repo.insert("offboarding_cases", kase);
  for (const i of items) await ctx.repo.insert("clearance_items", i);
  return row;
}

// ---- Resignations ----

export const ResignationsQuery = z.object({ status: z.enum(["submitted", "accepted", "withdrawn"]).optional() });
export async function listResignations(ctx: Ctx, query: unknown) {
  requireScope(ctx, "offboarding:read");
  const q = parse(ResignationsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const me = selfId(ctx);
  const mine = (employeeId: string) => isPrivileged(ctx) || employeeId === me || db.employees.find((e) => e.id === employeeId)?.manager_id === me;
  return { data: db.resignations.filter((r) => mine(r.employee_id) && (!q.status || r.status === q.status)) };
}

export const ResignationBody = z.object({ letter_date: isoDate, proposed_last_day: isoDate, reason: z.string().max(1000).nullable().optional(), short_notice: z.boolean().default(false) }).strict();
export async function fileResignation(ctx: Ctx, body: unknown) {
  const me = person(ctx);
  const input = parse(ResignationBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateResignation(db, db.employees.find((e) => e.id === me.id)!, input, today(ctx)));
  return ctx.repo.insert("resignations", buildResignation(me, input, ctx.repo.newId("rsg"), ctx.orgId, ctx.now));
}

export const AcceptBody = z.object({ last_day: isoDate, waiver_note: z.string().max(1000).nullable().optional() }).strict();
export async function acceptResignation(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "offboarding:write");
  const input = parse(AcceptBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const r = db.resignations.find((x) => x.id === id);
  if (!r) throw notFound("Resignation");
  const v = person(ctx);
  check(validateAccept(v, r, input));
  const e = db.employees.find((x) => x.id === r.employee_id)!;
  if (e.end_date) throw conflict(`A last day is already recorded (${e.end_date}).`);
  const [row] = await ctx.repo.update("resignations", "id", id, { status: "accepted", last_day: input.last_day, waiver_note: input.waiver_note?.trim() || null, decided_by: v.id, decided_at: ctx.now });
  await ctx.repo.update("employees", "id", e.id, { end_date: input.last_day, separation_reason: "resignation", separation_notice_date: r.letter_date, status: input.last_day < today(ctx) ? "offboarded" : e.status });
  await ctx.repo.insert("employment_events", { id: ctx.repo.newId("ev"), employee_id: e.id, effective_date: input.last_day, kind: "separated", job_title: e.job_title, department_id: e.department_id, note: null });
  const kase = await insertCase(ctx, db, e, input.last_day, "resignation", id);
  return { resignation: row, case: kase };
}

export async function withdrawResignation(ctx: Ctx, id: string) {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const r = db.resignations.find((x) => x.id === id);
  if (!r) throw notFound("Resignation");
  const v = person(ctx);
  if (r.employee_id !== v.id && !isPrivileged(ctx)) throw notFound("Resignation");
  check(validateWithdraw(v, r));
  const [row] = await ctx.repo.update("resignations", "id", id, { status: "withdrawn", decided_by: v.id, decided_at: ctx.now });
  return row;
}

// ---- Cases ----

function caseView(db: Database, k: OffboardingCase, t: string) {
  const e = db.employees.find((x) => x.id === k.employee_id)!;
  const fin = financeFacts(db, e, t);
  return {
    ...k, progress: caseProgress(db, k), open: openPoints(db, k), items: caseItems(db, k.id),
    finance: { loans: fin.loans.map((l) => ({ loan_id: l.loan.id, balance: l.balance })), open_claims: fin.claims.map((c) => c.id) },
    assets: db.assets.filter((a) => a.employee_id === e.id),
  };
}

export const CasesQuery = z.object({ status: z.enum(["open", "closed"]).optional() });
export async function listCases(ctx: Ctx, query: unknown) {
  requireScope(ctx, "offboarding:read");
  const q = parse(CasesQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  const rows = db.offboarding_cases.filter((k) => caseAccess(db, v, k) && (!q.status || (q.status === "open" ? !k.closed_at : !!k.closed_at)));
  // As on one case: only admin and HR see exit interview notes and pay, and never on their own case.
  const shown = (k: (typeof rows)[number]) => (caseAccess(db, v, k) === "hr" ? k : { ...k, exit_interview: null, final_pay_amount: null });
  return { data: rows.map((k) => ({ ...shown(k), progress: caseProgress(db, k), open: openPoints(db, k) })) };
}

export async function getCase(ctx: Ctx, id: string) {
  requireScope(ctx, "offboarding:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const k = db.offboarding_cases.find((x) => x.id === id);
  const access = k && caseAccess(db, viewer(ctx), k);
  if (!k || !access) throw notFound("Case");
  const view = caseView(db, k, today(ctx));
  // The person and their manager see what's left, not exit interview notes or pay.
  return access === "hr" ? view : { ...view, exit_interview: null, final_pay_amount: null, finance: undefined };
}

export const StartBody = z.object({ employee_id: z.string() }).strict();
export async function startCase(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "offboarding:write");
  const { employee_id } = parse(StartBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const e = db.employees.find((x) => x.id === employee_id);
  if (!e) throw notFound("Employee");
  if (!e.end_date || !e.separation_reason) throw conflict("Record the separation first.");
  if (db.offboarding_cases.some((k) => k.employee_id === employee_id)) throw conflict("They already have a case.");
  return insertCase(ctx, db, e, e.end_date, e.separation_reason, null);
}

async function closeIfDone(ctx: Ctx, id: string) {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const k = db.offboarding_cases.find((x) => x.id === id)!;
  if (!readyToClose(db, k)) return caseView(db, k, today(ctx));
  const [closed] = await ctx.repo.update("offboarding_cases", "id", id, { closed_at: ctx.now });
  return caseView(db, closed, today(ctx));
}

export const TickBody = z.object({ done: z.boolean(), note: z.string().max(500).nullable().optional() }).strict();
export async function tick(ctx: Ctx, caseId: string, itemId: string, body: unknown) {
  requireScope(ctx, "offboarding:write");
  const input = parse(TickBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const k = db.offboarding_cases.find((x) => x.id === caseId);
  if (!k || !caseAccess(db, viewer(ctx), k)) throw notFound("Case");
  const item = db.clearance_items.find((x) => x.id === itemId);
  check(validateTick(db, person(ctx), k, item, input.done));
  await ctx.repo.update("clearance_items", "id", itemId, { done_at: input.done ? ctx.now : null, done_by: input.done ? person(ctx).id : null, note: input.done ? input.note?.trim() || null : null });
  if (item!.asset_id) await ctx.repo.update("assets", "id", item!.asset_id, input.done ? { employee_id: null, returned_on: today(ctx) } : { employee_id: k.employee_id, returned_on: null });
  return closeIfDone(ctx, caseId);
}

async function hrCase(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "offboarding:write");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const k = db.offboarding_cases.find((x) => x.id === id);
  if (!k) throw notFound("Case");
  if (k.employee_id === selfId(ctx)) throw forbidden("Someone else in admin or HR handles your own offboarding.");
  return { db, k };
}

export const FinalPayBody = z.object({ released_on: isoDate, amount: z.number().min(0) }).strict();
export async function recordFinalPay(ctx: Ctx, id: string, body: unknown) {
  const input = parse(FinalPayBody, body);
  const { k } = await hrCase(ctx, id);
  check(validateFinalPay(viewer(ctx), k, input, today(ctx)));
  await ctx.repo.update("offboarding_cases", "id", id, { final_pay_released_on: input.released_on, final_pay_amount: Math.round(input.amount * 100) / 100 });
  return closeIfDone(ctx, id);
}

export const Form2316Body = z.object({ given_on: isoDate }).strict();
export async function record2316(ctx: Ctx, id: string, body: unknown) {
  const { given_on } = parse(Form2316Body, body);
  const { k } = await hrCase(ctx, id);
  check(validate2316(viewer(ctx), k, given_on, today(ctx)));
  await ctx.repo.update("offboarding_cases", "id", id, { form_2316_given_on: given_on });
  return closeIfDone(ctx, id);
}

export const ExitInterviewBody = z.object({ notes: z.string().min(5).max(5000) }).strict();
export async function saveExitInterview(ctx: Ctx, id: string, body: unknown) {
  const { notes } = parse(ExitInterviewBody, body);
  await hrCase(ctx, id);
  const [row] = await ctx.repo.update("offboarding_cases", "id", id, { exit_interview: notes.trim() });
  return row;
}

// ---- Assets ----

export const AssetsQuery = z.object({ employee_id: z.string().optional() });
export async function listAssets(ctx: Ctx, query: unknown) {
  requireScope(ctx, "offboarding:read");
  const q = parse(AssetsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const who = isPrivileged(ctx) ? q.employee_id : selfId(ctx);
  return { data: db.assets.filter((a) => !who || a.employee_id === who) };
}

const KINDS = ["laptop", "phone", "headset", "id_card", "access_card", "other"] as const;
export const AssetBody = z.object({
  kind: z.enum(KINDS), name: z.string().min(1).max(120), serial: z.string().max(80).nullable().optional(), value: z.number().min(0),
  employee_id: z.string().nullable().optional(), issued_on: isoDate.nullable().optional(),
}).strict();
export async function createAsset(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "offboarding:write");
  const input = parse(AssetBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateAsset(db, input));
  const row: Asset = {
    id: ctx.repo.newId("ast"), organization_id: ctx.orgId, kind: input.kind, name: input.name.trim(), serial: input.serial?.trim() || null, value: input.value,
    employee_id: input.employee_id || null, issued_on: input.employee_id ? input.issued_on! : null, returned_on: null,
  };
  return ctx.repo.insert("assets", row);
}

/** Change an asset. Moving it to someone else, or to no one, records the return. */
export async function updateAsset(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "offboarding:write");
  const patch = parse(patchOf(AssetBody), body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const old = db.assets.find((a) => a.id === id);
  if (!old) throw notFound("Asset");
  const merged = { ...old, ...patch, serial: patch.serial === undefined ? old.serial : patch.serial, employee_id: patch.employee_id === undefined ? old.employee_id : patch.employee_id || null };
  const moved = merged.employee_id !== old.employee_id;
  check(validateAsset(db, { ...merged, issued_on: moved ? patch.issued_on ?? null : old.issued_on }, id));
  const [row] = await ctx.repo.update("assets", "id", id, {
    ...patch, employee_id: merged.employee_id,
    issued_on: merged.employee_id ? (moved ? patch.issued_on! : old.issued_on) : null,
    returned_on: moved && old.employee_id ? today(ctx) : old.returned_on,
  } as Partial<Asset>);
  return row;
}

// ---- Certificates of employment ----

const coeView = (r: CoeRequest) => ({ ...r, due: coeDue(r) });

export const CoeQuery = z.object({ employee_id: z.string().optional(), status: z.enum(["requested", "issued"]).optional() });
export async function listCoe(ctx: Ctx, query: unknown) {
  requireScope(ctx, "offboarding:read");
  const q = parse(CoeQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const who = isPrivileged(ctx) ? q.employee_id : selfId(ctx);
  return { data: db.coe_requests.filter((r) => (!who || r.employee_id === who) && (!q.status || (q.status === "issued") === !!r.issued_at)).map(coeView) };
}

export const CoeBody = z.object({ employee_id: z.string().optional(), purpose: z.string().min(1).max(300), include_pay: z.boolean().default(false) }).strict();
export async function requestCoe(ctx: Ctx, body: unknown) {
  const v = person(ctx);
  const input = parse(CoeBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const employeeId = input.employee_id ?? v.id;
  check(validateCoe(db, v, employeeId, input));
  const row: CoeRequest = { id: ctx.repo.newId("coe"), organization_id: ctx.orgId, employee_id: employeeId, purpose: input.purpose.trim(), include_pay: input.include_pay, requested_at: ctx.now, requested_by: v.id, issued_at: null, issued_by: null, number: null, text: null };
  return coeView(await ctx.repo.insert("coe_requests", row));
}

export async function issueCoe(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "offboarding:write");
  const v = person(ctx);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const r = db.coe_requests.find((x) => x.id === id);
  if (!r) throw notFound("Request");
  if (r.issued_at) throw conflict("Already issued.");
  const number = coeNumber(db, today(ctx).slice(0, 4));
  const issuer = db.employees.find((e) => e.id === v.id)!;
  const [row] = await ctx.repo.update("coe_requests", "id", id, { issued_at: ctx.now, issued_by: v.id, number, text: coeText(db, r, number, today(ctx), issuer) });
  return coeView(row);
}
