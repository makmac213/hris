// Discipline and incidents under due process: the code of conduct, notices to explain, hearings and decisions (docs/discipline.md).

import type {
  AppNotification, CaseFinding, Database, DisciplinaryCase, Employee, JustCause, OffenseCategory, OffenseGravity, OffenseType, PenaltyAction, PenaltyStep,
} from "./types";
import { addDays, displayName, formatDate } from "./format";
import { scheduleFor } from "./schedule";

// ---- Labels ---------------------------------------------------------------------------

export const GRAVITY_LABEL: Record<OffenseGravity, string> = { minor: "Minor", less_serious: "Less serious", serious: "Serious", grave: "Grave" };
export const OFFENSE_CATEGORY_LABEL: Record<OffenseCategory, string> = {
  attendance: "Attendance", conduct: "Conduct", integrity: "Integrity", safety: "Safety", performance: "Performance", other: "Other",
};
export const JUST_CAUSE_LABEL: Record<JustCause, string> = {
  serious_misconduct: "Serious misconduct", willful_disobedience: "Willful disobedience", gross_neglect: "Gross and habitual neglect",
  fraud: "Fraud", breach_of_trust: "Breach of trust", crime: "Crime against the employer or family", analogous: "Analogous cause",
};
export const ACTION_LABEL: Record<PenaltyAction, string> = { verbal_warning: "Verbal warning", written_warning: "Written warning", suspension: "Suspension", dismissal: "Dismissal" };

export const penaltyLabel = (p: PenaltyStep | null | undefined) =>
  !p ? "None" : p.action === "suspension" ? `${p.days}-day suspension` : ACTION_LABEL[p.action];

const hearingFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
/** A hearing time, in Philippine time. */
export const formatHearing = (iso: string) => hearingFmt.format(new Date(iso));

export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

// ---- The default code of conduct -------------------------------------------------------

const W = (action: PenaltyAction, days: number | null = null): PenaltyStep => ({ action, days });
const VW = W("verbal_warning"), WW = W("written_warning"), DIS = W("dismissal"), S = (d: number) => W("suspension", d);

const O = (id: string, code: string, name: string, category: OffenseCategory, gravity: OffenseGravity, ladder: PenaltyStep[], just_cause: JustCause | null, description: string | null = null): OffenseType => ({
  id, organization_id: "", code, name, category, gravity, ladder, just_cause, reset_months: 12, description, active: true,
});

/** A common Philippine code of conduct. A new organization starts with these; HR changes them. */
export const DEFAULT_OFFENSE_TYPES: OffenseType[] = [
  O("of-tardy", "A-1", "Habitual tardiness", "attendance", "minor", [WW, S(1), S(3), DIS], "gross_neglect", "Late more than 5 times in a month."),
  O("of-awol", "A-2", "Absence without leave", "attendance", "less_serious", [WW, S(3), S(7), DIS], "gross_neglect", "Not reporting for a scheduled shift without approved leave or notice."),
  O("of-sleep", "A-3", "Sleeping on duty", "attendance", "less_serious", [WW, S(3), DIS], "gross_neglect"),
  O("of-discourtesy", "B-1", "Discourtesy to co-workers or customers", "conduct", "minor", [VW, WW, S(3), S(7)], null),
  O("of-insubordination", "B-2", "Refusing a lawful order", "conduct", "serious", [S(7), DIS], "willful_disobedience", "Refusing a reasonable, lawful order about the work, made known to the employee."),
  O("of-assault", "B-3", "Fighting or assault at work", "conduct", "grave", [DIS], "serious_misconduct"),
  O("of-harassment", "B-4", "Sexual harassment", "conduct", "grave", [DIS], "serious_misconduct", "As defined in RA 7877 and the Safe Spaces Act (RA 11313)."),
  O("of-timefraud", "C-1", "Falsifying time records", "integrity", "serious", [S(15), DIS], "fraud"),
  O("of-theft", "C-2", "Theft or fraud", "integrity", "grave", [DIS], "fraud"),
  O("of-dataleak", "C-3", "Sharing customer or personal data without authority", "integrity", "serious", [S(15), DIS], "breach_of_trust", "Includes screenshots of customer accounts and sending data to personal email (RA 10173)."),
  O("of-safety", "D-1", "Breaking a safety rule", "safety", "less_serious", [WW, S(3), S(7), DIS], "gross_neglect"),
];

