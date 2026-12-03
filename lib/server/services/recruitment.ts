// Recruitment: openings, applications, interviews, offers, hiring and referrals (docs/recruitment.md). Same rules as the web app: lib/recruitment.ts.
import "server-only";

import { z } from "zod";
import {
  anonymized, applicationAccess, applicationFor, buildApplication, buildInterview, buildOpening, canManageOpening, hireCompensation, hiredApplication, hireInput, movedApplication,
  offeredApplication, openingAfterHire, pipelineCounts, respondedApplication, retentionDue, scrubbedInterview, validateApplication, validateFeedback, validateHire,
  openApplication, withReferral, REFERRAL_RECEIVED,
  validateInterview, validateOffer, validateOfferResponse, validateOpening, validateOpeningStatus, validateRequester, validateStage,
} from "@/lib/recruitment";
import type { Application, Database, JobOpening } from "@/lib/types";
import { type Ctx, isPrivileged, requirePrivileged, requireScope } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, parse, patchOf } from "../validate";
import { createEmployee } from "./employees";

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

// ---- Openings ----

/** Everyone sees open roles (without pay); admin, HR and the hiring manager see everything about theirs. */
function openingFor(db: Database, ctx: Ctx, o: JobOpening) {
  const v = viewer(ctx);
  if (isPrivileged(ctx) || canManageOpening(o, v) || o.requested_by === v.id) return { ...o, counts: pipelineCounts(db, o.id) };
  if (o.status !== "open") return null;
  const { salary_min: _a, salary_max: _b, requested_by: _c, ...pub } = o;
  return pub;
}

