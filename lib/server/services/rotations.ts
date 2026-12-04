// Shift rotations, default rest days and holidays by branch (docs/scheduling-rotations.md).
import "server-only";

import { z } from "zod";
import { cleanHoliday, removeError, validateHoliday } from "@/lib/holidays";
import { newPattern, planPattern, skippedByReason, validatePattern } from "@/lib/patterns";
import { normalizeRestDays, toAssignments, validateRestDays } from "@/lib/schedule";
import type { Employee, Holiday, ShiftPattern } from "@/lib/types";
import { type Ctx, requirePrivileged, requireScheduler, requireScope, selfId } from "../context";
import { invalid, notFound } from "../errors";
import { isoDate, parse } from "../validate";

const today = (ctx: Ctx) => ctx.now.slice(0, 10);
const actor = (ctx: Ctx) => selfId(ctx) ?? (ctx.principal.kind === "key" ? `api-key:${ctx.principal.key.prefix}` : "system");
const failed = (e: Record<string, string>) => Object.keys(e).length > 0;

// ---- Rotations ------------------------------------------------------------------------

export const PatternQuery = z.object({ archived: z.enum(["true", "false"]).optional() }).strict();
export async function listPatterns(ctx: Ctx, query: unknown) {
  requireScope(ctx, "schedule:read");
  const q = parse(PatternQuery, query ?? {});
  const db = await ctx.repo.snapshot(ctx.orgId);
  return { data: db.shift_patterns.filter((p) => (q.archived === "true" ? true : !p.archived_at)).sort((a, b) => a.name.localeCompare(b.name)) };
}