export const MIN_EXPLANATION_DAYS = 5; // King of Kings Transport v. Mamac, G.R. 166208 (2007)
export const MAX_SUSPENSION_DAYS = 30;
export const PREVENTIVE_UNPAID_DAYS = 30; // Omnibus Rules, Book V, Rule XIV, Secs. 8 and 9
export const MAX_PREVENTIVE_DAYS = 90;

// ---- Severity and the ladder ------------------------------------------------------------

const RANK: Record<PenaltyAction, number> = { verbal_warning: 1, written_warning: 2, suspension: 3, dismissal: 4 };
/** Compare two penalties: verbal warning < written warning < shorter suspension < longer suspension < dismissal. */
export const severity = (p: PenaltyStep) => RANK[p.action] * 1000 + (p.action === "suspension" ? (p.days ?? 0) : 0);

const addMonths = (iso: string, m: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
};

/** Earlier liable findings for the same offense within the reset period, oldest first. */
export function priorOffenses(db: Database, c: Pick<DisciplinaryCase, "id" | "employee_id" | "offense_type_id" | "incident_date">): DisciplinaryCase[] {
  const type = db.offense_types.find((t) => t.id === c.offense_type_id);
  const from = addMonths(c.incident_date, -(type?.reset_months ?? 12));
  return db.disciplinary_cases
    .filter((x) => x.id !== c.id && x.employee_id === c.employee_id && x.offense_type_id === c.offense_type_id && x.finding === "liable"
      && x.incident_date < c.incident_date && x.incident_date >= from)
    .sort((a, b) => a.incident_date.localeCompare(b.incident_date));
}

export const ladderStep = (type: OffenseType, n: number): PenaltyStep => type.ladder[Math.min(n, type.ladder.length) - 1];

/** Which offense this is (1st, 2nd...) and the heaviest penalty the ladder allows for it. */
export function ladderFor(db: Database, c: Pick<DisciplinaryCase, "id" | "employee_id" | "offense_type_id" | "incident_date">) {
  const type = db.offense_types.find((t) => t.id === c.offense_type_id)!;
  const prior = priorOffenses(db, c);
  const n = prior.length + 1;
  return { type, prior, n, max: ladderStep(type, n) };
}

// ---- State -----------------------------------------------------------------------------

export type CaseState = "reported" | "waiting" | "no_explanation" | "explained" | "hearing" | "decided" | "dropped";
export const CASE_STATE_LABEL: Record<CaseState, string> = {
  reported: "Reported", waiting: "Waiting for explanation", no_explanation: "No explanation", explained: "Explained", hearing: "Hearing", decided: "Decided", dropped: "Dropped",
};
export const OPEN_STATES: CaseState[] = ["reported", "waiting", "no_explanation", "explained", "hearing"];

export function caseState(c: DisciplinaryCase, today: string): CaseState {
  if (c.dropped_at) return "dropped";
  if (c.decided_at) return "decided";
  if (!c.nte_issued_at) return "reported";
  if ((c.hearing_requested || c.hearing_at) && !c.hearing_held) return "hearing";
  if (c.explained_at) return "explained";
  if (c.explanation_due && c.explanation_due < today) return "no_explanation";
  return "waiting";
}

export const isOpen = (c: DisciplinaryCase, today: string) => OPEN_STATES.includes(caseState(c, today));

/** What HR does next, or null when nothing is waiting on HR. */
export function nextAction(c: DisciplinaryCase, today: string, nowIso: string): string | null {
  switch (caseState(c, today)) {
    case "reported": return "Issue the notice to explain";
    case "no_explanation": return "No explanation came in. Decide, or extend the due date";
    case "explained": return "Decide";
    case "hearing":
      if (!c.hearing_at) return "Schedule the hearing they asked for";
      return c.hearing_at <= nowIso ? "Record the hearing" : null;
    default: return null;
  }
}

// ---- Who sees and does what ----------------------------------------------------------------

type Viewer = Pick<Employee, "id" | "role">;
export const isHr = (v: Pick<Employee, "role">) => v.role === "admin" || v.role === "hr";

