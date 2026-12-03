// Performance reviews, goals and probationary evaluations (docs/performance.md). Same rules as the web app: lib/performance.ts.
import "server-only";

import { z } from "zod";
import {
  canSeeGoals, launchReviews, managerReviewed, probationDecided, probationReview, probationRows, reviewAccess, reviewFor, selfReviewed, validateAcknowledge,
  validateCycle, validateGoal, validateManager, validateProbationDecision, validateSelf, validateShare, validateStartProbation,
} from "@/lib/performance";
import type { Competency, Database, Goal, PerformanceReview, ReviewCycle } from "@/lib/types";
import { type Ctx, isPrivileged, requirePrivileged, requireScope } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, parse, patchOf } from "../validate";

const today = (ctx: Ctx) => ctx.now.slice(0, 10);
const viewer = (ctx: Ctx) => (ctx.principal.kind === "user" ? ctx.principal.employee : { id: "api", role: "admin" as const });
function person(ctx: Ctx) {
  if (ctx.principal.kind !== "user") throw forbidden("A person takes this step, not an API key.");
  return ctx.principal.employee;
}
function check(errors: Record<string, string>) {
  if (!Object.keys(errors).length) return;
  if (errors.body && Object.keys(errors).length === 1) throw conflict(errors.body);
  throw invalid(errors);
}

// ---- Cycles ----

export const CycleBody = z.object({
  name: z.string().max(120), period_start: isoDate, period_end: isoDate, self_due: isoDate, manager_due: isoDate, goal_weight: z.number().int().default(60),
}).strict();

export async function listCycles(ctx: Ctx) {
  requireScope(ctx, "employees:read");
  return { data: (await ctx.repo.snapshot(ctx.orgId)).review_cycles };
}

export async function createCycle(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const input = parse(CycleBody, body);
  check(validateCycle(input));
  const row: ReviewCycle = { ...input, name: input.name.trim(), id: ctx.repo.newId("cyc"), organization_id: ctx.orgId, status: "draft", launched_at: null, closed_at: null };
  return ctx.repo.insert("review_cycles", row);
}

async function cycle(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "employees:write");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const c = db.review_cycles.find((x) => x.id === id);
  if (!c) throw notFound("Review cycle");
  return { db, c };
}

/** Change a cycle's name and dates. A closed cycle stays as it was. */
export async function updateCycle(ctx: Ctx, id: string, body: unknown) {
  const patch = parse(patchOf(CycleBody), body);
  const { c } = await cycle(ctx, id);
  if (c.status === "closed") throw conflict("This cycle is closed.");
  const next = { ...c, ...patch };
  check(validateCycle(next));
  const [row] = await ctx.repo.update("review_cycles", "id", id, { ...patch, ...(patch.name ? { name: patch.name.trim() } : {}) });
  return row;
}

export async function launchCycle(ctx: Ctx, id: string) {
  const { db, c } = await cycle(ctx, id);
  if (c.status === "closed") throw conflict("This cycle is closed.");
  const [open] = await ctx.repo.update("review_cycles", "id", id, { status: "open", launched_at: c.launched_at ?? ctx.now });
  const made = launchReviews(db, open, today(ctx), ctx.now, () => ctx.repo.newId("rv"), ctx.orgId);
  for (const r of made) await ctx.repo.insert("performance_reviews", r);
  return { cycle: open, created: made.length };
}

export async function closeCycle(ctx: Ctx, id: string) {
  await cycle(ctx, id);
  const [row] = await ctx.repo.update("review_cycles", "id", id, { status: "closed", closed_at: ctx.now });
  return row;
}

// ---- Competencies ----

export const CompetencyBody = z.object({ kind: z.enum(["core", "probation"]), name: z.string().min(1).max(120), description: z.string().max(400).nullable().default(null), active: z.boolean().default(true) }).strict();

export async function listCompetencies(ctx: Ctx) {
  requireScope(ctx, "employees:read");
  return { data: (await ctx.repo.snapshot(ctx.orgId)).competencies };
}
export async function createCompetency(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const input = parse(CompetencyBody, body);
  return ctx.repo.insert("competencies", { ...input, name: input.name.trim(), id: ctx.repo.newId("cp"), organization_id: ctx.orgId });
}
export async function updateCompetency(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const patch = parse(patchOf(CompetencyBody), body) as Partial<Competency>;
  const db = await ctx.repo.snapshot(ctx.orgId);
  if (!db.competencies.some((c) => c.id === id)) throw notFound("Competency");
  const [row] = await ctx.repo.update("competencies", "id", id, patch);
  return row;
}

// ---- Goals ----

export const GoalsQuery = z.object({ employee_id: z.string().optional(), cycle_id: z.string().optional() });
export async function listGoals(ctx: Ctx, query: unknown) {
  requireScope(ctx, "employees:read");
  const q = parse(GoalsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  return { data: db.goals.filter((g) => canSeeGoals(db, v, g.employee_id) && (!q.employee_id || g.employee_id === q.employee_id) && (!q.cycle_id || g.cycle_id === q.cycle_id)) };
}

export const GoalBody = z.object({
  employee_id: z.string(), cycle_id: z.string().nullable().default(null), title: z.string().max(200), description: z.string().max(2000).nullable().optional(),
  weight: z.number().int(), due_date: isoDate.nullable().optional(), progress: z.number().int().optional(), status: z.enum(["active", "done", "dropped"]).optional(),
}).strict();

export async function createGoal(ctx: Ctx, body: unknown) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const input = parse(GoalBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateGoal(db, me, input));
  const row: Goal = {
    id: ctx.repo.newId("goal"), organization_id: ctx.orgId, employee_id: input.employee_id, cycle_id: input.cycle_id, title: input.title.trim(), description: input.description?.trim() || null,
    weight: input.weight, due_date: input.due_date ?? null, progress: input.progress ?? 0, status: input.status ?? "active", created_by: me.id, created_at: ctx.now,
  };
  return ctx.repo.insert("goals", row);
}

