// Recruitment: openings, candidates, applications, interviews, offers and hiring (docs/recruitment.md).

import type {
  Application, ApplicationStage, Candidate, Compensation, CandidateSource, Database, Employee, Interview, InterviewKind, InterviewRecommendation, JobOpening, OpeningStatus,
} from "./types";
import { addDays, displayName, formatDate } from "./format";
import { wageOn } from "./regions";
import { DEFAULT_SETTINGS } from "./payroll";

// ---- Labels ---------------------------------------------------------------------------------

export const OPENING_STATUS_LABEL: Record<OpeningStatus, string> = { requested: "Requested", open: "Open", on_hold: "On hold", filled: "Filled", closed: "Closed" };
export const STAGE_LABEL: Record<ApplicationStage, string> = {
  applied: "Applied", screening: "Screening", interview: "Interview", offer: "Offer", hired: "Hired", rejected: "Rejected", withdrawn: "Withdrawn",
};
export const PIPELINE: ApplicationStage[] = ["applied", "screening", "interview", "offer", "hired"];
export const SOURCE_LABEL: Record<CandidateSource, string> = { career_site: "Career site", job_board: "Job board", referral: "Referral", walk_in: "Walk-in", agency: "Agency" };
export const INTERVIEW_LABEL: Record<InterviewKind, string> = { phone: "Phone screen", skills: "Skills test", panel: "Panel interview", final: "Final interview" };
export const RECOMMENDATION_LABEL: Record<InterviewRecommendation, string> = { strong_yes: "Strong yes", yes: "Yes", no: "No", strong_no: "Strong no" };

export const RETENTION_MONTHS = 12;
export const candidateName = (c: Pick<Candidate, "first_name" | "last_name">) => `${c.first_name} ${c.last_name}`;
const peso = (n: number) => `₱${Math.round(n).toLocaleString("en-PH")}`;

// ---- Who sees what ---------------------------------------------------------------------------

type Viewer = Pick<Employee, "id" | "role">;
const isHr = (v: Pick<Employee, "role">) => v.role === "admin" || v.role === "hr";

export const isHiringManager = (o: JobOpening, v: Viewer) => o.hiring_manager_id === v.id;
export const canManageOpening = (o: JobOpening, v: Viewer) => isHr(v) || isHiringManager(o, v);

/** "hr", "manager" (hiring manager), "interviewer", "referrer", or null. */
export function applicationAccess(db: Database, v: Viewer, a: Application): "hr" | "manager" | "interviewer" | "referrer" | null {
  const o = db.job_openings.find((x) => x.id === a.opening_id);
  if (isHr(v)) return "hr";
  if (o && isHiringManager(o, v)) return "manager";
  if (db.interviews.some((i) => i.application_id === a.id && i.interviewer_id === v.id)) return "interviewer";
  if (db.candidates.find((c) => c.id === a.candidate_id)?.referred_by === v.id) return "referrer";
  return null;
}

// ---- Openings ---------------------------------------------------------------------------------

/** RA 10911: no age ranges or limits in a posting. */
const AGE_PATTERNS = [
  /\b\d{2}\s*(?:-|to|–)\s*\d{2}\s*(?:years?|yrs?)(?:\s*old)?\b/i,
  /\b(?:age|aged)\s*(?:limit|requirement|range|bracket)?\s*:?\s*\d{2}\b/i,
  /\b(?:not|no)\s+(?:older|over|more)\s+than\s+\d{2}\b/i,
  /\b(?:below|under|at most|maximum of)\s+\d{2}\s*(?:years?|yrs?)\b/i,
  /\b\d{2}\s*(?:years?|yrs?)\s*old\s*(?:and\s*)?(?:below|under|or younger)\b/i,
];
export const ageRequirement = (text: string) => AGE_PATTERNS.map((p) => text.match(p)?.[0]).find(Boolean) ?? null;