const Days = z.array(z.string().nullable()).min(1).max(28);
export const PatternBody = z.object({ name: z.string().max(200), days: Days }).strict();
export async function createPattern(ctx: Ctx, body: unknown) {
  requireScheduler(ctx);
  const x = parse(PatternBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const errors = validatePattern(db, x);
  if (failed(errors)) throw invalid(errors);
  return ctx.repo.insert("shift_patterns", newPattern(ctx.orgId, x, ctx.repo.newId("pat"), actor(ctx), ctx.now));
}

export const PatternPatch = z.object({ name: z.string().max(200), days: Days, archived: z.boolean() }).partial().strict();
export async function patchPattern(ctx: Ctx, id: string, body: unknown) {
  requireScheduler(ctx);
  const patch = parse(PatternPatch, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const old = db.shift_patterns.find((p) => p.id === id);
  if (!old) throw notFound("Rotation");
  const restoring = patch.archived === false;
  const next = { name: patch.name ?? old.name, days: patch.days ?? old.days };
  // Archiving only needs the rotation to exist; editing or restoring needs it to be valid.
  if (patch.name !== undefined || patch.days !== undefined || restoring) {
    const errors = validatePattern(db, next, id);
    if (failed(errors)) throw invalid(errors);
  }
  const row: Partial<ShiftPattern> = { name: next.name.trim(), days: next.days };
  if (patch.archived !== undefined) row.archived_at = patch.archived ? ctx.now : null;
  const [saved] = await ctx.repo.update("shift_patterns", "id", id, row);
  return saved;
}

export const ApplyBody = z.object({
  employee_ids: z.array(z.string()).min(1).max(500), start_date: isoDate, end_date: isoDate,
  stagger_days: z.number().int().min(0).max(28).default(0), dry_run: z.boolean().default(false),
}).strict();
/**
 * Applies a rotation. Days that can't be scheduled are skipped and listed, not refused, so one person's leave
 * doesn't block the rest of the team. dry_run returns the same answer without saving.
 */
export async function applyPattern(ctx: Ctx, id: string, body: unknown) {
  requireScheduler(ctx);
  const x = parse(ApplyBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const p = db.shift_patterns.find((r) => r.id === id);
  if (!p) throw notFound("Rotation");
  const plan = planPattern(db, p, x, today(ctx));
  if (failed(plan.errors)) throw invalid(plan.errors);
  const out = {
    days: plan.entries.length, shifts: plan.entries.filter((e) => e.shift_code_id).length, rest_days: plan.entries.filter((e) => !e.shift_code_id).length,
    skipped: plan.skipped.map((s) => ({ employee_id: s.employee_id, date: s.date, reason: s.reason })), skipped_by_reason: skippedByReason(plan.skipped),
    warnings: plan.warnings, dry_run: x.dry_run,
  };
  if (!x.dry_run && plan.entries.length) await ctx.repo.upsert("shift_assignments", toAssignments(ctx.orgId, plan.entries, actor(ctx), ctx.now));
  return out;
}

// ---- Default rest days ----------------------------------------------------------------------

export const RestDaysBody = z.object({ employee_ids: z.array(z.string()).min(1).max(500), rest_days: z.array(z.number().int()).nullable() }).strict();
/** Sets people's default rest days (null: Saturday and Sunday). Days operations scheduled keep what was scheduled. */
export async function putRestDays(ctx: Ctx, body: unknown) {
  requireScheduler(ctx);
  const x = parse(RestDaysBody, body);
  const why = validateRestDays(x.rest_days);
  if (why) throw invalid({ rest_days: why });
  const db = await ctx.repo.snapshot(ctx.orgId);
  const missing = x.employee_ids.find((id) => !db.employees.some((e) => e.id === id));
  if (missing) throw invalid({ employee_ids: "Unknown person." });
  const rest_days = normalizeRestDays(x.rest_days);
  for (const id of new Set(x.employee_ids)) await ctx.repo.update("employees", "id", id, { rest_days } as Partial<Employee>);
  return { updated: new Set(x.employee_ids).size, rest_days };
}

// ---- Holidays -------------------------------------------------------------------------------

export const HolidayQuery = z.object({ year: z.string().regex(/^\d{4}$/).optional(), branch_id: z.string().optional() }).strict();
/** The holiday calendar: nationwide and local. With branch_id, only the ones that apply there. */
export async function listHolidays(ctx: Ctx, query: unknown) {
  const q = parse(HolidayQuery, query ?? {});
  const db = await ctx.repo.snapshot(ctx.orgId);
  const rows = db.holidays
    .filter((h) => (!q.year || h.date.startsWith(q.year)) && (!q.branch_id || !h.location_ids?.length || h.location_ids.includes(q.branch_id)))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { data: rows.map((h) => ({ ...h, location_ids: h.location_ids?.length ? h.location_ids : null })) };
}

export const HolidayBody = z.object({
  date: isoDate, name: z.string().max(200), kind: z.enum(["regular", "special_non_working", "special_working"]),
  location_ids: z.array(z.string()).max(100).nullable().default(null),
  legal_basis: z.string().max(200).nullable().default(null),
}).strict();
export async function createHoliday(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const x = cleanHoliday(parse(HolidayBody, body));
  const db = await ctx.repo.snapshot(ctx.orgId);
  const errors = validateHoliday(db, x);
  if (failed(errors)) throw invalid(errors);
  return ctx.repo.insert("holidays", { id: ctx.repo.newId("hol"), ...x } as Holiday);
}

export const HolidayPatch = HolidayBody.partial().strict();
export async function patchHoliday(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const patch = parse(HolidayPatch, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const old = db.holidays.find((h) => h.id === id);
  if (!old) throw notFound("Holiday");
  const next = cleanHoliday({
    date: patch.date ?? old.date, name: patch.name ?? old.name, kind: patch.kind ?? old.kind,
    location_ids: patch.location_ids !== undefined ? patch.location_ids : old.location_ids ?? null,
    legal_basis: patch.legal_basis !== undefined ? patch.legal_basis : old.legal_basis ?? null,
  });
  const errors = validateHoliday(db, next, id);
  if (failed(errors)) throw invalid(errors);
  const [row] = await ctx.repo.update("holidays", "id", id, next as Partial<Holiday>);
  return row;
}

export async function deleteHoliday(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "payroll:write");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const h = db.holidays.find((x) => x.id === id);
  if (!h) throw notFound("Holiday");
  const why = removeError(db, h);
  if (why) throw invalid({ date: why });
  await ctx.repo.remove("holidays", "id", [id]);
  return { deleted: true };
}