/** Anyone up the person's reporting line. */
export function isAbove(db: Database, managerId: string, employeeId: string) {
  const seen = new Set<string>();
  let cur = db.employees.find((e) => e.id === employeeId)?.manager_id ?? null;
  while (cur && !seen.has(cur)) {
    if (cur === managerId) return true;
    seen.add(cur);
    cur = db.employees.find((e) => e.id === cur)?.manager_id ?? null;
  }
  return false;
}

export const canReport = (db: Database, v: Viewer, employeeId: string) => v.id !== employeeId && (isHr(v) || isAbove(db, v.id, employeeId));

/** "full" for admin and HR (never on their own case), "subject" for the person once the notice is out, "reporter" for the manager who reported it. */
export function caseAccess(v: Viewer, c: DisciplinaryCase): "full" | "subject" | "reporter" | null {
  if (c.employee_id === v.id) return c.nte_issued_at ? "subject" : null;
  if (isHr(v)) return "full";
  if (c.reported_by === v.id) return "reporter";
  return null;
}

/** The case as this viewer may see it. */
export function caseFor(v: Viewer, c: DisciplinaryCase, today: string) {
  const access = caseAccess(v, c);
  if (!access) return null;
  const state = caseState(c, today);
  if (access === "reporter") return { id: c.id, employee_id: c.employee_id, offense_type_id: c.offense_type_id, incident_date: c.incident_date, reported_at: c.reported_at, state };
  if (access === "subject") {
    const { reported_by: _r, witnesses: _w, description: _d, ...rest } = c;
    return { ...rest, state };
  }
  return { ...c, state };
}

// ---- Report ---------------------------------------------------------------------------------

export interface ReportInput { employee_id: string; offense_type_id: string; incident_date: string; description: string; witnesses?: string | null }

export function validateReport(db: Database, reporter: Viewer, input: ReportInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  const emp = db.employees.find((x) => x.id === input.employee_id);
  const type = db.offense_types.find((t) => t.id === input.offense_type_id);
  if (!emp) e.employee_id = "Choose who it's about.";
  else if (emp.status === "offboarded") e.employee_id = `${displayName(emp)} has left.`;
  else if (!canReport(db, reporter, emp.id)) e.employee_id = reporter.id === emp.id ? "You can't report yourself." : "You can report only people on your team.";
  if (!type || !type.active) e.offense_type_id = "Choose the rule that was broken.";
  if (!input.incident_date) e.incident_date = "When did it happen?";
  else if (input.incident_date > today) e.incident_date = "It can't be in the future.";
  else if (emp && input.incident_date < emp.start_date) e.incident_date = `That's before ${displayName(emp)} started.`;
  if ((input.description ?? "").trim().length < 10) e.description = "Say what happened: what, when, where.";
  return e;
}

export function buildCase(input: ReportInput, reporterId: string, id: string, orgId: string, nowIso: string): DisciplinaryCase {
  return {
    id, organization_id: orgId, employee_id: input.employee_id, offense_type_id: input.offense_type_id, incident_date: input.incident_date,
    description: input.description.trim(), witnesses: input.witnesses?.trim() || null, reported_by: reporterId, reported_at: nowIso,
    nte_issued_by: null, nte_issued_at: null, nte_text: null, nte_possible_penalty: null, explanation_due: null,
    explanation: null, explained_at: null, explanation_recorded_by: null, hearing_requested: false,
    hearing_at: null, hearing_place: null, hearing_held: false, hearing_notes: null,
    preventive_start: null, preventive_end: null, preventive_reason: null,
    finding: null, penalty: null, suspension_start: null, suspension_end: null, decision_reasons: null, decided_by: null, decided_at: null, effective_date: null,
    dropped_reason: null, dropped_at: null,
  };
}

// ---- Notice to explain -------------------------------------------------------------------------

export interface NteInput { nte_text: string; explanation_due: string }

const notOwn = (c: DisciplinaryCase, actorId: string, e: Record<string, string>) => {
  if (c.employee_id === actorId) e.body = "Someone else in admin or HR handles a case about you.";
};