export async function updateGoal(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const patch = parse(patchOf(GoalBody.omit({ employee_id: true, cycle_id: true })), body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const g = db.goals.find((x) => x.id === id);
  if (!g || !canSeeGoals(db, me, g.employee_id)) throw notFound("Goal");
  const next = { ...g, ...patch };
  check(validateGoal(db, me, next, id));
  const [row] = await ctx.repo.update("goals", "id", id, patch as Partial<Goal>);
  return row;
}

// ---- Reviews ----

async function load(ctx: Ctx, id: string): Promise<{ db: Database; r: PerformanceReview }> {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const r = db.performance_reviews.find((x) => x.id === id);
  if (!r || !reviewAccess(db, viewer(ctx), r)) throw notFound("Review");
  return { db, r };
}
async function save(ctx: Ctx, db: Database, r: PerformanceReview) {
  const [row] = await ctx.repo.update("performance_reviews", "id", r.id, r);
  return reviewFor(db, viewer(ctx), row);
}

export const ReviewsQuery = z.object({ employee_id: z.string().optional(), cycle_id: z.string().optional(), kind: z.enum(["cycle", "probation_mid", "probation_final"]).optional(), status: z.enum(["self_review", "manager_review", "submitted", "shared", "acknowledged"]).optional() });
export async function listReviews(ctx: Ctx, query: unknown) {
  requireScope(ctx, "employees:read");
  const q = parse(ReviewsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  return {
    data: db.performance_reviews
      .filter((r) => (!q.employee_id || r.employee_id === q.employee_id) && (!q.cycle_id || r.cycle_id === q.cycle_id) && (!q.kind || r.kind === q.kind) && (!q.status || r.status === q.status))
      .map((r) => reviewFor(db, v, r)).filter(Boolean),
  };
}

export async function getReview(ctx: Ctx, id: string) {
  requireScope(ctx, "employees:read");
  const { db, r } = await load(ctx, id);
  return reviewFor(db, viewer(ctx), r);
}

export const StartBody = z.object({ employee_id: z.string(), kind: z.enum(["probation_mid", "probation_final"]) }).strict();
export async function startProbation(ctx: Ctx, body: unknown) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const input = parse(StartBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateStartProbation(db, me, input.employee_id, input.kind, today(ctx)));
  return ctx.repo.insert("performance_reviews", probationReview(db, db.employees.find((e) => e.id === input.employee_id)!, input.kind, ctx.repo.newId("rv"), ctx.orgId, ctx.now));
}

const ratings = z.record(z.string(), z.number().int());
export const SelfBody = z.object({ ratings, comment: z.string().max(8000) }).strict();
export async function selfReview(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const input = parse(SelfBody, body);
  const { db, r } = await load(ctx, id);
  check(validateSelf(db, r, me.id, input));
  return save(ctx, db, selfReviewed(r, input, ctx.now));
}

export const ManagerBody = z.object({ ratings, strengths: z.string().max(8000), improvements: z.string().max(8000), recommendation: z.enum(["regularize", "not_regularize"]).nullable().optional() }).strict();
export async function managerReview(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const input = parse(ManagerBody, body);
  const { db, r } = await load(ctx, id);
  check(validateManager(db, r, me, input, today(ctx)));
  return save(ctx, db, managerReviewed(db, r, input, ctx.now));
}

export async function share(ctx: Ctx, id: string) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const { db, r } = await load(ctx, id);
  check(validateShare(db, r, me));
  return save(ctx, db, { ...r, status: "shared", shared_at: ctx.now });
}

export const AckBody = z.object({ comment: z.string().max(4000).nullable().optional() }).strict();
export async function acknowledge(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const input = parse(AckBody, body ?? {});
  const { db, r } = await load(ctx, id);
  check(validateAcknowledge(r, me.id));
  return save(ctx, db, { ...r, status: "acknowledged", acknowledged_at: ctx.now, employee_comment: input.comment?.trim() || null });
}

export const DecisionBody = z.object({ decision: z.enum(["regularized", "not_regularized"]), date: isoDate }).strict();
export async function decide(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const me = person(ctx);
  const input = parse(DecisionBody, body);
  const { db, r } = await load(ctx, id);
  check(validateProbationDecision(db, r, me, input, today(ctx)));
  const d = probationDecided(db, r, me.id, input, ctx.now);
  const out = await save(ctx, db, d.review);
  await ctx.repo.update("employees", "id", r.employee_id, d.employeePatch);
  return out;
}

export async function probation(ctx: Ctx) {
  requireScope(ctx, "employees:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  const rows = probationRows(db, today(ctx)).filter((p) => isPrivileged(ctx) || p.employee.manager_id === v.id);
  return {
    data: rows.map((p) => ({
      employee_id: p.employee.id, probation_end: p.end, standards_given_on: p.employee.standards_given_on,
      mid: { due: p.mid.due, review_id: p.mid.review?.id ?? null, status: p.mid.review?.status ?? null },
      final: { due: p.final.due, review_id: p.final.review?.id ?? null, status: p.final.review?.status ?? null, decision: p.final.review?.decision ?? null },
      next: p.next, overdue: p.overdue,
    })),
  };
}
