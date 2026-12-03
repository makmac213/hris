// Discipline and incidents (docs/discipline.md). Same rules as the web app: lib/discipline.ts.
import "server-only";

import { z } from "zod";
import {
  buildCase, caseAccess, caseFor, caseState, decidedCase, decisionNotice, droppedCase, explainedCase, explainedNotice, hearingNotice, heardCase, issuedNte,
  ladderFor, nteNotice, preventiveCase, validateDecision, validateDrop, validateExplanation, validateExtend, validateHearing, validateNte, validateOffense,
  validatePreventive, validateReport, type CaseState,
} from "@/lib/discipline";
import type { Database, DisciplinaryCase, OffenseType } from "@/lib/types";
import { type Ctx, requirePrivileged, requireScope } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, parse, patchOf } from "../validate";

const today = (ctx: Ctx) => ctx.now.slice(0, 10);

function check(errors: Record<string, string>) {
  if (!Object.keys(errors).length) return;
  if (errors.body && Object.keys(errors).length === 1) throw conflict(errors.body);
  throw invalid(errors);
}

/** Every step of a case is taken by a person, so an API key reads only. */
function person(ctx: Ctx) {
  if (ctx.principal.kind !== "user") throw forbidden("A person takes this step, not an API key.");
  return ctx.principal.employee;
}
const viewer = (ctx: Ctx) => (ctx.principal.kind === "user" ? ctx.principal.employee : { id: "api", role: "admin" as const });

async function load(ctx: Ctx, id: string): Promise<{ db: Database; c: DisciplinaryCase }> {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const c = db.disciplinary_cases.find((x) => x.id === id);
  if (!c || !caseAccess(viewer(ctx), c)) throw notFound("Case"); // not yours: don't confirm it exists
  return { db, c };
}

function full(db: Database, c: DisciplinaryCase, ctx: Ctx) {
  const shown = caseFor(viewer(ctx), c, today(ctx))!;
  if (caseAccess(viewer(ctx), c) !== "full") return shown;
  const l = ladderFor(db, c);
  return { ...shown, offense_number: l.n, max_penalty: l.max, prior_case_ids: l.prior.map((x) => x.id) };
}

async function save(ctx: Ctx, db: Database, c: DisciplinaryCase) {
  const [saved] = await ctx.repo.update("disciplinary_cases", "id", c.id, c);
  return full(db, saved, ctx);
}

// ---- Code of conduct ----

const step = z.object({ action: z.enum(["verbal_warning", "written_warning", "suspension", "dismissal"]), days: z.number().int().nullable().default(null) }).strict();
export const OffenseBody = z.object({
  code: z.string().min(1).max(12), name: z.string().min(1).max(120),
  category: z.enum(["attendance", "conduct", "integrity", "safety", "performance", "other"]), gravity: z.enum(["minor", "less_serious", "serious", "grave"]),
  just_cause: z.enum(["serious_misconduct", "willful_disobedience", "gross_neglect", "fraud", "breach_of_trust", "crime", "analogous"]).nullable().default(null),
  ladder: z.array(step).min(1).max(8), reset_months: z.number().int().default(12), description: z.string().max(400).nullable().default(null), active: z.boolean().default(true),
}).strict();

export async function listOffenses(ctx: Ctx) {
  requireScope(ctx, "discipline:read");
  return { data: (await ctx.repo.snapshot(ctx.orgId)).offense_types };
}

export async function createOffense(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "discipline:write");
  const input = parse(OffenseBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateOffense(db, input));
  return ctx.repo.insert("offense_types", { ...input, id: ctx.repo.newId("of"), organization_id: ctx.orgId, code: input.code.trim(), name: input.name.trim() });
}

export async function updateOffense(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "discipline:write");
  const patch = parse(patchOf(OffenseBody), body) as Partial<OffenseType>;
  const db = await ctx.repo.snapshot(ctx.orgId);
  const row = db.offense_types.find((t) => t.id === id);
  if (!row) throw notFound("Offense");
  check(validateOffense(db, { ...row, ...patch }));
  const [saved] = await ctx.repo.update("offense_types", "id", id, patch);
  return saved;
}

// ---- Cases ----

const STATES = ["reported", "waiting", "no_explanation", "explained", "hearing", "decided", "dropped"] as [CaseState, ...CaseState[]];
export const ListCases = z.object({ employee_id: z.string().optional(), state: z.enum(STATES).optional() });