/**
 * Monthly floor for a branch on `date` (the start date, when known): the regional daily minimum for the branch's
 * wage category × the daily-rate divisor ÷ 12. Null outside the Philippines.
 */
export function monthlyMinimum(db: Database, locationId: string, date: string = new Date().toISOString().slice(0, 10)): number | null {
  const loc = db.locations.find((l) => l.id === locationId);
  const w = wageOn(loc?.ph_region, date, loc?.wage_category);
  if (!w) return null;
  const s = db.payroll_settings ?? DEFAULT_SETTINGS;
  return Math.ceil((w.daily * s.workdays_per_year) / 12);
}

export interface OpeningInput {
  title: string; department_id: string; location_id: string; client_id?: string | null; hiring_manager_id: string; headcount: number;
  employment_type: Employee["employment_type"]; salary_min: number; salary_max: number; description: string; target_start?: string | null;
}

export function validateOpening(db: Database, input: OpeningInput): Record<string, string> {
  const e: Record<string, string> = {};
  if (!input.title?.trim()) e.title = "Name the role.";
  if (!db.departments.some((d) => d.id === input.department_id)) e.department_id = "Choose a department.";
  if (!db.locations.some((l) => l.id === input.location_id)) e.location_id = "Choose a branch.";
  if (input.client_id && !db.clients.some((c) => c.id === input.client_id && !c.archived_at)) e.client_id = "Unknown or archived client.";
  const hm = db.employees.find((x) => x.id === input.hiring_manager_id);
  if (!hm || hm.status === "offboarded") e.hiring_manager_id = "Choose the hiring manager.";
  if (!Number.isInteger(input.headcount) || input.headcount < 1 || input.headcount > 200) e.headcount = "From 1 to 200.";
  if (!(input.salary_min > 0) || !(input.salary_max >= input.salary_min)) e.salary_max = "The top of the range is at least the bottom.";
  const floor = monthlyMinimum(db, input.location_id, input.target_start || undefined);
  if (floor && input.salary_min > 0 && input.salary_min < floor) e.salary_min = `Below the minimum wage for this branch, ${peso(floor)} a month.`;
  if ((input.description ?? "").trim().length < 20) e.description = "Describe the role: what they'll do and what it takes.";
  const age = ageRequirement(`${input.title} ${input.description}`);
  if (age) e.description = `"${age}" is an age requirement. RA 10911 bars them in job postings; describe the skills instead.`;
  return e;
}

export function buildOpening(input: OpeningInput, by: Viewer, id: string, orgId: string, nowIso: string): JobOpening {
  const open = isHr(by);
  return {
    id, organization_id: orgId, title: input.title.trim(), department_id: input.department_id, location_id: input.location_id, client_id: input.client_id ?? null,
    hiring_manager_id: input.hiring_manager_id, headcount: input.headcount, employment_type: input.employment_type, salary_min: input.salary_min, salary_max: input.salary_max,
    description: input.description.trim(), target_start: input.target_start ?? null, status: open ? "open" : "requested", requested_by: by.id, created_at: nowIso,
    opened_at: open ? nowIso : null, closed_at: null,
  };
}

/** A manager requests for their own team only; admin and HR for anyone. */
export function validateRequester(db: Database, v: Viewer, input: OpeningInput): Record<string, string> {
  if (isHr(v)) return {};
  if (input.hiring_manager_id !== v.id) return { hiring_manager_id: "Request openings for your own team: you're the hiring manager." };
  if (!db.employees.some((e) => e.manager_id === v.id && e.status !== "offboarded")) return { body: "Only managers, admin and HR can request openings." };
  return {};
}

