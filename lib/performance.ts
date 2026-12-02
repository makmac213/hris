// Performance reviews, goals and probationary evaluations (docs/performance.md).

import type { Competency, Database, Employee, Goal, PerformanceReview, Ratings, ReviewCycle, ReviewKind, ReviewStatus } from "./types";
import { addDays, displayName, formatDate } from "./format";
import { legalStatus, probationEndFor } from "./employment";

// ---- Labels and defaults ------------------------------------------------------------------------

export const RATING_LABEL: Record<number, string> = { 5: "Outstanding", 4: "Exceeds expectations", 3: "Meets expectations", 2: "Needs improvement", 1: "Unsatisfactory" };
export const KIND_LABEL: Record<ReviewKind, string> = { cycle: "Review", probation_mid: "Mid-probation evaluation", probation_final: "Final probation evaluation" };
export const STATUS_LABEL: Record<ReviewStatus, string> = {
  self_review: "Self review", manager_review: "Manager review", submitted: "Ready to share", shared: "Shared", acknowledged: "Acknowledged",
};
export const ratingText = (n: number | null | undefined) => (n == null ? "" : `${n.toFixed(1)}, ${RATING_LABEL[Math.round(n)]}`);

const C = (id: string, kind: Competency["kind"], name: string, description: string): Competency => ({ id, organization_id: "", kind, name, description, active: true });
export const DEFAULT_COMPETENCIES: Competency[] = [
  C("cp-quality", "core", "Quality of work", "Accurate, complete and to the standard the role needs."),
  C("cp-productivity", "core", "Productivity", "Gets the expected volume done on time."),
  C("cp-teamwork", "core", "Teamwork", "Helps others and shares what they know."),
  C("cp-communication", "core", "Communication", "Clear in writing and speech, with customers and the team."),
  C("cp-initiative", "core", "Initiative", "Sees what needs doing and does it without being asked."),
  C("cp-reliability", "core", "Reliability", "Shows up on time, keeps commitments, follows through."),
  C("ps-attendance", "probation", "Attendance and punctuality", "No unexcused absences; late no more than 3 times a month."),
  C("ps-quality", "probation", "Quality of work", "Quality score of at least 85% on audited work."),
  C("ps-targets", "probation", "Meets targets", "Meets the role's productivity target by month 4."),
  C("ps-policies", "probation", "Follows company policies", "No breach of the code of conduct."),
  C("ps-training", "probation", "Completes training", "Finishes the onboarding curriculum and passes its assessments."),
];

export const MID_PROBATION_DAY = 90;
export const FINAL_LEAD_DAYS = 15;
export const DEFAULT_GOAL_WEIGHT = 60;

// ---- What's rated --------------------------------------------------------------------------------

