// Benefits and claims: HMO plans and enrollment, dependents, expense claims (docs/benefits.md). Same rules as the web app: lib/benefits.ts.
import "server-only";

import { z } from "zod";
import {
  benefitsFor, buildClaim, buildDependent, buildEnrollment, claimAccess, claimState, decidedClaim, enrollmentDeduction, validateClaim, validateClaimDecision,
  validateDependent, validateDependentDecision, validateEnrollment,
} from "@/lib/benefits";
import { addDays } from "@/lib/format";
import type { Claim, ClaimType, Database, Employee, HmoPlan } from "@/lib/types";
import { type Ctx, isPrivileged, requirePrivileged, requireScope } from "../context";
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
const self = (ctx: Ctx) => (ctx.principal.kind === "user" ? ctx.principal.employee.id : null);

// ---- HMO plans ----

export const PlanBody = z.object({
  provider: z.string().min(1).max(80), name: z.string().min(1).max(80), room: z.enum(["ward", "semi_private", "private"]), annual_limit: z.number().positive(),
  premium: z.number().positive(), free_dependents: z.number().int().min(0).max(10), eligibility: z.enum(["from_hire", "regular"]).default("regular"), active: z.boolean().default(true),
}).strict();

export async function listPlans(ctx: Ctx) {
  requireScope(ctx, "benefits:read");
  return { data: (await ctx.repo.snapshot(ctx.orgId)).hmo_plans };
}
export async function createPlan(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "benefits:write");
  const input = parse(PlanBody, body);
  return ctx.repo.insert("hmo_plans", { ...input, id: ctx.repo.newId("hmo"), organization_id: ctx.orgId } as HmoPlan);
}
export async function updatePlan(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "benefits:write");
  const patch = parse(patchOf(PlanBody), body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  if (!db.hmo_plans.some((p) => p.id === id)) throw notFound("Plan");
  const [row] = await ctx.repo.update("hmo_plans", "id", id, patch as Partial<HmoPlan>);
  return row;
}

// ---- Enrollment ----