export function validateNte(c: DisciplinaryCase, actorId: string, input: NteInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  notOwn(c, actorId, e);
  if (!e.body && caseState(c, today) !== "reported") e.body = "The notice to explain was already issued.";
  if ((input.nte_text ?? "").trim().length < 20) e.nte_text = "State the specific acts, when they happened, and the rule they break.";
  if (!input.explanation_due) e.explanation_due = "Set when the explanation is due.";
  else if (input.explanation_due < addDays(today, MIN_EXPLANATION_DAYS)) e.explanation_due = `Give at least ${MIN_EXPLANATION_DAYS} calendar days, until ${formatDate(addDays(today, MIN_EXPLANATION_DAYS))} or later.`;
  return e;
}

export function issuedNte(db: Database, c: DisciplinaryCase, actorId: string, input: NteInput, nowIso: string): DisciplinaryCase {
  return { ...c, nte_issued_by: actorId, nte_issued_at: nowIso, nte_text: input.nte_text.trim(), explanation_due: input.explanation_due, nte_possible_penalty: ladderFor(db, c).max };
}

/** What the notice says about the possible penalty, as the law asks. */
export function nteWarning(c: DisciplinaryCase, type: OffenseType | undefined) {
  const p = c.nte_possible_penalty;
  if (!p) return "";
  return p.action === "dismissal"
    ? `This can lead to dismissal${type?.just_cause ? ` for ${JUST_CAUSE_LABEL[type.just_cause].toLowerCase()} (Labor Code Art. 297)` : ""}.`
    : `This can lead to a penalty of up to a ${penaltyLabel(p).toLowerCase()}.`;
}

export function validateExtend(c: DisciplinaryCase, actorId: string, due: string, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  notOwn(c, actorId, e);
  const s = caseState(c, today);
  if (!e.body && s !== "waiting" && s !== "no_explanation") e.body = "Only a notice still waiting for an explanation can be extended.";
  if (!due || (c.explanation_due && due <= c.explanation_due)) e.explanation_due = "Pick a later date than the current one.";
  else if (due < today) e.explanation_due = "Pick today or later.";
  return e;
}

// ---- Explanation ---------------------------------------------------------------------------------

export interface ExplanationInput { explanation: string; hearing_requested: boolean }

export function validateExplanation(c: DisciplinaryCase, actor: Viewer, input: ExplanationInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  const self = actor.id === c.employee_id;
  if (!self && !isHr(actor)) e.body = "Only the employee, or HR for a paper explanation, can do this.";
  else if (!c.nte_issued_at) e.body = "No notice to explain has been issued yet.";
  else if (!isOpen(c, today)) e.body = "This case is closed.";
  else if (c.explained_at) e.body = "The explanation is already in.";
  if ((input.explanation ?? "").trim().length < 10) e.explanation = "Write the explanation.";
  return e;
}

export function explainedCase(c: DisciplinaryCase, actorId: string, input: ExplanationInput, nowIso: string): DisciplinaryCase {
  return { ...c, explanation: input.explanation.trim(), explained_at: nowIso, explanation_recorded_by: actorId === c.employee_id ? null : actorId, hearing_requested: input.hearing_requested };
}

// ---- Hearing -------------------------------------------------------------------------------------

export interface HearingInput { hearing_at: string; hearing_place?: string | null; held?: boolean; notes?: string | null }

export function validateHearing(c: DisciplinaryCase, actorId: string, input: HearingInput, today: string, nowIso: string): Record<string, string> {
  const e: Record<string, string> = {};
  notOwn(c, actorId, e);
  if (!e.body && !c.nte_issued_at) e.body = "Issue the notice to explain first.";
  else if (!e.body && !isOpen(c, today)) e.body = "This case is closed.";
  else if (!e.body && c.hearing_held) e.body = "The hearing was already held.";
  if (!input.hearing_at) e.hearing_at = "When is it?";
  else if (input.held && input.hearing_at > nowIso) e.hearing_at = "A hearing can't be recorded as held before it happens.";
  else if (!input.held && input.hearing_at < nowIso) e.hearing_at = "Pick a time from now on, or record it as held.";
  if (input.held && (input.notes ?? "").trim().length < 10) e.notes = "Write who attended and what was said.";
  if (!input.held && !(input.hearing_place ?? "").trim()) e.hearing_place = "Where, or the video call link.";
  return e;
}