export function criteria(db: Database, r: Pick<PerformanceReview, "kind" | "employee_id" | "cycle_id">): { competencies: Competency[]; goals: Goal[] } {
  const kind = r.kind === "cycle" ? "core" : "probation";
  return {
    competencies: db.competencies.filter((c) => c.kind === kind && c.active),
    goals: r.kind === "cycle" ? db.goals.filter((g) => g.employee_id === r.employee_id && g.cycle_id === r.cycle_id && g.status !== "dropped") : [],
  };
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Weighted: goals by their weights for the cycle's goal share, competencies for the rest. Probation: the plain average. */
export function overallOf(db: Database, r: Pick<PerformanceReview, "kind" | "employee_id" | "cycle_id">, ratings: Ratings): number | null {
  const { competencies, goals } = criteria(db, r);
  const comp = avg(competencies.map((c) => ratings[c.id]).filter((x): x is number => typeof x === "number"));
  if (r.kind !== "cycle" || !goals.length) return comp == null ? null : Math.round(comp * 10) / 10;
  const w = goals.reduce((n, g) => n + g.weight, 0);
  const goal = w ? goals.reduce((n, g) => n + (ratings[g.id] ?? 0) * g.weight, 0) / w : null;
  const share = (db.review_cycles.find((c) => c.id === r.cycle_id)?.goal_weight ?? DEFAULT_GOAL_WEIGHT) / 100;
  const total = goal == null ? comp : comp == null ? goal : goal * share + comp * (1 - share);
  return total == null ? null : Math.round(total * 10) / 10;
}

function checkRatings(db: Database, r: PerformanceReview, ratings: Ratings, e: Record<string, string>) {
  const { competencies, goals } = criteria(db, r);
  const ids = [...competencies.map((c) => c.id), ...goals.map((g) => g.id)];
  if (ids.some((id) => !Number.isInteger(ratings[id]) || ratings[id] < 1 || ratings[id] > 5)) e.ratings = "Rate every item from 1 to 5.";
}

// ---- Who sees what ---------------------------------------------------------------------------------

type Viewer = Pick<Employee, "id" | "role">;
const isHr = (v: Pick<Employee, "role">) => v.role === "admin" || v.role === "hr";
const managerOf = (db: Database, employeeId: string) => db.employees.find((e) => e.id === employeeId)?.manager_id ?? null;

/** "hr", "manager" (the reviewer or the current manager), "self", or null. */
export function reviewAccess(db: Database, v: Viewer, r: PerformanceReview): "hr" | "manager" | "self" | null {
  if (r.employee_id === v.id) return "self";
  if (isHr(v)) return "hr";
  if (r.reviewer_id === v.id || managerOf(db, r.employee_id) === v.id) return "manager";
  return null;
}

/** The person sees the manager's part only once it's shared. */
export function reviewFor(db: Database, v: Viewer, r: PerformanceReview) {
  const a = reviewAccess(db, v, r);
  if (!a) return null;
  if (a === "self" && !r.shared_at) return { ...r, manager_ratings: {}, strengths: null, improvements: null, overall: null, recommendation: null };
  return r;
}

export const canSeeGoals = (db: Database, v: Viewer, employeeId: string) => v.id === employeeId || isHr(v) || managerOf(db, employeeId) === v.id;

// ---- Cycles ------------------------------------------------------------------------------------------

export interface CycleInput { name: string; period_start: string; period_end: string; self_due: string; manager_due: string; goal_weight: number }

export function validateCycle(input: CycleInput): Record<string, string> {
  const e: Record<string, string> = {};
  if (!input.name?.trim()) e.name = "Name the cycle, like 2026 annual review.";
  if (!input.period_start || !input.period_end || input.period_end < input.period_start) e.period_end = "The period ends after it starts.";
  if (!input.self_due) e.self_due = "When are self reviews due?";
  if (!input.manager_due) e.manager_due = "When are manager reviews due?";
  else if (input.self_due && input.manager_due < input.self_due) e.manager_due = "Manager reviews are due after self reviews.";
  if (!Number.isInteger(input.goal_weight) || input.goal_weight < 0 || input.goal_weight > 100) e.goal_weight = "From 0 to 100.";
  return e;
}

/** Who a launched cycle reviews: active, started before the period ended, with a manager, and not on probation. */
export function cyclePeople(db: Database, c: ReviewCycle, today: string): Employee[] {
  return db.employees.filter((e) => e.status !== "offboarded" && !e.end_date && e.start_date <= c.period_end && e.manager_id && !onProbation(e, today));
}

export function launchReviews(db: Database, c: ReviewCycle, today: string, nowIso: string, newId: () => string, orgId: string): PerformanceReview[] {
  const have = new Set(db.performance_reviews.filter((r) => r.cycle_id === c.id).map((r) => r.employee_id));
  return cyclePeople(db, c, today).filter((e) => !have.has(e.id)).map((e) => blankReview(newId(), orgId, e, "cycle", c.id, c.manager_due, c.self_due, nowIso));
}

export function blankReview(id: string, orgId: string, e: Employee, kind: ReviewKind, cycleId: string | null, due: string, selfDue: string | null, nowIso: string): PerformanceReview {
  return {
    id, organization_id: orgId, employee_id: e.id, reviewer_id: e.manager_id ?? "", kind, cycle_id: cycleId, due_date: due, self_due: selfDue,
    status: kind === "cycle" ? "self_review" : "manager_review", self_ratings: {}, self_comment: null, self_submitted_at: null,
    manager_ratings: {}, strengths: null, improvements: null, overall: null, recommendation: null, manager_submitted_at: null,
    shared_at: null, acknowledged_at: null, employee_comment: null, decision: null, decision_date: null, decided_by: null, decided_at: null, created_at: nowIso,
  };
}

// ---- Goals --------------------------------------------------------------------------------------------

export interface GoalInput { employee_id: string; cycle_id: string | null; title: string; description?: string | null; weight: number; due_date?: string | null; progress?: number; status?: Goal["status"] }

export function validateGoal(db: Database, actor: Viewer, input: GoalInput, id?: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!canSeeGoals(db, actor, input.employee_id)) e.body = "Only the person, their manager, admin and HR can set their goals.";
  if (!input.title?.trim()) e.title = "Say what the goal is.";
  if (!Number.isInteger(input.weight) || input.weight < 0 || input.weight > 100) e.weight = "From 0 to 100.";
  else {
    const others = db.goals.filter((g) => g.id !== id && g.employee_id === input.employee_id && g.cycle_id === input.cycle_id && g.status !== "dropped").reduce((n, g) => n + g.weight, 0);
    if ((input.status ?? "active") !== "dropped" && others + input.weight > 100) e.weight = `Weights add up to 100. ${100 - others} is left.`;
  }
  if (input.progress != null && (!Number.isInteger(input.progress) || input.progress < 0 || input.progress > 100)) e.progress = "From 0 to 100%.";
  const cycle = db.review_cycles.find((c) => c.id === input.cycle_id);
  if (input.cycle_id && !cycle) e.cycle_id = "That cycle doesn't exist.";
  else if (cycle?.status === "closed") e.cycle_id = "That cycle is closed.";
  else if (cycle && db.performance_reviews.some((r) => r.cycle_id === cycle.id && r.employee_id === input.employee_id && r.manager_submitted_at)) e.body = "The review for this cycle is done, so its goals are locked.";
  return e;
}