export const EnrollmentsQuery = z.object({ employee_id: z.string().optional() });
export async function listEnrollments(ctx: Ctx, query: unknown) {
  requireScope(ctx, "benefits:read");
  const q = parse(EnrollmentsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const who = isPrivileged(ctx) ? q.employee_id : self(ctx);
  return { data: db.hmo_enrollments.filter((x) => !who || x.employee_id === who) };
}

export const EnrollmentBody = z.object({ employee_id: z.string(), plan_id: z.string(), start_date: isoDate, dependent_ids: z.array(z.string()).default([]), consent_ref: z.string().max(300).nullable().optional() }).strict();
export async function enroll(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "benefits:write");
  const input = parse(EnrollmentBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  check(validateEnrollment(db, v, input));
  const plan = db.hmo_plans.find((p) => p.id === input.plan_id)!;
  const item = enrollmentDeduction(plan, input, ctx.repo.newId("pi"), v.id, ctx.now);
  const before = addDays(input.start_date, -1);
  const current = db.hmo_enrollments.find((x) => x.employee_id === input.employee_id && (!x.end_date || x.end_date >= input.start_date));
  if (current) {
    await ctx.repo.update("hmo_enrollments", "id", current.id, { end_date: before });
    if (current.pay_item_id) await ctx.repo.update("pay_items", "id", current.pay_item_id, { end_date: before });
  }
  if (item) await ctx.repo.insert("pay_items", item);
  return ctx.repo.insert("hmo_enrollments", buildEnrollment(input, ctx.repo.newId("hmo"), ctx.orgId, v.id, ctx.now, item?.id ?? null));
}

export const EndBody = z.object({ end_date: isoDate }).strict();
export async function endEnrollment(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "benefits:write");
  const input = parse(EndBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const x = db.hmo_enrollments.find((r) => r.id === id);
  if (!x) throw notFound("Enrollment");
  if (input.end_date < x.start_date) throw invalid({ end_date: "On or after the start of coverage." });
  if (x.pay_item_id) await ctx.repo.update("pay_items", "id", x.pay_item_id, { end_date: input.end_date });
  const [row] = await ctx.repo.update("hmo_enrollments", "id", id, { end_date: input.end_date });
  return row;
}

// ---- Dependents ----

export const DependentsQuery = z.object({ employee_id: z.string().optional(), status: z.enum(["pending", "approved", "returned"]).optional() });
export async function listDependents(ctx: Ctx, query: unknown) {
  requireScope(ctx, "benefits:read");
  const q = parse(DependentsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const who = isPrivileged(ctx) ? q.employee_id : self(ctx);
  return { data: db.dependents.filter((d) => (!who || d.employee_id === who) && (!q.status || d.status === q.status)) };
}

export const DependentBody = z.object({
  employee_id: z.string().optional(), first_name: z.string().max(80), last_name: z.string().max(80), relationship: z.enum(["spouse", "child", "parent", "sibling"]),
  birth_date: isoDate, proof: z.string().max(300).nullable().optional(),
}).strict();
export async function declare(ctx: Ctx, body: unknown) {
  requireScope(ctx, "benefits:write");
  const { employee_id, ...input } = parse(DependentBody, body);
  const v = viewer(ctx);
  const who = employee_id ?? self(ctx);
  if (!who) throw invalid({ employee_id: "Whose dependent?" });
  if (who !== self(ctx) && !isPrivileged(ctx)) throw forbidden("Only the person, admin and HR declare dependents.");
  const db = await ctx.repo.snapshot(ctx.orgId);
  if (!db.employees.some((e) => e.id === who)) throw notFound("Employee");
  check(validateDependent(db, who, input, today(ctx)));
  return ctx.repo.insert("dependents", buildDependent(who, input, ctx.repo.newId("dep"), ctx.orgId, ctx.now, ctx.principal.kind === "user" ? v : null));
}

export const DependentDecisionBody = z.object({ approve: z.boolean(), note: z.string().max(1000).nullable().optional() }).strict();
export async function decideDependent(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "benefits:write");
  const input = parse(DependentDecisionBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const d = db.dependents.find((x) => x.id === id);
  if (!d) throw notFound("Dependent");
  const v = viewer(ctx);
  check(validateDependentDecision(v, d, input.approve, input.note ?? null));
  const [row] = await ctx.repo.update("dependents", "id", id, { status: input.approve ? "approved" : "returned", note: input.approve ? null : input.note!.trim(), decided_by: v.id, decided_at: ctx.now });
  return row;
}

// ---- Claim types ----

export const ClaimTypeBody = z.object({
  name: z.string().min(1).max(80), description: z.string().max(400).nullable().default(null), limit_amount: z.number().positive().nullable().default(null),
  limit_per: z.enum(["year", "month"]).default("year"), receipt_required: z.boolean().default(true), file_within_days: z.number().int().min(1).max(365).default(60),
  eligibility: z.enum(["everyone", "regular"]).default("everyone"), active: z.boolean().default(true),
}).strict();
export async function listClaimTypes(ctx: Ctx) {
  requireScope(ctx, "benefits:read");
  return { data: (await ctx.repo.snapshot(ctx.orgId)).claim_types };
}
export async function createClaimType(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "benefits:write");
  const input = parse(ClaimTypeBody, body);
  return ctx.repo.insert("claim_types", { ...input, id: ctx.repo.newId("ct"), organization_id: ctx.orgId } as ClaimType);
}
export async function updateClaimType(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "benefits:write");
  const patch = parse(patchOf(ClaimTypeBody), body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  if (!db.claim_types.some((t) => t.id === id)) throw notFound("Claim type");
  const [row] = await ctx.repo.update("claim_types", "id", id, patch as Partial<ClaimType>);
  return row;
}

// ---- Claims ----

const view = (db: Database, c: Claim) => ({ ...c, state: claimState(db, c) });
async function loadClaim(ctx: Ctx, id: string) {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const c = db.claims.find((x) => x.id === id);
  if (!c || (ctx.principal.kind === "user" && !claimAccess(db, ctx.principal.employee, c))) throw notFound("Claim");
  return { db, c };
}

export const ClaimsQuery = z.object({ employee_id: z.string().optional(), status: z.enum(["submitted", "approved", "rejected", "cancelled"]).optional() });
export async function listClaims(ctx: Ctx, query: unknown) {
  requireScope(ctx, "benefits:read");
  const q = parse(ClaimsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  return {
    data: db.claims.filter((c) => (ctx.principal.kind === "key" || claimAccess(db, v, c)) && (!q.employee_id || c.employee_id === q.employee_id) && (!q.status || c.status === q.status))
      .map((c) => view(db, c)),
  };
}

export async function getClaim(ctx: Ctx, id: string) {
  requireScope(ctx, "benefits:read");
  const { db, c } = await loadClaim(ctx, id);
  return view(db, c);
}

export const ClaimBody = z.object({
  type_id: z.string(), expense_date: isoDate, amount: z.number(), description: z.string().max(1000), receipt_no: z.string().max(80).nullable().optional(), receipt_name: z.string().max(200).nullable().optional(),
}).strict();
export async function fileClaim(ctx: Ctx, body: unknown) {
  requireScope(ctx, "benefits:write");
  const me = person(ctx);
  const input = parse(ClaimBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateClaim(db, me, input, today(ctx)));
  const row = await ctx.repo.insert("claims", buildClaim(me, input, ctx.repo.newId("clm"), ctx.orgId, ctx.now));
  return view(db, row);
}

export const ClaimDecisionBody = z.object({ approve: z.boolean(), amount: z.number().nullable().optional(), note: z.string().max(1000).nullable().optional() }).strict();
export async function decideClaim(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "benefits:write");
  const me = person(ctx);
  const input = parse(ClaimDecisionBody, body);
  const { db, c } = await loadClaim(ctx, id);
  check(validateClaimDecision(db, me, c, input));
  const r = decidedClaim(db, c, input, me.id, ctx.now, today(ctx), ctx.repo.newId("pi"));
  if (r.payItem) await ctx.repo.insert("pay_items", r.payItem);
  const [row] = await ctx.repo.update("claims", "id", id, r.claim);
  return view(await ctx.repo.snapshot(ctx.orgId), row);
}

export async function cancelClaim(ctx: Ctx, id: string) {
  requireScope(ctx, "benefits:write");
  const me = person(ctx);
  const { db, c } = await loadClaim(ctx, id);
  if (c.employee_id !== me.id) throw forbidden("Only the person who filed it cancels a claim.");
  if (c.status !== "submitted") throw conflict("It's already decided.");
  const [row] = await ctx.repo.update("claims", "id", id, { status: "cancelled", decided_at: ctx.now });
  return view(db, row);
}

// ---- One person ----

export async function personBenefits(ctx: Ctx, employeeId: string) {
  requireScope(ctx, "benefits:read");
  if (!isPrivileged(ctx) && self(ctx) !== employeeId) throw notFound("Employee");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const e = db.employees.find((x) => x.id === employeeId);
  if (!e) throw notFound("Employee");
  const b = benefitsFor(db, e, today(ctx));
  return {
    employee_id: e.id, plan: b.plan, enrollment: b.enrollment, employee_share_monthly: b.share, dependents: b.dependents,
    claims: b.claims.map((c) => view(db, c)), limits: b.limits.map((l) => ({ type_id: l.type.id, name: l.type.name, limit: l.type.limit_amount, per: l.type.limit_per, used: l.used, left: l.left })),
    allowances: b.allowances.map((p) => ({ id: p.id, label: p.label, amount_per_cutoff: p.amount, schedule: p.schedule, category: p.category })),
  };
}