export async function listCases(ctx: Ctx, query: unknown) {
  requireScope(ctx, "discipline:read");
  const q = parse(ListCases, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  const data = db.disciplinary_cases
    .filter((c) => caseAccess(v, c) && (!q.employee_id || c.employee_id === q.employee_id) && (!q.state || caseState(c, today(ctx)) === q.state))
    .sort((a, b) => b.reported_at.localeCompare(a.reported_at))
    .map((c) => full(db, c, ctx));
  return { data };
}

export async function getCase(ctx: Ctx, id: string) {
  requireScope(ctx, "discipline:read");
  const { db, c } = await load(ctx, id);
  return full(db, c, ctx);
}

export const ReportBody = z.object({
  employee_id: z.string(), offense_type_id: z.string(), incident_date: isoDate, description: z.string().max(4000), witnesses: z.string().max(1000).nullable().optional(),
}).strict();

export async function report(ctx: Ctx, body: unknown) {
  requireScope(ctx, "discipline:write");
  const me = person(ctx);
  const input = parse(ReportBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateReport(db, me, input, today(ctx)));
  const c = await ctx.repo.insert("disciplinary_cases", buildCase(input, me.id, ctx.repo.newId("case"), ctx.orgId, ctx.now));
  return full({ ...db, disciplinary_cases: [...db.disciplinary_cases, c] }, c, ctx);
}

async function hrStep(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "discipline:write");
  const me = person(ctx);
  const { db, c } = await load(ctx, id);
  return { me, db, c };
}

export const NteBody = z.object({ nte_text: z.string().max(4000), explanation_due: isoDate }).strict();
export async function issueNte(ctx: Ctx, id: string, body: unknown) {
  const { me, db, c } = await hrStep(ctx, id);
  const input = parse(NteBody, body);
  check(validateNte(c, me.id, input, today(ctx)));
  const next = issuedNte(db, c, me.id, input, ctx.now);
  const out = await save(ctx, db, next);
  await ctx.repo.insert("notifications", nteNotice(db, next, ctx.now, ctx.repo.newId("ntf"), ctx.orgId));
  return out;
}

export const ExtendBody = z.object({ explanation_due: isoDate }).strict();
export async function extend(ctx: Ctx, id: string, body: unknown) {
  const { me, db, c } = await hrStep(ctx, id);
  const input = parse(ExtendBody, body);
  check(validateExtend(c, me.id, input.explanation_due, today(ctx)));
  return save(ctx, db, { ...c, explanation_due: input.explanation_due });
}

export const ExplanationBody = z.object({ explanation: z.string().max(8000), hearing_requested: z.boolean().default(false) }).strict();
export async function explain(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "discipline:write");
  const me = person(ctx);
  const input = parse(ExplanationBody, body);
  const { db, c } = await load(ctx, id);
  check(validateExplanation(c, me, input, today(ctx)));
  const next = explainedCase(c, me.id, input, ctx.now);
  const out = await save(ctx, db, next);
  if (me.id === c.employee_id && c.nte_issued_by) await ctx.repo.insert("notifications", explainedNotice(db, next, ctx.now, ctx.repo.newId("ntf"), ctx.orgId));
  return out;
}

export const HearingBody = z.object({ hearing_at: z.string().datetime({ offset: true }), hearing_place: z.string().max(200).nullable().optional(), held: z.boolean().default(false), notes: z.string().max(8000).nullable().optional() }).strict();
export async function hearing(ctx: Ctx, id: string, body: unknown) {
  const { me, db, c } = await hrStep(ctx, id);
  const input = parse(HearingBody, body);
  const at = new Date(input.hearing_at).toISOString();
  check(validateHearing(c, me.id, { ...input, hearing_at: at }, today(ctx), ctx.now));
  const next = heardCase(c, { ...input, hearing_at: at });
  const out = await save(ctx, db, next);
  if (!input.held) await ctx.repo.insert("notifications", hearingNotice(db, next, ctx.now, ctx.repo.newId("ntf"), ctx.orgId));
  return out;
}

export const PreventiveBody = z.object({ start: isoDate, days: z.number().int(), reason: z.string().max(1000) }).strict();
export async function preventive(ctx: Ctx, id: string, body: unknown) {
  const { me, db, c } = await hrStep(ctx, id);
  const input = parse(PreventiveBody, body);
  check(validatePreventive(c, me.id, input, today(ctx)));
  return save(ctx, db, preventiveCase(c, input));
}

export const DecisionBody = z.object({
  finding: z.enum(["cleared", "liable"]), penalty: step.nullable().optional(), suspension_start: isoDate.nullable().optional(),
  reasons: z.string().max(8000), effective_date: isoDate.nullable().optional(),
}).strict();
export async function decide(ctx: Ctx, id: string, body: unknown) {
  const { me, db, c } = await hrStep(ctx, id);
  const input = parse(DecisionBody, body);
  check(validateDecision(db, c, me.id, input, today(ctx)));
  const r = decidedCase(db, c, me.id, input, ctx.now);
  const out = await save(ctx, db, r.case);
  if (r.employeePatch) await ctx.repo.update("employees", "id", c.employee_id, r.employeePatch);
  await ctx.repo.insert("notifications", decisionNotice(db, r.case, ctx.now, ctx.repo.newId("ntf"), ctx.orgId));
  return out;
}

export const DropBody = z.object({ reason: z.string().max(1000) }).strict();
export async function drop(ctx: Ctx, id: string, body: unknown) {
  const { me, db, c } = await hrStep(ctx, id);
  const input = parse(DropBody, body);
  check(validateDrop(c, me.id, input.reason, today(ctx)));
  return save(ctx, db, droppedCase(c, input.reason, ctx.now));
}
