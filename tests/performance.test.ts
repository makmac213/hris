// Performance reviews, goals and probationary evaluations (docs/performance.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, TODAY } from "@/lib/mock-data";
import {
  cyclePeople, launchReviews, managerReviewed, overallOf, probationDecided, probationDates, probationReview, probationRows, reviewFor, selfReviewed,
  validateGoal, validateManager, validateProbationDecision, validateSelf, validateStartProbation,
} from "@/lib/performance";
import { addDays } from "@/lib/format";
import type { Database, PerformanceReview } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const NOW = `${TODAY}T02:00:00.000Z`;
const emp = (id: string, db: Database = seed) => db.employees.find((e) => e.id === id)!;
const review = (pred: (r: PerformanceReview) => boolean) => seed.performance_reviews.find(pred)!;
const annual = (eid: string) => review((r) => r.cycle_id === "cyc-2026" && r.employee_id === eid);
const all = (ids: string[], n: number) => Object.fromEntries(ids.map((id) => [id, n]));
const core = seed.competencies.filter((c) => c.kind === "core").map((c) => c.id);
const standards = seed.competencies.filter((c) => c.kind === "probation").map((c) => c.id);

test("a launched cycle reviews everyone with a manager, except people on probation", () => {
  const c = seed.review_cycles.find((x) => x.id === "cyc-2026")!;
  const people = cyclePeople(seed, c, TODAY).map((e) => e.id);
  assert.ok(people.includes("e16"));
  assert.ok(!people.includes("e53"), "on probation");
  assert.ok(!people.includes("e01"), "no manager");
  assert.equal(launchReviews(seed, c, TODAY, NOW, () => "x", "o").length, 0, "launching again adds nobody new");
});

test("overall rating: goals by weight for the cycle's share, competencies for the rest", () => {
  const r = annual("e16");
  const goals = seed.goals.filter((g) => g.employee_id === "e16").map((g) => g.id);
  // Goals all 5, competencies all 3: 60% of 5 + 40% of 3 = 4.2
  assert.equal(overallOf(seed, r, { ...all(goals, 5), ...all(core, 3) }), 4.2);
  // No goals: competencies only.
  assert.equal(overallOf(seed, annual("e19"), all(core, 4)), 4);
  // Goal weights count: 40% goal at 1 and 60% goals at 5 is 3.4 for the goal part.
  assert.equal(overallOf(seed, r, { "goal-e16-1": 1, "goal-e16-2": 5, "goal-e16-3": 5, ...all(core, 3.4) }), 3.4);
});

test("self review first; the manager can go ahead once it's overdue; nobody reviews themselves", () => {
  const r = annual("e19");
  assert.ok(validateSelf(seed, r, "e08", { ratings: all(core, 3), comment: "A good year overall." }).body, "not theirs");
  assert.ok(validateSelf(seed, r, "e19", { ratings: all(core.slice(1), 3), comment: "A good year overall." }).ratings, "every item rated");
  assert.deepEqual(validateSelf(seed, r, "e19", { ratings: all(core, 3), comment: "A good year overall." }), {});
  const m = { ratings: all(core, 4), strengths: "Clear roadmaps, strong with customers.", improvements: "Delegate more of the analysis." };
  assert.ok(validateManager(seed, r, emp("e08"), m, TODAY).body, "self review not yet due");
  assert.deepEqual(validateManager(seed, r, emp("e08"), m, addDays(r.self_due!, 1)), {});
  assert.ok(validateManager(seed, r, emp("e19"), m, addDays(r.self_due!, 1)).body, "own review");
  assert.ok(validateManager(seed, r, emp("e16"), m, addDays(r.self_due!, 1)).body, "not their manager");
});

test("the person sees the manager's part only once it's shared", () => {
  const r = annual("e12");
  assert.equal(r.status, "submitted");
  assert.deepEqual(reviewFor(seed, emp("e12"), r)!.manager_ratings, {});
  assert.equal(reviewFor(seed, emp("e12"), r)!.strengths, null);
  assert.ok(reviewFor(seed, emp("e06"), r)!.strengths, "the manager");
  assert.equal(reviewFor(seed, emp("e16"), r), null, "a peer");
  const shared = annual("e13");
  assert.ok(reviewFor(seed, emp("e13"), shared)!.strengths);
});