/** Approve a request (requested to open), pause, reopen or close. Admin and HR only. */
export function validateOpeningStatus(db: Database, v: Viewer, o: JobOpening, status: "open" | "on_hold" | "closed"): Record<string, string> {
  if (!isHr(v)) return { body: "Admin or HR opens, pauses and closes openings." };
  if (o.status === "filled" || o.status === "closed") return { body: `This opening is ${OPENING_STATUS_LABEL[o.status].toLowerCase()}.` };
  if (o.status === status) return { body: `Already ${OPENING_STATUS_LABEL[status].toLowerCase()}.` };
  if (status === "on_hold" && o.status === "requested") return { body: "Approve it or close it." };
  if (status === "open" && hiresFor(db, o.id) >= o.headcount) return { body: "Hires already reach the headcount. Raise it first." };
  return {};
}

export const hiresFor = (db: Database, openingId: string) => db.applications.filter((a) => a.opening_id === openingId && a.stage === "hired").length;

/** Counts by stage for an opening, and the active pipeline. */
export function pipelineCounts(db: Database, openingId: string) {
  const m = Object.fromEntries(Object.keys(STAGE_LABEL).map((s) => [s, 0])) as Record<ApplicationStage, number>;
  for (const a of db.applications) if (a.opening_id === openingId) m[a.stage]++;
  return { ...m, active: m.applied + m.screening + m.interview + m.offer };
}

// ---- Candidates and applications ------------------------------------------------------------------

export interface CandidateInput { first_name: string; last_name: string; email: string; phone?: string | null; source: CandidateSource; resume_name?: string | null; notes?: string | null; consent_future?: boolean; referred_by?: string | null }

export function validateApplication(db: Database, v: Viewer, openingId: string, input: CandidateInput): Record<string, string> {
  const e: Record<string, string> = {};
  const o = db.job_openings.find((x) => x.id === openingId);
  if (!o) e.opening_id = "Choose the opening.";
  else if (o.status !== "open") e.opening_id = `This opening is ${OPENING_STATUS_LABEL[o.status].toLowerCase()}.`;
  else if (input.source !== "referral" && !canManageOpening(o, v)) e.body = "Only admin, HR and the hiring manager add applicants.";
  if (!input.first_name?.trim()) e.first_name = "First name.";
  if (!input.last_name?.trim()) e.last_name = "Last name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email ?? "")) e.email = "A valid email.";
  else {
    const c = findCandidate(db, input.email);
    // A referral never says whether someone already applied (security audit M4): it's added to their application instead.
    if (input.source !== "referral" && c && o && db.applications.some((a) => a.candidate_id === c.id && a.opening_id === o.id && !a.closed_at)) e.email = `${candidateName(c)} already applied for this opening.`;
    if (db.employees.some((x) => x.work_email.toLowerCase() === input.email.toLowerCase() && x.status !== "offboarded")) e.email = "That's a current employee's work email.";
  }
  return e;
}

export const findCandidate = (db: Database, email: string) => db.candidates.find((c) => c.email && c.email.toLowerCase() === email.trim().toLowerCase());

/** The candidate (new, or the existing one with this email, updated) and the new application. */
export function buildApplication(db: Database, openingId: string, input: CandidateInput, byId: string | null, ids: { candidate: string; application: string }, orgId: string, nowIso: string) {
  const old = findCandidate(db, input.email);
  // A referral doesn't change what an existing candidate gave HR themselves (security audit M4).
  const candidate: Candidate = old && input.source === "referral" ? old : old
    ? { ...old, phone: input.phone ?? old.phone, resume_name: input.resume_name ?? old.resume_name, consent_future: input.consent_future ?? old.consent_future }
    : {
      id: ids.candidate, organization_id: orgId, first_name: input.first_name.trim(), last_name: input.last_name.trim(), email: input.email.trim().toLowerCase(), phone: input.phone ?? null,
      source: input.source, referred_by: input.referred_by ?? null, resume_name: input.resume_name ?? null, notes: input.notes ?? null, consent_future: !!input.consent_future, created_at: nowIso, anonymized_at: null,
    };
  const application: Application = {
    id: ids.application, organization_id: orgId, candidate_id: candidate.id, opening_id: openingId, stage: "applied",
    history: [{ stage: "applied", at: nowIso, by: byId, note: input.source === "referral" && input.referred_by ? "Referred" : null }],
    rejection_reason: null, offer_salary: null, offer_start: null, offer_expires: null, offer_status: null, offer_sent_at: null, offer_responded_at: null,
    employee_id: null, created_at: nowIso, closed_at: null,
  };
  return { candidate, application, isNew: !old };
}