// ---- Probation -------------------------------------------------------------------------------------

export const onProbation = (e: Employee, today: string) =>
  e.employment_status_ph === "probationary" && e.status !== "offboarded" && !e.end_date && legalStatus(e, today).status === "probationary";

export function probationDates(e: Employee) {
  const end = e.probation_end_date ?? probationEndFor(e.start_date);
  return { end, mid: addDays(e.start_date, MID_PROBATION_DAY - 1), final: addDays(end, -FINAL_LEAD_DAYS) };
}

export interface ProbationRow {
  employee: Employee;
  end: string;
  mid: { due: string; review: PerformanceReview | undefined };
  final: { due: string; review: PerformanceReview | undefined };
  next: string | null; // what's needed now
  overdue: boolean;
}

export function probationRows(db: Database, today: string): ProbationRow[] {
  return db.employees.filter((e) => onProbation(e, today) && e.start_date <= today).map((e) => {
    const d = probationDates(e);
    const find = (k: ReviewKind) => db.performance_reviews.find((r) => r.employee_id === e.id && r.kind === k);
    const mid = { due: d.mid, review: find("probation_mid") };
    const final = { due: d.final, review: find("probation_final") };
    let next: string | null = null, overdue = false;
    const soon = (due: string) => due <= addDays(today, 14);
    if (final.review?.manager_submitted_at && !final.review.decision) { next = "Decide: regularize or not"; overdue = today > addDays(d.end, -3); }
    else if (!final.review?.manager_submitted_at && soon(final.due)) { next = final.review ? "Finish the final evaluation" : "Start the final evaluation"; overdue = today > final.due; }
    else if (!mid.review?.manager_submitted_at && soon(mid.due) && !final.review) { next = mid.review ? "Finish the mid-probation evaluation" : "Start the mid-probation evaluation"; overdue = today > mid.due; }
    return { employee: e, end: d.end, mid, final, next, overdue };
  }).sort((a, b) => a.end.localeCompare(b.end));
}

export function validateStartProbation(db: Database, actor: Viewer, employeeId: string, kind: ReviewKind, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  const emp = db.employees.find((x) => x.id === employeeId);
  if (kind === "cycle") e.kind = "Cycle reviews come from launching a cycle.";
  if (!emp) e.employee_id = "Choose who it's for.";
  else if (actor.id === emp.id) e.body = "Your manager or HR starts your evaluation.";
  else if (!isHr(actor) && emp.manager_id !== actor.id) e.body = "Only their manager, admin or HR can do this.";
  else if (!onProbation(emp, today)) e.body = `${displayName(emp)} isn't on probation.`;
  else if (!emp.manager_id) e.body = `${displayName(emp)} has no manager to evaluate them.`;
  else if (db.performance_reviews.some((r) => r.employee_id === emp.id && r.kind === kind)) e.body = "That evaluation already exists.";
  return e;
}