test("goals: weights add up to 100, and they lock once the review is done", () => {
  const g = { employee_id: "e16", cycle_id: "cyc-2026", title: "Write the on-call guide", weight: 10 };
  assert.ok(validateGoal(seed, emp("e16"), g).weight, "already at 100");
  assert.deepEqual(validateGoal(seed, emp("e19"), { ...g, employee_id: "e19" }), {});
  assert.ok(validateGoal(seed, emp("e16"), { ...g, employee_id: "e19" }).body, "not theirs");
  assert.ok(validateGoal(seed, emp("e06"), { ...g, employee_id: "e13", weight: 0 }).body, "review done");
});

test("probation: evaluation dates, what's due, and who can start one", () => {
  const rows = probationRows(seed, TODAY);
  const b = rows.find((p) => p.employee.id === "e53")!;
  assert.equal(b.end, probationDates(emp("e53")).end);
  assert.equal(b.final.due, addDays(b.end, -15));
  assert.equal(b.next, "Finish the final evaluation");
  assert.ok(b.overdue);
  assert.ok(!rows.some((p) => p.employee.id === "e34"), "hasn't started");
  assert.ok(validateStartProbation(seed, emp("e41"), "e53", "probation_final", TODAY).body, "already exists");
  assert.deepEqual(validateStartProbation(seed, emp("e24"), "e37", "probation_mid", TODAY), {});
  assert.ok(validateStartProbation(seed, emp("e41"), "e37", "probation_mid", TODAY).body, "not their manager");
  assert.ok(validateStartProbation(seed, emp("e10"), "e16", "probation_mid", TODAY).body, "regular");
});

test("probation: not regularizing needs a standard rated 2 or lower, before probation ends", () => {
  const f = review((r) => r.id === "rv-e53-final");
  const m = { ratings: all(standards, 3), strengths: "Customers like her, never late.", improvements: "Quality is borderline.", recommendation: "not_regularize" as const };
  assert.ok(validateManager(seed, f, emp("e41"), m, TODAY).recommendation);
  const ok = { ...m, ratings: { ...all(standards, 3), "ps-quality": 2 } };
  assert.deepEqual(validateManager(seed, f, emp("e41"), ok, TODAY), {});
  const done = managerReviewed(seed, f, ok, NOW);
  const end = probationDates(emp("e53")).end;
  assert.ok(validateProbationDecision(seed, done, emp("e41"), { decision: "not_regularized", date: end }, TODAY).body, "HR decides");
  assert.ok(validateProbationDecision(seed, done, emp("e10"), { decision: "not_regularized", date: addDays(end, 1) }, TODAY).date, "past probation");
  assert.deepEqual(validateProbationDecision(seed, done, emp("e10"), { decision: "not_regularized", date: end }, TODAY), {});
  const d = probationDecided(seed, done, "e10", { decision: "not_regularized", date: end }, NOW);
  assert.deepEqual(d.employeePatch, { end_date: end, separation_reason: "failed_probation", separation_notice_date: TODAY });
  const reg = probationDecided(seed, done, "e10", { decision: "regularized", date: addDays(end, 1) }, NOW);
  assert.equal(reg.employeePatch.employment_status_ph, "regular");
  // Past probation without a decision, they're regular: no decision can be made.
  assert.ok(validateProbationDecision(seed, done, emp("e10"), { decision: "regularized", date: addDays(end, 1) }, addDays(end, 1)).body);
});

test("probation without written standards can't end in not regularizing", () => {
  const db: Database = { ...seed, employees: seed.employees.map((e) => (e.id === "e53" ? { ...e, standards_given_on: null } : e)) };
  const f = managerReviewed(db, probationReview(db, emp("e53", db), "probation_final", "p", "o", NOW), { ratings: { ...all(standards, 3), "ps-quality": 1 }, strengths: "Customers like her.", improvements: "Quality.", recommendation: "not_regularize" }, NOW);
  assert.match(validateProbationDecision(db, f, emp("e10"), { decision: "not_regularized", date: TODAY }, TODAY).body!, /no longer on probation/);
});