export function heardCase(c: DisciplinaryCase, input: HearingInput): DisciplinaryCase {
  return {
    ...c, hearing_at: input.hearing_at, hearing_place: input.hearing_place?.trim() || c.hearing_place,
    hearing_held: !!input.held, hearing_notes: input.held ? input.notes!.trim() : c.hearing_notes,
  };
}

// ---- Preventive suspension -----------------------------------------------------------------------

export interface PreventiveInput { start: string; days: number; reason: string }

export function validatePreventive(c: DisciplinaryCase, actorId: string, input: PreventiveInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  notOwn(c, actorId, e);
  if (!e.body && !c.nte_issued_at) e.body = "Issue the notice to explain first, or together with this.";
  else if (!e.body && !isOpen(c, today)) e.body = "This case is closed.";
  else if (!e.body && c.preventive_start) e.body = "This case already has a preventive suspension.";
  if (!input.start) e.start = "When does it start?";
  else if (input.start < addDays(today, -7)) e.start = "It can't start more than a week ago.";
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > MAX_PREVENTIVE_DAYS) e.days = `From 1 to ${MAX_PREVENTIVE_DAYS} days. Days past the ${PREVENTIVE_UNPAID_DAYS}th are paid.`;
  if ((input.reason ?? "").trim().length < 10) e.reason = "Say why their presence is a serious and imminent threat to people or property.";
  return e;
}

export const preventiveCase = (c: DisciplinaryCase, input: PreventiveInput): DisciplinaryCase => ({
  ...c, preventive_start: input.start, preventive_end: addDays(input.start, input.days - 1), preventive_reason: input.reason.trim(),
});

// ---- Decision -------------------------------------------------------------------------------------

export interface DecisionInput { finding: CaseFinding; penalty?: PenaltyStep | null; suspension_start?: string | null; reasons: string; effective_date?: string | null }

/** The next `n` scheduled workdays from `start`, inclusive. */
export function workdaysFrom(db: Database, e: Pick<Employee, "id" | "shift_code_id" | "rest_days">, start: string, n: number): string[] {
  const out: string[] = [];
  for (let d = start, i = 0; out.length < n && i < n * 3 + 14; d = addDays(d, 1), i++) if (scheduleFor(db, e, d).working) out.push(d);
  return out;
}

export function validateDecision(db: Database, c: DisciplinaryCase, actorId: string, input: DecisionInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  notOwn(c, actorId, e);
  const s = caseState(c, today);
  if (!e.body) {
    if (s === "reported") e.body = "Issue the notice to explain first. A penalty without one breaks due process.";
    else if (s === "waiting") e.body = `Wait for the explanation, due ${formatDate(c.explanation_due!)}.`;
    else if (s === "hearing") e.body = c.hearing_at ? "Record the hearing first." : "They asked for a hearing. Hold it first.";
    else if (s === "decided" || s === "dropped") e.body = "This case is closed.";
  }
  if ((input.reasons ?? "").trim().length < 20) e.reasons = "Give the reasons: the facts found, the explanation considered, and why this outcome.";
  if (input.finding === "liable") {
    const { type, max } = ladderFor(db, c);
    const p = input.penalty;
    if (!p) e.penalty = "Choose the penalty.";
    else if (p.action === "suspension" && (!Number.isInteger(p.days) || p.days! < 1 || p.days! > MAX_SUSPENSION_DAYS)) e.penalty = `A suspension is 1 to ${MAX_SUSPENSION_DAYS} workdays.`;
    else if (p.action === "dismissal" && !type.just_cause) e.penalty = "This offense isn't tied to a just cause under Art. 297, so it can't lead to dismissal.";
    else if (severity(p) > severity(max)) e.penalty = `The code of conduct allows up to a ${penaltyLabel(max).toLowerCase()} for this.`;
    if (p?.action === "suspension") {
      if (!input.suspension_start) e.suspension_start = "When does the suspension start?";
      else if (input.suspension_start < today) e.suspension_start = "Pick today or later.";
    }
    if (p?.action === "dismissal" && input.effective_date && input.effective_date < today) e.effective_date = "Pick today or later.";
  }
  return e;
}