export function probationReview(db: Database, e: Employee, kind: ReviewKind, id: string, orgId: string, nowIso: string) {
  const d = probationDates(e);
  return blankReview(id, orgId, e, kind, null, kind === "probation_mid" ? d.mid : d.final, null, nowIso);
}

// ---- The steps -------------------------------------------------------------------------------------

export interface SelfInput { ratings: Ratings; comment: string }
export function validateSelf(db: Database, r: PerformanceReview, actorId: string, input: SelfInput): Record<string, string> {
  const e: Record<string, string> = {};
  if (actorId !== r.employee_id) e.body = "Only the person writes their self review.";
  else if (r.status !== "self_review") e.body = r.kind === "cycle" ? "The self review is already in." : "Probationary evaluations have no self review.";
  checkRatings(db, r, input.ratings, e);
  if ((input.comment ?? "").trim().length < 10) e.comment = "Say what went well and what you want to work on.";
  return e;
}
export const selfReviewed = (r: PerformanceReview, input: SelfInput, nowIso: string): PerformanceReview =>
  ({ ...r, self_ratings: input.ratings, self_comment: input.comment.trim(), self_submitted_at: nowIso, status: "manager_review" });

export interface ManagerInput { ratings: Ratings; strengths: string; improvements: string; recommendation?: "regularize" | "not_regularize" | null }
export function validateManager(db: Database, r: PerformanceReview, actor: Viewer, input: ManagerInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  const mine = actor.id === r.reviewer_id || managerOf(db, r.employee_id) === actor.id || isHr(actor);
  if (actor.id === r.employee_id || !mine) e.body = "Only their manager, admin or HR writes this review.";
  else if (r.status === "self_review" && (!r.self_due || today <= r.self_due)) e.body = `Wait for the self review, due ${formatDate(r.self_due ?? today)}.`;
  else if (r.status !== "self_review" && r.status !== "manager_review") e.body = "The manager review is already in.";
  checkRatings(db, r, input.ratings, e);
  if ((input.strengths ?? "").trim().length < 10) e.strengths = "Name their strengths, with examples.";
  if ((input.improvements ?? "").trim().length < 10) e.improvements = "Say what to work on next.";
  if (r.kind !== "cycle") {
    if (!input.recommendation) e.recommendation = "Recommend regularizing or not.";
    else if (input.recommendation === "not_regularize" && !criteria(db, r).competencies.some((c) => (input.ratings[c.id] ?? 5) <= 2)) {
      e.recommendation = "Rate the standards not met at 2 or lower, so the record shows which ones.";
    }
  }
  return e;
}
export const managerReviewed = (db: Database, r: PerformanceReview, input: ManagerInput, nowIso: string): PerformanceReview => ({
  ...r, manager_ratings: input.ratings, strengths: input.strengths.trim(), improvements: input.improvements.trim(),
  recommendation: r.kind === "cycle" ? null : input.recommendation ?? null, overall: overallOf(db, r, input.ratings), manager_submitted_at: nowIso, status: "submitted",
});

export function validateShare(db: Database, r: PerformanceReview, actor: Viewer): Record<string, string> {
  if (actor.id === r.employee_id || reviewAccess(db, actor, r) === null) return { body: "Only their manager, admin or HR can share it." };
  if (r.status !== "submitted") return { body: r.shared_at ? "It's already shared." : "Finish the manager review first." };
  return {};
}

export function validateAcknowledge(r: PerformanceReview, actorId: string): Record<string, string> {
  if (actorId !== r.employee_id) return { body: "Only the person acknowledges their review." };
  if (r.status !== "shared") return { body: r.acknowledged_at ? "Already acknowledged." : "It hasn't been shared yet." };
  return {};
}

// ---- The probation decision --------------------------------------------------------------------------