// ---- API ----

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown, now = NOW) {
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers: { authorization: `Bearer dev:${as}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), () => now);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: a cycle review from self review to acknowledgement", async () => {
  const id = annual("e19").id;
  assert.equal((await call("GET", `/reviews/${id}`, "e16")).status, 404);
  assert.equal((await call("POST", `/reviews/${id}/self`, "e19", { ratings: all(core, 4), comment: "Shipped the leave planner and the approvals rework." })).status, 200);
  const later = `${addDays(TODAY, 1)}T02:00:00.000Z`;
  assert.equal((await call("POST", `/reviews/${id}/manager`, "e19", { ratings: all(core, 5), strengths: "x".repeat(20), improvements: "x".repeat(20) }, later)).status, 409, "e19 is the subject: reads it, never writes the manager part");
  const m = await call("POST", `/reviews/${id}/manager`, "e08", { ratings: all(core, 4), strengths: "Shipped two big features on time.", improvements: "Write more of the reasoning down." }, later);
  assert.equal(m.status, 200);
  assert.equal(m.body.overall, 4);
  const hidden = await call("GET", `/reviews/${id}`, "e19", undefined, later);
  assert.equal(hidden.body.strengths, null);
  assert.equal((await call("POST", `/reviews/${id}/acknowledge`, "e19", {}, later)).status, 409);
  assert.equal((await call("POST", `/reviews/${id}/share`, "e08", undefined, later)).status, 200);
  const ack = await call("POST", `/reviews/${id}/acknowledge`, "e19", { comment: "Fair." }, later);
  assert.equal(ack.body.status, "acknowledged");
  assert.equal(ack.body.strengths, "Shipped two big features on time.");
});

test("API: probation evaluation and decision; goals and cycles", async () => {
  const p = await call("GET", "/probation", "e41");
  assert.deepEqual(p.body.data.map((x: { employee_id: string }) => x.employee_id), ["e53"]);
  const f = await call("POST", "/reviews/rv-e53-final/manager", "e41", { ratings: { ...all(standards, 4), "ps-quality": 3 }, strengths: "Customers like her and she's never late.", improvements: "Keep quality above 90%.", recommendation: "regularize" });
  assert.equal(f.status, 200);
  assert.equal((await call("POST", "/reviews/rv-e53-final/probation-decision", "e41", { decision: "regularized", date: "2026-12-12" })).status, 403);
  const d = await call("POST", "/reviews/rv-e53-final/probation-decision", "e10", { decision: "regularized", date: "2026-12-12" });
  assert.equal(d.status, 200);
  const e = await call("GET", "/employees/e53", "e10");
  assert.equal(e.body.employment_status_ph, "regular");
  assert.equal((await call("POST", "/reviews", "e41", { employee_id: "e53", kind: "probation_mid" })).status, 409, "no longer on probation");

  assert.equal((await call("POST", "/goals", "e19", { employee_id: "e19", cycle_id: "cyc-2026", title: "Run the 2027 planning", weight: 110 })).status, 422);
  const g = await call("POST", "/goals", "e19", { employee_id: "e19", cycle_id: "cyc-2026", title: "Run the 2027 planning", weight: 50 });
  assert.equal(g.status, 201);
  assert.equal((await call("PATCH", `/goals/${g.body.id}`, "e19", { progress: 40 })).body.progress, 40);
  assert.equal((await call("GET", "/goals?employee_id=e19", "e16")).body.data.length, 0);

  assert.equal((await call("POST", "/review-cycles", "e19", { name: "x", period_start: "2027-01-01", period_end: "2027-06-30", self_due: "2027-07-01", manager_due: "2027-07-10" })).status, 403);
  const c = await call("POST", "/review-cycles", "e10", { name: "2027 mid-year", period_start: "2027-01-01", period_end: "2027-06-30", self_due: "2027-07-10", manager_due: "2027-07-24", goal_weight: 50 });
  assert.equal(c.status, 201);
  const l = await call("POST", `/review-cycles/${c.body.id}/launch`, "e10");
  assert.ok(l.body.created > 30);
});