/** The decided case and, for a dismissal, the change to the employee. */
export function decidedCase(db: Database, c: DisciplinaryCase, actorId: string, input: DecisionInput, nowIso: string) {
  const today = nowIso.slice(0, 10);
  const emp = db.employees.find((x) => x.id === c.employee_id)!;
  const liable = input.finding === "liable";
  const p = liable ? input.penalty ?? null : null;
  const days = p?.action === "suspension" ? workdaysFrom(db, emp, input.suspension_start!, p.days!) : [];
  const effective = p?.action === "suspension" ? input.suspension_start! : input.effective_date || today;
  const next: DisciplinaryCase = {
    ...c, finding: input.finding, penalty: p, decision_reasons: input.reasons.trim(), decided_by: actorId, decided_at: nowIso, effective_date: effective,
    suspension_start: days[0] ?? null, suspension_end: days[days.length - 1] ?? null,
    // A preventive suspension ends with the decision.
    preventive_end: c.preventive_end && c.preventive_end > today ? (c.preventive_start! > today ? null : addDays(today, -1)) : c.preventive_end,
    preventive_start: c.preventive_start && c.preventive_start > today ? null : c.preventive_start,
  };
  const employeePatch: Partial<Employee> | null = p?.action === "dismissal"
    ? { end_date: effective, separation_reason: "just_cause", separation_notice_date: today, ...(effective < today ? { status: "offboarded" as const } : {}) }
    : null;
  return { case: next, employeePatch };
}

export function validateDrop(c: DisciplinaryCase, actorId: string, reason: string, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  notOwn(c, actorId, e);
  if (!e.body && !isOpen(c, today)) e.body = "This case is already closed.";
  if ((reason ?? "").trim().length < 10) e.reason = "Say why the case is closed without a decision.";
  return e;
}

export const droppedCase = (c: DisciplinaryCase, reason: string, nowIso: string): DisciplinaryCase => {
  const today = nowIso.slice(0, 10);
  return {
    ...c, dropped_reason: reason.trim(), dropped_at: nowIso,
    preventive_end: c.preventive_end && c.preventive_end > today ? (c.preventive_start! > today ? null : addDays(today, -1)) : c.preventive_end,
    preventive_start: c.preventive_start && c.preventive_start > today ? null : c.preventive_start,
  };
};

// ---- Payroll -----------------------------------------------------------------------------------------

export interface DaySuspension { kind: "penalty" | "preventive"; paid: boolean; caseId: string }

/** A suspension on this date: penalty days are unpaid; preventive days are unpaid up to the 30th, paid after. */
export function suspensionOn(db: Database, employeeId: string, date: string): DaySuspension | undefined {
  for (const c of db.disciplinary_cases ?? []) {
    if (c.employee_id !== employeeId) continue;
    if (c.penalty?.action === "suspension" && c.suspension_start && c.suspension_end && date >= c.suspension_start && date <= c.suspension_end) {
      return { kind: "penalty", paid: false, caseId: c.id };
    }
    if (c.preventive_start && c.preventive_end && date >= c.preventive_start && date <= c.preventive_end) {
      return { kind: "preventive", paid: date >= addDays(c.preventive_start, PREVENTIVE_UNPAID_DAYS), caseId: c.id };
    }
  }
  return undefined;
}

/** Is a dismissal for just cause backed by a decided case? Used by final pay. */
export const dismissalOnFile = (db: Database, employeeId: string) =>
  (db.disciplinary_cases ?? []).find((c) => c.employee_id === employeeId && c.finding === "liable" && c.penalty?.action === "dismissal" && c.nte_issued_at && c.decided_at);

// ---- Alerts and notifications ---------------------------------------------------------------------------

export interface CaseAlert { case: DisciplinaryCase; employee: Employee; state: CaseState; action: string }

/** What's waiting on admin and HR, oldest first. Also preventive suspensions in their last 5 unpaid days. */
export function caseAlerts(db: Database, today: string, nowIso: string): CaseAlert[] {
  const out: CaseAlert[] = [];
  for (const c of db.disciplinary_cases ?? []) {
    const employee = db.employees.find((e) => e.id === c.employee_id);
    if (!employee) continue;
    const state = caseState(c, today);
    let action = nextAction(c, today, nowIso);
    if (!action && isOpen(c, today) && c.preventive_start && c.preventive_end && today <= c.preventive_end) {
      const day = (Date.parse(today) - Date.parse(c.preventive_start)) / 86400000 + 1;
      if (day >= PREVENTIVE_UNPAID_DAYS - 5) action = day > PREVENTIVE_UNPAID_DAYS ? "Preventive suspension past 30 days: these days are paid. Decide" : `Preventive suspension is on day ${day} of 30`;
    }
    if (action) out.push({ case: c, employee, state, action });
  }
  return out.sort((a, b) => a.case.reported_at.localeCompare(b.case.reported_at));
}

