// Maternity benefit tracking and the team leave calendar (docs/maternity.md, docs/leave-calendar.md).
import "server-only";

import { z } from "zod";
import { claimStatus, MATERNITY_LEAVE_TYPE, newClaim, validateClaim } from "@/lib/maternity";
import { calendarPeople, leaveCalendar, monthDays, scopesFor } from "@/lib/leave-calendar";
import { visibleTo } from "@/lib/visibility";
import { type Ctx, isPrivileged, requirePrivileged, requireScope, selfId } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, parse } from "../validate";

const shape = (s: ReturnType<typeof claimStatus>) => ({ ...s.claim, benefit: s.benefit, salary_differential: s.differential, step: s.step, due: s.due, overdue: s.overdue, shortfall: s.shortfall });

export async function listClaims(ctx: Ctx) {
  requireScope(ctx, "leave:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const me = selfId(ctx);
  const rows = db.maternity_claims.filter((c) => isPrivileged(ctx) || c.employee_id === me);
  return { data: rows.map((c) => shape(claimStatus(db, c, ctx.now.slice(0, 10)))) };
}

export const StartClaim = z.object({ leave_request_id: z.string() }).strict();
export async function startClaim(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const { leave_request_id } = parse(StartClaim, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const leave = db.leave_requests.find((r) => r.id === leave_request_id);
  if (!leave || leave.leave_type_id !== MATERNITY_LEAVE_TYPE || leave.status !== "approved") throw invalid({ leave_request_id: "Pick an approved maternity leave." });
  if (db.maternity_claims.some((c) => c.leave_request_id === leave.id)) throw conflict("This leave is already being tracked.");
  const row = await ctx.repo.insert("maternity_claims", newClaim(db, leave, ctx.repo.newId("mat"), ctx.now));
  return shape(claimStatus({ ...db, maternity_claims: [...db.maternity_claims, row] }, row, ctx.now.slice(0, 10)));
}

const date = isoDate.nullable();
const money = z.number().finite().min(0).max(10_000_000).nullable();
export const ClaimPatch = z.object({
  kind: z.enum(["live_birth", "solo_parent", "miscarriage"]), expected_delivery: isoDate, actual_delivery: date, msc_basis: z.number().finite().min(0).max(100_000),
  notified_sss_on: date, advanced_on: date, advance_amount: money, claim_filed_on: date, reimbursed_on: date, reimbursed_amount: money,
  differential_exempt: z.boolean(), note: z.string().trim().max(1000).nullable(),
}).partial().strict();

export async function patchClaim(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "payroll:write");
  const patch = parse(ClaimPatch, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const old = db.maternity_claims.find((c) => c.id === id);
  if (!old) throw notFound("Maternity claim");
  if (ctx.principal.kind === "user" && ctx.principal.employee.id === old.employee_id) throw forbidden("Someone else in HR records your own maternity benefit.");
  const next = { ...old, ...patch };
  const errors = validateClaim(next, ctx.now.slice(0, 10));
  if (Object.keys(errors).length) throw invalid(errors);
  const [row] = await ctx.repo.update("maternity_claims", "id", id, patch);
  return shape(claimStatus({ ...db, maternity_claims: db.maternity_claims.map((c) => (c.id === id ? row : c)) }, row, ctx.now.slice(0, 10)));
}

export const CalendarQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-12."), scope: z.enum(["team", "reports", "everyone"]).optional(), department_id: z.string().optional(),
}).strict();

/** Who is away each day of a month, as the person may see it (teammates: dates only). */
export async function calendar(ctx: Ctx, query: unknown) {
  requireScope(ctx, "leave:read");
  if (ctx.principal.kind !== "user") throw forbidden("The leave calendar is for people. API keys can list leave requests instead.");
  const q = parse(CalendarQuery, query);
  const full = await ctx.repo.snapshot(ctx.orgId);
  const me = ctx.principal.employee;
  const db = visibleTo(full, me, ctx.now);
  const scopes = scopesFor(db, me);
  const scope = q.scope ?? scopes[0];
  if (!scopes.includes(scope)) throw forbidden(`You can see: ${scopes.join(", ")}.`);
  const dates = monthDays(q.month);
  const rows = leaveCalendar(db, calendarPeople(db, me, scope, q.department_id ?? null), dates[0], dates.at(-1)!);
  return {
    month: q.month, scope, scopes,
    data: rows.map((r) => ({
      employee_id: r.employee.id, name: `${r.employee.preferred_name ?? r.employee.first_name} ${r.employee.last_name}`,
      days: Object.entries(r.days).map(([d, c]) => ({ date: d, status: c.status, leave_type: c.type, half_day: c.half, half_day_part: c.part })),
    })),
  };
}