/** Someone's open application for this opening, if they have one. */
export function openApplication(db: Database, openingId: string, email: string) {
  const c = findCandidate(db, email);
  return c ? db.applications.find((a) => a.candidate_id === c.id && a.opening_id === openingId && !a.closed_at) : undefined;
}

/** A referral for someone who already applied: noted on their application for HR, and nothing else changes. */
export const withReferral = (a: Application, referrerId: string, nowIso: string): Application =>
  ({ ...a, history: [...a.history, { stage: a.stage, at: nowIso, by: referrerId, note: "Referred" }] });

/** The one answer a referral gets, whoever the person is (security audit M4). */
export const REFERRAL_RECEIVED = "Thanks for the referral. HR will follow up.";

// ---- Moving stages --------------------------------------------------------------------------------

export interface StageInput { stage: ApplicationStage; note?: string | null }

export function validateStage(db: Database, v: Viewer, a: Application, input: StageInput): Record<string, string> {
  const e: Record<string, string> = {};
  const access = applicationAccess(db, v, a);
  if (access !== "hr" && access !== "manager") e.body = "Only admin, HR and the hiring manager move applicants.";
  else if (a.closed_at) e.body = `This application is ${STAGE_LABEL[a.stage].toLowerCase()}.`;
  else if (input.stage === "offer") e.stage = "Make an offer to move them to Offer.";
  else if (input.stage === "hired") e.stage = "Hire them once they accept the offer.";
  else if (input.stage === a.stage) e.stage = `Already at ${STAGE_LABEL[a.stage]}.`;
  else if (a.stage === "offer" && a.offer_status === "accepted" && input.stage !== "withdrawn") e.stage = "They accepted the offer. Hire them, or mark them withdrawn.";
  if ((input.stage === "rejected" || input.stage === "withdrawn") && (input.note ?? "").trim().length < 3) e.note = input.stage === "rejected" ? "Give the reason. The candidate isn't shown it." : "Say why they withdrew.";
  return e;
}

export function movedApplication(a: Application, input: StageInput, byId: string, nowIso: string): Application {
  const closed = input.stage === "rejected" || input.stage === "withdrawn";
  return {
    ...a, stage: input.stage, history: [...a.history, { stage: input.stage, at: nowIso, by: byId, note: input.note?.trim() || null }],
    rejection_reason: closed ? input.note!.trim() : a.rejection_reason, closed_at: closed ? nowIso : null,
    offer_status: closed && a.offer_status === "sent" ? "withdrawn" : a.offer_status,
  };
}

// ---- Interviews -----------------------------------------------------------------------------------

export interface InterviewInput { kind: InterviewKind; at: string; place?: string | null; interviewer_id: string }

export function validateInterview(db: Database, v: Viewer, a: Application, input: InterviewInput, nowIso: string): Record<string, string> {
  const e: Record<string, string> = {};
  const access = applicationAccess(db, v, a);
  if (access !== "hr" && access !== "manager") e.body = "Only admin, HR and the hiring manager schedule interviews.";
  else if (a.closed_at || a.stage === "offer") e.body = "Interviews are for applicants still in the running, before an offer.";
  const who = db.employees.find((x) => x.id === input.interviewer_id);
  if (!who || who.status === "offboarded") e.interviewer_id = "Choose the interviewer.";
  if (!input.at) e.at = "When?";
  else if (input.at < nowIso) e.at = "Pick a time from now on.";
  return e;
}