const offenseName = (db: Database, c: DisciplinaryCase) => db.offense_types.find((t) => t.id === c.offense_type_id)?.name ?? "A conduct case";

const N = (orgId: string, id: string, recipient: string, kind: AppNotification["kind"], c: DisciplinaryCase, nowIso: string, title: string, body: string, link: string): AppNotification => ({
  id, organization_id: orgId, recipient_id: recipient, kind, title, body, link, employee_id: c.employee_id, created_at: nowIso, read_at: null,
});

export const nteNotice = (db: Database, c: DisciplinaryCase, nowIso: string, id: string, orgId: string) =>
  N(orgId, id, c.employee_id, "nte_issued", c, nowIso, "Notice to explain", `${offenseName(db, c)}. Your written explanation is due ${formatDate(c.explanation_due!)}.`, `/discipline/${c.id}`);

export function explainedNotice(db: Database, c: DisciplinaryCase, nowIso: string, id: string, orgId: string) {
  const e = db.employees.find((x) => x.id === c.employee_id)!;
  return N(orgId, id, c.nte_issued_by!, "case_explained", c, nowIso, `${displayName(e)} explained`, `${offenseName(db, c)}.${c.hearing_requested ? " They asked for a hearing." : ""}`, `/discipline/${c.id}`);
}

export const hearingNotice = (db: Database, c: DisciplinaryCase, nowIso: string, id: string, orgId: string) =>
  N(orgId, id, c.employee_id, "hearing_scheduled", c, nowIso, "Hearing scheduled", `${formatHearing(c.hearing_at!)}, ${c.hearing_place}. You can bring a representative.`, `/discipline/${c.id}`);

export function decisionNotice(db: Database, c: DisciplinaryCase, nowIso: string, id: string, orgId: string) {
  const body = c.finding === "cleared" ? "You were cleared. No penalty." : c.penalty?.action === "suspension"
    ? `${penaltyLabel(c.penalty)}, ${formatDate(c.suspension_start!)} to ${formatDate(c.suspension_end!)}.`
    : `${penaltyLabel(c.penalty)}, effective ${formatDate(c.effective_date!)}.`;
  return N(orgId, id, c.employee_id, "case_decided", c, nowIso, `Decision: ${offenseName(db, c)}`, body, `/discipline/${c.id}`);
}

// ---- Code of conduct ---------------------------------------------------------------------------------

export function validateOffense(db: Database, t: Omit<OffenseType, "id" | "organization_id"> & { id?: string }): Record<string, string> {
  const e: Record<string, string> = {};
  if (!t.code?.trim()) e.code = "Give it a code, like A-4.";
  else if (db.offense_types.some((x) => x.id !== t.id && x.code.toLowerCase() === t.code.trim().toLowerCase())) e.code = "Another offense has this code.";
  if (!t.name?.trim()) e.name = "Name the offense.";
  if (!t.ladder.length) e.ladder = "Add at least the first offense's penalty.";
  else if (t.ladder.some((p) => p.action === "suspension" && (!Number.isInteger(p.days) || p.days! < 1 || p.days! > MAX_SUSPENSION_DAYS))) e.ladder = `Suspensions are 1 to ${MAX_SUSPENSION_DAYS} days.`;
  else if (t.ladder.some((p) => p.action === "dismissal") && !t.just_cause) e.just_cause = "Dismissal needs a just cause under Art. 297.";
  else if (t.ladder.some((p, i) => i > 0 && severity(p) < severity(t.ladder[i - 1]))) e.ladder = "Each step should be at least as heavy as the one before.";
  if (!Number.isInteger(t.reset_months) || t.reset_months < 1 || t.reset_months > 60) e.reset_months = "From 1 to 60 months.";
  return e;
}