export interface ProbationDecisionInput { decision: "regularized" | "not_regularized"; date: string }

export function validateProbationDecision(db: Database, r: PerformanceReview, actor: Viewer, input: ProbationDecisionInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  const emp = db.employees.find((x) => x.id === r.employee_id)!;
  if (!isHr(actor)) e.body = "Admin or HR decides.";
  else if (actor.id === emp.id) e.body = "Someone else in admin or HR decides about you.";
  else if (r.kind !== "probation_final") e.body = "The decision comes with the final evaluation.";
  else if (!r.manager_submitted_at) e.body = "Wait for the manager's evaluation.";
  else if (r.decision) e.body = "Already decided.";
  else if (!onProbation(emp, today)) e.body = `${displayName(emp)} is no longer on probation. ${legalStatus(emp, today).reason ?? ""}`.trim();
  if (Object.keys(e).length) return e;
  const end = probationDates(emp).end;
  if (!input.date) e.date = "Pick the date.";
  else if (input.decision === "regularized" && (input.date > addDays(end, 1) || input.date < emp.start_date)) e.date = `On or before ${formatDate(addDays(end, 1))}, the day after probation ends.`;
  else if (input.decision === "not_regularized") {
    if (input.date > end) e.date = `No later than ${formatDate(end)}. Working past probation makes them regular (Art. 296).`;
    else if (input.date < today) e.date = "Pick today or later.";
  }
  return e;
}

export function probationDecided(db: Database, r: PerformanceReview, actorId: string, input: ProbationDecisionInput, nowIso: string) {
  const today = nowIso.slice(0, 10);
  const review: PerformanceReview = { ...r, decision: input.decision, decision_date: input.date, decided_by: actorId, decided_at: nowIso };
  const employeePatch: Partial<Employee> = input.decision === "regularized"
    ? { employment_status_ph: "regular", regularized_on: input.date, contract_end_date: null }
    : { end_date: input.date, separation_reason: "failed_probation", separation_notice_date: today };
  return { review, employeePatch };
}

// ---- Alerts --------------------------------------------------------------------------------------------

export interface PerformanceAlert { employee: Employee; review?: PerformanceReview; text: string; overdue: boolean; link: string }

/** What's waiting on this viewer: HR sees everyone's, a manager their team's. */
export function performanceAlerts(db: Database, v: Viewer, today: string): PerformanceAlert[] {
  const out: PerformanceAlert[] = [];
  const mine = (e: Employee) => e.id !== v.id && (isHr(v) || e.manager_id === v.id);
  for (const p of probationRows(db, today)) {
    if (!p.next || !mine(p.employee)) continue;
    if (p.next.startsWith("Decide") && !isHr(v)) continue;
    const r = p.next.includes("final") || p.next.startsWith("Decide") ? p.final.review : p.mid.review;
    out.push({ employee: p.employee, review: r, text: `${p.next}${p.next.startsWith("Decide") ? `. Probation ends ${formatDate(p.end)}` : `, due ${formatDate(p.next.includes("final") ? p.final.due : p.mid.due)}`}`, overdue: p.overdue, link: r ? `/performance/${r.id}` : `/employees/${p.employee.id}?tab=performance` });
  }
  for (const r of db.performance_reviews) {
    if (r.kind !== "cycle" || r.manager_submitted_at) continue;
    const e = db.employees.find((x) => x.id === r.employee_id);
    if (!e || !mine(e) || (!isHr(v) && r.reviewer_id !== v.id)) continue;
    if (today > r.due_date) out.push({ employee: e, review: r, text: `Manager review was due ${formatDate(r.due_date)}`, overdue: true, link: `/performance/${r.id}` });
  }
  return out.sort((a, b) => Number(b.overdue) - Number(a.overdue));
}

/** Progress of a cycle, for its table. */
export function cycleProgress(db: Database, cycleId: string) {
  const rs = db.performance_reviews.filter((r) => r.cycle_id === cycleId);
  const by = (s: ReviewStatus) => rs.filter((r) => r.status === s).length;
  return { total: rs.length, self_review: by("self_review"), manager_review: by("manager_review"), submitted: by("submitted"), shared: by("shared"), acknowledged: by("acknowledged") };
}