export const buildInterview = (a: Application, input: InterviewInput, id: string, orgId: string): Interview => ({
  id, organization_id: orgId, application_id: a.id, kind: input.kind, at: input.at, place: input.place?.trim() || null, interviewer_id: input.interviewer_id,
  rating: null, recommendation: null, notes: null, submitted_at: null,
});

export interface FeedbackInput { rating: number; recommendation: InterviewRecommendation; notes: string }

export function validateFeedback(i: Interview, actorId: string, input: FeedbackInput, nowIso: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (i.interviewer_id !== actorId) e.body = "Only the interviewer gives feedback.";
  else if (i.submitted_at) e.body = "Feedback is already in.";
  else if (i.at > nowIso) e.body = "The interview hasn't happened yet.";
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) e.rating = "From 1 to 5.";
  if (!input.recommendation) e.recommendation = "Yes or no?";
  if ((input.notes ?? "").trim().length < 10) e.notes = "What did you see? Evidence, not impressions.";
  return e;
}

// ---- Offers and hiring ------------------------------------------------------------------------------

export interface OfferInput { salary: number; start_date: string; expires: string }

export function validateOffer(db: Database, v: Viewer, a: Application, input: OfferInput, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  const o = db.job_openings.find((x) => x.id === a.opening_id)!;
  if (!isHr(v)) e.body = "Admin or HR makes offers.";
  else if (a.closed_at) e.body = `This application is ${STAGE_LABEL[a.stage].toLowerCase()}.`;
  else if (a.offer_status === "sent" || a.offer_status === "accepted") e.body = "There's already an offer out.";
  else if (o.status !== "open") e.body = `The opening is ${OPENING_STATUS_LABEL[o.status].toLowerCase()}.`;
  else if (!db.interviews.some((i) => i.application_id === a.id && i.submitted_at)) e.body = "Interview them first: at least one interview needs feedback.";
  const floor = monthlyMinimum(db, o.location_id, input.start_date || today);
  if (!(input.salary > 0)) e.salary = "Monthly salary.";
  else if (floor && input.salary < floor) e.salary = `Below the minimum wage for this branch, ${peso(floor)} a month.`;
  else if (input.salary < o.salary_min || input.salary > o.salary_max) e.salary = `Outside the approved range, ${peso(o.salary_min)} to ${peso(o.salary_max)}. Change the opening first.`;
  if (!input.start_date || input.start_date <= today) e.start_date = "A start date after today.";
  if (!input.expires || input.expires < today) e.expires = "Today or later.";
  else if (input.start_date && input.expires >= input.start_date) e.expires = "Before the start date.";
  return e;
}

export const offeredApplication = (a: Application, input: OfferInput, byId: string, nowIso: string): Application => ({
  ...a, stage: "offer", history: [...a.history, { stage: "offer", at: nowIso, by: byId, note: `${peso(input.salary)} a month, start ${formatDate(input.start_date)}` }],
  offer_salary: input.salary, offer_start: input.start_date, offer_expires: input.expires, offer_status: "sent", offer_sent_at: nowIso, offer_responded_at: null,
});

export const offerExpired = (a: Application, today: string) => a.offer_status === "sent" && !!a.offer_expires && a.offer_expires < today;

export function validateOfferResponse(v: Viewer, a: Application, accepted: boolean, today: string): Record<string, string> {
  if (!isHr(v)) return { body: "Admin or HR records the answer." };
  if (a.offer_status !== "sent") return { body: "No offer is waiting for an answer." };
  if (accepted && offerExpired(a, today)) return { body: `The offer expired ${formatDate(a.offer_expires!)}. Make a new one.` };
  return {};
}