export const OpeningsQuery = z.object({ status: z.enum(["requested", "open", "on_hold", "filled", "closed"]).optional() });
export async function listOpenings(ctx: Ctx, query: unknown) {
  requireScope(ctx, "employees:read");
  const q = parse(OpeningsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  return { data: db.job_openings.filter((o) => !q.status || o.status === q.status).map((o) => openingFor(db, ctx, o)).filter(Boolean) };
}

export async function getOpening(ctx: Ctx, id: string) {
  requireScope(ctx, "employees:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const o = db.job_openings.find((x) => x.id === id);
  const out = o && openingFor(db, ctx, o);
  if (!out) throw notFound("Opening");
  return out;
}

export const OpeningBody = z.object({
  title: z.string().max(160), department_id: z.string(), location_id: z.string(), client_id: z.string().nullable().default(null), hiring_manager_id: z.string(),
  headcount: z.number().int(), employment_type: z.enum(["full_time", "part_time", "contractor", "intern"]).default("full_time"),
  salary_min: z.number(), salary_max: z.number(), description: z.string().max(8000), target_start: isoDate.nullable().default(null),
}).strict();

export async function createOpening(ctx: Ctx, body: unknown) {
  requireScope(ctx, "employees:write");
  const input = parse(OpeningBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  check({ ...validateOpening(db, input), ...validateRequester(db, v, input) });
  return ctx.repo.insert("job_openings", buildOpening(input, v, ctx.repo.newId("op"), ctx.orgId, ctx.now));
}

export const OpeningPatch = patchOf(OpeningBody).extend({ status: z.enum(["open", "on_hold", "closed"]).optional() }).strict();
export async function updateOpening(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const { status, ...patch } = parse(OpeningPatch, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const o = db.job_openings.find((x) => x.id === id);
  if (!o) throw notFound("Opening");
  const next = { ...o, ...patch };
  if (Object.keys(patch).length) check(validateOpening(db, next));
  if (status) check(validateOpeningStatus(db, viewer(ctx), next, status));
  const statusPatch: Partial<JobOpening> = status ? { status, opened_at: o.opened_at ?? (status === "open" ? ctx.now : null), closed_at: status === "closed" ? ctx.now : null } : {};
  const [row] = await ctx.repo.update("job_openings", "id", id, { ...patch, ...statusPatch } as Partial<JobOpening>);
  return row;
}

export async function approveOpening(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "employees:write");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const o = db.job_openings.find((x) => x.id === id);
  if (!o) throw notFound("Opening");
  if (o.status !== "requested") throw conflict("Only requested openings need approval.");
  const [row] = await ctx.repo.update("job_openings", "id", id, { status: "open", opened_at: ctx.now });
  return row;
}

// ---- Applications ----

async function load(ctx: Ctx, id: string): Promise<{ db: Database; a: Application }> {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const a = db.applications.find((x) => x.id === id);
  const access = a && applicationAccess(db, viewer(ctx), a);
  if (!a || !access || access === "referrer") throw notFound("Application");
  return { db, a };
}
async function save(ctx: Ctx, a: Application) {
  const [row] = await ctx.repo.update("applications", "id", a.id, a);
  const db = await ctx.repo.snapshot(ctx.orgId);
  return applicationFor(db, viewer(ctx), row);
}

export const ApplicationsQuery = z.object({ opening_id: z.string().optional(), stage: z.enum(["applied", "screening", "interview", "offer", "hired", "rejected", "withdrawn"]).optional() });
export async function listApplications(ctx: Ctx, query: unknown) {
  requireScope(ctx, "employees:read");
  const q = parse(ApplicationsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  return {
    data: db.applications
      .filter((a) => (!q.opening_id || a.opening_id === q.opening_id) && (!q.stage || a.stage === q.stage) && applicationAccess(db, v, a) !== "referrer")
      .map((a) => applicationFor(db, v, a)).filter(Boolean),
  };
}

export async function getApplication(ctx: Ctx, id: string) {
  requireScope(ctx, "employees:read");
  const { db, a } = await load(ctx, id);
  return applicationFor(db, viewer(ctx), a);
}

const candidateFields = {
  first_name: z.string().max(80), last_name: z.string().max(80), email: z.string().max(200), phone: z.string().max(40).nullable().optional(),
  resume_name: z.string().max(200).nullable().optional(), notes: z.string().max(4000).nullable().optional(), consent_future: z.boolean().optional(),
};
export const ApplicationBody = z.object({ opening_id: z.string(), source: z.enum(["career_site", "job_board", "walk_in", "agency"]), ...candidateFields }).strict();

async function apply(ctx: Ctx, input: z.infer<typeof ApplicationBody> | (z.infer<typeof ReferralBody> & { source: "referral"; referred_by: string })) {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const v = viewer(ctx);
  const { opening_id, ...cand } = input;
  check(validateApplication(db, v, opening_id, cand));
  const by = ctx.principal.kind === "user" ? v.id : null;
  const { candidate, application, isNew } = buildApplication(db, opening_id, cand, by, { candidate: ctx.repo.newId("cand"), application: ctx.repo.newId("app") }, ctx.orgId, ctx.now);
  if (isNew) await ctx.repo.insert("candidates", candidate);
  else await ctx.repo.update("candidates", "id", candidate.id, candidate);
  return ctx.repo.insert("applications", application);
}

export async function createApplication(ctx: Ctx, body: unknown) {
  requireScope(ctx, "employees:write");
  const app = await apply(ctx, parse(ApplicationBody, body));
  const db = await ctx.repo.snapshot(ctx.orgId);
  return applicationFor(db, viewer(ctx), app);
}

export const StageBody = z.object({ stage: z.enum(["applied", "screening", "interview", "offer", "hired", "rejected", "withdrawn"]), note: z.string().max(2000).nullable().optional() }).strict();
export async function moveStage(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const input = parse(StageBody, body);
  const { db, a } = await load(ctx, id);
  check(validateStage(db, viewer(ctx), a, input));
  return save(ctx, movedApplication(a, input, viewer(ctx).id, ctx.now));
}

// ---- Interviews ----

export const InterviewBody = z.object({ kind: z.enum(["phone", "skills", "panel", "final"]), at: z.string().datetime({ offset: true }), place: z.string().max(300).nullable().optional(), interviewer_id: z.string() }).strict();
export async function scheduleInterview(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const input = parse(InterviewBody, body);
  const { db, a } = await load(ctx, id);
  const v = viewer(ctx);
  check(validateInterview(db, v, a, input, ctx.now));
  const iv = await ctx.repo.insert("interviews", buildInterview(a, input, ctx.repo.newId("iv"), ctx.orgId));
  if (a.stage !== "interview") await ctx.repo.update("applications", "id", a.id, movedApplication(a, { stage: "interview" }, v.id, ctx.now));
  return iv;
}

export const FeedbackBody = z.object({ rating: z.number().int(), recommendation: z.enum(["strong_yes", "yes", "no", "strong_no"]), notes: z.string().max(8000) }).strict();
export async function feedback(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const input = parse(FeedbackBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const i = db.interviews.find((x) => x.id === id);
  if (!i || i.interviewer_id !== me.id && !isPrivileged(ctx)) throw notFound("Interview");
  check(validateFeedback(i, me.id, input, ctx.now));
  const [row] = await ctx.repo.update("interviews", "id", id, { rating: input.rating, recommendation: input.recommendation, notes: input.notes.trim(), submitted_at: ctx.now });
  return row;
}

// ---- Offers and hiring ----

export const OfferBody = z.object({ salary: z.number(), start_date: isoDate, expires: isoDate }).strict();
export async function offer(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const input = parse(OfferBody, body);
  const { db, a } = await load(ctx, id);
  check(validateOffer(db, viewer(ctx), a, input, today(ctx)));
  return save(ctx, offeredApplication(a, input, viewer(ctx).id, ctx.now));
}

export const OfferResponseBody = z.object({ accepted: z.boolean() }).strict();
export async function offerResponse(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const input = parse(OfferResponseBody, body);
  const { a } = await load(ctx, id);
  check(validateOfferResponse(viewer(ctx), a, input.accepted, today(ctx)));
  return save(ctx, respondedApplication(a, input.accepted, viewer(ctx).id, ctx.now));
}

export async function hire(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "employees:write");
  const { db, a } = await load(ctx, id);
  check(validateHire(db, viewer(ctx), a));
  const employee = await createEmployee(ctx, hireInput(db, a));
  const hired = hiredApplication(a, employee.id, viewer(ctx).id, ctx.now);
  await ctx.repo.update("applications", "id", a.id, hired);
  const compensation = await ctx.repo.insert("compensation", hireCompensation(db, a, employee.id, ctx.repo.newId("comp")));
  const after = await ctx.repo.snapshot(ctx.orgId);
  const filled = openingAfterHire(after, after.job_openings.find((o) => o.id === a.opening_id)!, ctx.now);
  if (filled) await ctx.repo.update("job_openings", "id", filled.id, { status: "filled", closed_at: ctx.now });
  return { application: applicationFor(after, viewer(ctx), hired), employee, compensation };
}

// ---- Referrals ----

export const ReferralBody = z.object({ opening_id: z.string(), ...candidateFields }).strict();
export async function refer(ctx: Ctx, body: unknown) {
  requireScope(ctx, "employees:write");
  const me = person(ctx);
  const input = parse(ReferralBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const referral = { ...input, source: "referral" as const, referred_by: me.id };
  const { opening_id, ...cand } = referral;
  check(validateApplication(db, me, opening_id, cand));
  // The same answer whether or not they're already a candidate, so a referral can't be used to find out who applied.
  const existing = openApplication(db, opening_id, input.email);
  if (existing) await ctx.repo.update("applications", "id", existing.id, { history: withReferral(existing, me.id, ctx.now).history });
  else await apply(ctx, referral);
  return { message: REFERRAL_RECEIVED };
}

/** The people I referred: name, opening and stage only. */
export async function myReferrals(ctx: Ctx) {
  requireScope(ctx, "employees:read");
  const me = person(ctx);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const mine = new Set(db.candidates.filter((c) => c.referred_by === me.id).map((c) => c.id));
  return {
    data: db.applications.filter((a) => mine.has(a.candidate_id)).map((a) => {
      const c = db.candidates.find((x) => x.id === a.candidate_id)!;
      return { id: a.id, opening_id: a.opening_id, opening_title: db.job_openings.find((o) => o.id === a.opening_id)?.title ?? null, candidate: { first_name: c.first_name, last_name: c.last_name }, stage: a.stage, referred_on: a.created_at.slice(0, 10) };
    }),
  };
}

// ---- Retention ----

export async function anonymize(ctx: Ctx) {
  requirePrivileged(ctx, "employees:write");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const due = retentionDue(db, today(ctx));
  const ids = new Set(due.map((c) => c.id));
  for (const c of due) await ctx.repo.update("candidates", "id", c.id, anonymized(c, ctx.now));
  for (const i of db.interviews) {
    const a = db.applications.find((x) => x.id === i.application_id);
    if (a && ids.has(a.candidate_id) && i.notes) await ctx.repo.update("interviews", "id", i.id, scrubbedInterview(i));
  }
  return { anonymized: due.length };
}