export function respondedApplication(a: Application, accepted: boolean, byId: string, nowIso: string): Application {
  return accepted
    ? { ...a, offer_status: "accepted", offer_responded_at: nowIso, history: [...a.history, { stage: "offer", at: nowIso, by: byId, note: "Accepted" }] }
    : { ...a, offer_status: "declined", offer_responded_at: nowIso, stage: "withdrawn", closed_at: nowIso, rejection_reason: "Declined the offer", history: [...a.history, { stage: "withdrawn", at: nowIso, by: byId, note: "Declined the offer" }] };
}

export function validateHire(db: Database, v: Viewer, a: Application): Record<string, string> {
  if (!isHr(v)) return { body: "Admin or HR hires." };
  if (a.offer_status !== "accepted" || a.stage !== "offer") return { body: "Hire once the offer is accepted." };
  const o = db.job_openings.find((x) => x.id === a.opening_id)!;
  if (hiresFor(db, o.id) >= o.headcount) return { body: "The opening is already filled. Raise its headcount first." };
  const c = db.candidates.find((x) => x.id === a.candidate_id)!;
  if (db.employees.some((x) => x.work_email === workEmailFor(db, c))) return { body: `${workEmailFor(db, c)} is taken. Add the employee by hand.` };
  return {};
}

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]+/g, "");
export function workEmailFor(db: Database, c: Candidate) {
  const domain = db.employees.find((e) => e.work_email.includes("@"))?.work_email.split("@")[1] ?? "example.com";
  return `${slug(c.first_name.split(" ")[0])}.${slug(c.last_name)}@${domain}`;
}

/** What the new employee is created with. */
export function hireInput(db: Database, a: Application) {
  const o = db.job_openings.find((x) => x.id === a.opening_id)!;
  const c = db.candidates.find((x) => x.id === a.candidate_id)!;
  return {
    first_name: c.first_name, last_name: c.last_name, work_email: workEmailFor(db, c), job_title: o.title.split(",")[0].trim(), department_id: o.department_id,
    location_id: o.location_id, manager_id: o.hiring_manager_id, start_date: a.offer_start!, employment_type: o.employment_type, client_id: o.client_id,
  };
}

/** Their pay from the accepted offer: monthly, from the start date. */
export function hireCompensation(db: Database, a: Application, employeeId: string, id: string): Compensation {
  const o = db.job_openings.find((x) => x.id === a.opening_id)!;
  const ph = !!db.locations.find((l) => l.id === o.location_id)?.ph_region;
  return { id, employee_id: employeeId, pay_basis: "monthly", rate: a.offer_salary!, is_managerial: false, on_ph_payroll: ph, effective_from: a.offer_start! };
}

export const hiredApplication = (a: Application, employeeId: string, byId: string, nowIso: string): Application => ({
  ...a, stage: "hired", employee_id: employeeId, closed_at: nowIso, history: [...a.history, { stage: "hired", at: nowIso, by: byId, note: null }],
});

/** After a hire: filled when hires reach the headcount. */
export const openingAfterHire = (db: Database, o: JobOpening, nowIso: string): JobOpening | null =>
  hiresFor(db, o.id) >= o.headcount ? { ...o, status: "filled", closed_at: nowIso } : null;

// ---- Retention (RA 10173) -----------------------------------------------------------------------------

const addMonths = (iso: string, m: number) => { const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };

/** Candidates to anonymize: not hired, no consent, every application closed more than 12 months ago. */
export function retentionDue(db: Database, today: string): Candidate[] {
  return db.candidates.filter((c) => {
    if (c.anonymized_at || c.consent_future) return false;
    const apps = db.applications.filter((a) => a.candidate_id === c.id);
    return apps.length > 0 && apps.every((a) => a.closed_at && a.stage !== "hired" && addMonths(a.closed_at, RETENTION_MONTHS) <= today);
  });
}

export const anonymized = (c: Candidate, nowIso: string): Candidate => ({
  ...c, first_name: "Removed", last_name: "applicant", email: null, phone: null, resume_name: null, notes: null, anonymized_at: nowIso,
});
export const scrubbedInterview = (i: Interview): Interview => ({ ...i, notes: null });

// ---- Views ----------------------------------------------------------------------------------------

/** What each viewer may see of an application. A referrer sees the stage only. */
export function applicationFor(db: Database, v: Viewer, a: Application) {
  const access = applicationAccess(db, v, a);
  if (!access) return null;
  const c = db.candidates.find((x) => x.id === a.candidate_id)!;
  if (access === "referrer") return { id: a.id, opening_id: a.opening_id, candidate: { first_name: c.first_name, last_name: c.last_name }, stage: a.stage };
  const interviews = db.interviews.filter((i) => i.application_id === a.id && (access !== "interviewer" || i.interviewer_id === v.id));
  const offer = access === "hr" || access === "manager" ? {} : { offer_salary: null, offer_start: null, offer_expires: null, offer_status: null };
  return { ...a, ...offer, candidate: c, interviews };
}

/** Upcoming interviews and ones waiting for feedback, for HR, the hiring manager or the interviewer. */
export function interviewQueue(db: Database, v: Viewer, nowIso: string) {
  return db.interviews
    .filter((i) => !i.submitted_at)
    .map((i) => ({ i, a: db.applications.find((a) => a.id === i.application_id)! }))
    .filter(({ i, a }) => a && !a.closed_at && (i.interviewer_id === v.id || ["hr", "manager"].includes(applicationAccess(db, v, a) ?? "")))
    .map(({ i, a }) => ({ interview: i, application: a, candidate: db.candidates.find((c) => c.id === a.candidate_id)!, opening: db.job_openings.find((o) => o.id === a.opening_id)!, waiting: i.at < nowIso }))
    .sort((x, y) => x.interview.at.localeCompare(y.interview.at));
}

export const daysIn = (a: Application, today: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(a.history[a.history.length - 1].at.slice(0, 10))) / 86400000));
export const nextWeek = (today: string) => addDays(today, 7);

/** What needs someone: requests to approve, feedback owed, answers and hires waiting. */
export function recruitmentAlerts(db: Database, me: Viewer, t: string, now: string) {
  const hr = me.role === "admin" || me.role === "hr";
  const out: { text: string; link: string; overdue?: boolean }[] = [];
  if (hr) for (const o of db.job_openings.filter((x) => x.status === "requested")) out.push({ text: `${displayName(db.employees.find((e) => e.id === o.requested_by)!)} requested an opening: ${o.title}, ${o.headcount} ${o.headcount === 1 ? "hire" : "hires"}. Approve it or close it.`, link: `/recruitment/${o.id}` });
  for (const q of interviewQueue(db, me, now).filter((x) => x.waiting && (x.interview.interviewer_id === me.id || hr))) {
    const who = q.interview.interviewer_id === me.id ? "Your" : `${displayName(db.employees.find((e) => e.id === q.interview.interviewer_id)!)}'s`;
    out.push({ text: `${who} feedback on ${candidateName(q.candidate)} (${INTERVIEW_LABEL[q.interview.kind].toLowerCase()}, ${formatDate(q.interview.at)}).`, link: `/applications/${q.application.id}`, overdue: true });
  }
  if (hr) for (const a of db.applications.filter((x) => x.stage === "offer")) {
    const c = db.candidates.find((x) => x.id === a.candidate_id)!;
    if (a.offer_status === "accepted") out.push({ text: `${candidateName(c)} accepted. Hire them to start onboarding.`, link: `/applications/${a.id}` });
    else if (offerExpired(a, t)) out.push({ text: `${candidateName(c)}'s offer expired ${formatDate(a.offer_expires!)} without an answer.`, link: `/applications/${a.id}`, overdue: true });
    else if (a.offer_status === "sent" && a.offer_expires! <= addDays(t, 3)) out.push({ text: `${candidateName(c)}'s offer needs an answer by ${formatDate(a.offer_expires!)}.`, link: `/applications/${a.id}` });
  }
  return out;
}
