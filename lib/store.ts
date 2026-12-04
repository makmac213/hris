"use client";

// In-memory data layer for the prototype. Every read and write goes through this module,
// so moving to Supabase means re-implementing these functions with supabase-js queries
// (and React Query / server actions) without touching the views.

import { checkPunch, missingOutNotice } from "./punch";
import { checkLocation, settingsOf } from "./geofence";
import { computePayslip } from "./payroll";
import { canApprove as canApproveFor } from "./approvals";
import { extraDayOf, notWorkReview, overtimeFromExtra, validateExtraDecision, type ExtraDecision } from "./extratime";
import { photosToPurge } from "./privacy";
import { canReview as canReviewPunch, initialFace } from "./face";
import { actorFor, diffDatabases } from "./audit";
import { issuePayslips } from "./payslips";
import { createContext, createElement, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { formatInstant } from "./time";
import { addDays as addDaysIso, formatDate } from "./format";
import {
  buildCase, decidedCase, decisionNotice, droppedCase, explainedCase, explainedNotice, hearingNotice, heardCase, issuedNte, nteNotice, preventiveCase,
  validateDecision as validateCaseDecision, validateDrop, validateExplanation, validateExtend, validateHearing, validateNte, validateOffense, validatePreventive, validateReport,
  type DecisionInput as CaseDecisionInput, type ExplanationInput, type HearingInput, type NteInput, type PreventiveInput, type ReportInput,
} from "./discipline";
import {
  launchReviews, managerReviewed, probationDecided, probationReview, selfReviewed, validateAcknowledge, validateCycle, validateGoal, validateManager,
  validateProbationDecision, validateSelf, validateShare, validateStartProbation, type CycleInput, type GoalInput, type ManagerInput, type ProbationDecisionInput, type SelfInput,
} from "./performance";
import {
  anonymized, buildApplication, buildInterview, buildOpening, hireCompensation, hiredApplication, hireInput, movedApplication, offeredApplication, openingAfterHire, respondedApplication,
  openApplication, retentionDue, scrubbedInterview, validateApplication, withReferral, validateFeedback, validateHire, validateInterview, validateOffer, validateOfferResponse, validateOpening,
  validateOpeningStatus, validateRequester, validateStage, type CandidateInput, type FeedbackInput, type InterviewInput, type OfferInput, type OpeningInput, type StageInput,
} from "./recruitment";
import {
  buildClaim, buildDependent, buildEnrollment, decidedClaim, enrollmentDeduction, validateClaim, validateClaimDecision, validateDependent, validateDependentDecision,
  validateEnrollment, type ClaimDecision, type ClaimInput, type DependentInput, type EnrollmentInput,
} from "./benefits";
import {
  buildResignation, coeNumber, coeText, openCase, readyToClose, validateAccept, validateAsset, validateCoe, validateFinalPay, validateResignation, validateTick, validate2316,
  validateWithdraw, type AcceptInput, type AssetInput, type ResignationInput,
} from "./offboarding";
import { planChange, validateDomain, validatePlanChange, validateSso, type SsoInput } from "./saas";
import { buildAnnouncement, validateAnnouncement, type AnnouncementInput } from "./announcements";
import { buildDocument, probationPatch, returnedNotice, reviewed, validateDocument, validateReview, validateType, type NewDocumentInput, type ReviewInput } from "./documents";
import { newClaim as newMaternityClaim, validateClaim as validateMaternity, type ClaimInput as MaternityInput } from "./maternity";
import { cleanRegistration, cleanStatutory, EMPTY_STATUTORY, type StatutoryInput } from "./filings";
import type { TimekeepingSettings, Holiday, ShiftPattern, MaternityClaim, EmployerRegistration, Organization, PlanId, ClaimType, HmoPlan, Competency, Goal, PerformanceReview, ReviewCycle, ReviewKind, DisciplinaryCase, OffenseType, DocumentType, Loan, LoanPayment, LoanSettings, ApprovalSettings, Client, Department, Location, ScheduleSettings, LeaveAdjustment, LeaveRequest, LeaveType, SeparationReason, AppRole, Compensation, CorrectionKind, CorrectionRequest, Database, Employee, EmployeePayrollSettings, OnboardingCase, OnboardingTask, OvertimeRequest, PayItem, PayItemType, PayrollSettings, ShiftCode, TimeRecord } from "./types";
import { type AssignmentInput, assignmentId, checkAssignments, leaveNotifications, lockReason, normalizeRestDays, scheduleFor, toAssignments, validateRestDays, workDateFor as workDateForDb } from "./schedule";
import { type ApplyInput, type PatternInput, newPattern, planPattern, validatePattern } from "./patterns";
import { applyChangeset, changesetFor, importSummary, planImport, type ImportPlan } from "./import";
import { type HolidayInput, holidayListBlock, cleanHoliday, removeError as holidayRemoveError, validateHoliday } from "./holidays";
import { buildOnboardingTasks, ORG_ID, seed, TEMPLATE_ID, TODAY } from "./mock-data";
import { probationEndFor } from "./employment";
import { api, fetchState, uploadDocument, uploadTimePhoto } from "./web-api";
import { buildLoan, buildRequest, decidedLoan, patchedLoan, validateDecision, validateLoan, validateLoanPatch, validateLoanRequest, validatePayment, type DecisionInput, type LoanInput, type LoanPatch, type LoanRequestInput } from "./loans";

let db: Database = seed;
const listeners = new Set<() => void>();

// ---- Boot: what the server sent for this person (docs/web-sign-in.md) ------------------------
// Signed in, the server sends only what this person may see (lib/visibility.ts), and the store starts from that.
// The prototype (no sign-in) starts from the sample company and keeps "view as".

export interface Boot { db: Database | null; userId: string; signedIn: boolean }
const DEMO: Boot = { db: null, userId: "e04", signedIn: false };
const BootContext = createContext<Boot>(DEMO);
let boot: Boot = DEMO;
let hydrated = false;
let unsaved = false;
const unsavedListeners = new Set<() => void>();
/** Signed in: the last data the server sent, what a failed save goes back to. */
let serverDb: Database | null = null;
let saving = 0;
let saveError: string | null = null;
const notifyUnsaved = () => unsavedListeners.forEach((l) => l());
let clock = () => new Date();
/** Settles when every save sent so far has finished and the data is fresh. */
let settled: Promise<void> = Promise.resolve();

/** Tests only: start signed in as someone, with a fixed clock (tests/web-saves.test.ts). */
export function bootForTests(value: Boot, now?: () => Date) {
  hydrated = true;
  boot = value;
  if (value.db) db = serverDb = value.db;
  currentUserId = value.userId;
  saveError = null;
  unsaved = false;
  if (now) clock = now;
}
export const whenSaved = () => settled;
export const lastSaveError = () => (unsaved && !saveError ? "not moved to the API yet" : saveError);

/** Starts the store from the server's data. On the server it only feeds the context, so requests never share it. */
export function StoreBoot({ value, children }: { value: Boot; children: ReactNode }) {
  useState(() => {
    if (typeof window !== "undefined" && !hydrated) {
      hydrated = true;
      boot = value;
      if (value.db) db = serverDb = value.db;
      currentUserId = value.userId;
    }
    return null;
  });
  return createElement(BootContext.Provider, { value }, children);
}

export const useSignedIn = () => useContext(BootContext).signedIn;
/** True once someone tried to change something while saving from the web app is off. */
export const useUnsaved = () => useSyncExternalStore((l) => { unsavedListeners.add(l); return () => unsavedListeners.delete(l); }, () => unsaved, () => false);
/** The API's answer when a save from the web app was refused, until the person closes it. */
export const useSaveError = () => useSyncExternalStore((l) => { unsavedListeners.add(l); return () => unsavedListeners.delete(l); }, () => saveError, () => null);
export function dismissSaveError() {
  saveError = null;
  unsaved = false;
  notifyUnsaved();
}

/** Signed in, after saves finish: take what the server now says this person may see. */
async function refreshFromServer(failed: boolean) {
  const next = await fetchState<Boot>().catch(() => null);
  if (saving > 0) return; // another save started; its refresh will run
  if (next?.db) db = serverDb = next.db;
  else if (failed && serverDb) db = serverDb;
  listeners.forEach((l) => l());
}

/**
 * Applies a change. In the prototype it stays in the browser. Signed in (docs/web-sign-in.md, step 2), the change shows
 * at once and `save` sends it to /api/v1, which checks it like any other API call; then the store takes the server's
 * data again, so a refused save is undone and the API's message is shown. Writes without `save` aren't moved yet and
 * change nothing while signed in.
 */
function commit(next: Database, save?: () => Promise<unknown>) {
  if (boot.signedIn) {
    if (!save) {
      unsaved = true;
      notifyUnsaved();
      return;
    }
    db = next;
    listeners.forEach((l) => l());
    saving++;
    let failed = false;
    const done = save()
      .catch((e: unknown) => {
        failed = true;
        saveError = e instanceof Error ? e.message : "Saving failed. Try again.";
        notifyUnsaved();
      })
      .finally(() => {
        saving--;
        return saving === 0 ? refreshFromServer(failed) : undefined;
      });
    settled = Promise.all([settled, done]).then(() => undefined);
    return;
  }
  // Every write is logged: who changed what (lib/audit.ts). The log is read by the audit reports.
  const entries = diffDatabases(db, next, actorFor(db.employees.find((e) => e.id === currentUserId)), new Date().toISOString(), () => uid("aud"), ORG_ID);
  db = entries.length ? { ...next, audit_log: [...entries, ...next.audit_log] } : next;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useDb(): Database {
  const b = useContext(BootContext);
  return useSyncExternalStore(subscribe, () => db, () => b.db ?? seed);
}

/** The sample company lives on a fixed day; signed in, it's today in Manila. */
export const today = () => (boot.signedIn ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(clock()) : TODAY);

// ---- Session (who is signed in) ---------------------------------------------
// The prototype lets you switch between an admin and an employee to see both sides.

let currentUserId = "e04";
const sessionListeners = new Set<() => void>();
export function setCurrentUser(id: string) {
  if (boot.signedIn) return; // signed in, you are who you signed in as
  currentUserId = id;
  sessionListeners.forEach((l) => l());
}
/** Admin, HR and operations schedule shifts for anyone. */
export const canSchedule = (e: Pick<Employee, "role">) => e.role === "admin" || e.role === "hr" || e.role === "operations";

export function useCurrentUser(): { employee: Employee; role: AppRole; canManage: boolean; canSchedule: boolean } {
  const b = useContext(BootContext);
  const id = useSyncExternalStore(
    (l) => { sessionListeners.add(l); return () => sessionListeners.delete(l); },
    () => currentUserId,
    () => b.userId,
  );
  const d = useDb();
  const employee = d.employees.find((e) => e.id === id)!;
  return { employee, role: employee.role, canManage: employee.role === "admin" || employee.role === "hr", canSchedule: canSchedule(employee) };
}

export const PROTOTYPE_USERS = [
  { id: "e04", label: "Marisol Dela Cruz", sub: "Admin" },
  { id: "e01", label: "Amara Okafor", sub: "Executive" },
  { id: "e10", label: "Leah Santos", sub: "HR" },
  { id: "e40", label: "Jerome Tolentino", sub: "Operations" },
  { id: "e41", label: "Angelica Santiago", sub: "Team lead" },
  { id: "e06", label: "Priya Raman", sub: "Manager" },
  { id: "e16", label: "Miguel Ramos", sub: "Employee" },
  { id: "e25", label: "Paolo Mendoza", sub: "Employee, half-day" },
  { id: "e48", label: "Noel Pascual", sub: "Employee, with a notice to explain" },
];

// ---- Queries -------------------------------------------------------------

export function indexById<T extends { id: string }>(rows: T[]): Map<string, T> {
  return new Map(rows.map((r) => [r.id, r]));
}

export function directReports(d: Database, managerId: string): Employee[] {
  return d.employees.filter((e) => e.manager_id === managerId && e.status !== "offboarded");
}

export function reportingChain(d: Database, id: string): Employee[] {
  const byId = indexById(d.employees);
  const chain: Employee[] = [];
  let cur = byId.get(id);
  while (cur?.manager_id && chain.length < 20) {
    cur = byId.get(cur.manager_id);
    if (cur) chain.unshift(cur);
  }
  return chain;
}

export interface CaseSummary {
  kase: OnboardingCase;
  employee: Employee;
  tasks: OnboardingTask[];
  done: number;
  overdue: number;
  next: OnboardingTask | undefined;
}

export function caseSummary(d: Database, kase: OnboardingCase): CaseSummary | null {
  const employee = d.employees.find((e) => e.id === kase.employee_id);
  if (!employee) return null;
  const tasks = d.onboarding_tasks.filter((t) => t.case_id === kase.id).sort((a, b) => a.position - b.position);
  const open = tasks.filter((t) => !t.completed_at);
  return {
    kase,
    employee,
    tasks,
    done: tasks.length - open.length,
    overdue: open.filter((t) => t.due_date < today()).length,
    next: open[0],
  };
}

// ---- Mutations -----------------------------------------------------------

export interface NewEmployeeInput {
  first_name: string;
  last_name: string;
  work_email: string;
  job_title: string;
  department_id: string;
  location_id: string;
  manager_id: string | null;
  start_date: string;
  employment_type: Employee["employment_type"];
  client_id?: string | null;
}

/** New hires in a Philippine office start on probation. Standards must be given in writing on day one (Art. 296). */
function phTermsForNewHire(locationId: string, start: string): Pick<Employee, "employment_status_ph" | "probation_end_date" | "standards_given_on" | "contract_end_date" | "regularized_on" | "birth_date" | "separation_reason" | "separation_notice_date"> {
  const ph = !!db.locations.find((l) => l.id === locationId)?.ph_region;
  return {
    employment_status_ph: ph ? "probationary" : null, probation_end_date: ph ? probationEndFor(start) : null, standards_given_on: null,
    contract_end_date: null, regularized_on: null, birth_date: null, separation_reason: null, separation_notice_date: null,
  };
}

export function createEmployee(input: NewEmployeeInput): Employee {
  const { first_name, last_name, work_email, job_title, department_id, location_id, manager_id, start_date, employment_type, client_id } = input;
  const { employee, next } = employeeRows(input);
  commit(next, () => api("POST", "/employees", { first_name, last_name, work_email, job_title, department_id, location_id, manager_id, start_date, employment_type, client_id: client_id ?? null }));
  return employee;
}

/** The new employee with their hire event and onboarding, as the next data. */
function employeeRows(input: NewEmployeeInput): { employee: Employee; next: Database } {
  const n = db.employees.length + 1;
  const id = `e${String(n).padStart(2, "0")}x${Date.now().toString(36)}`;
  const employee: Employee = {
    ...input,
    client_id: input.client_id ?? null,
    id,
    organization_id: ORG_ID,
    employee_number: `HLD-${String(n).padStart(4, "0")}`,
    preferred_name: null,
    pronouns: null,
    phone: null,
    status: input.start_date > today() ? "onboarding" : "active",
    end_date: null,
    avatar_url: null,
    role: "employee",
    shift_code_id: db.shift_codes.find((s) => s.is_default)?.id ?? null,
    ...phTermsForNewHire(input.location_id, input.start_date),
  };
  const kase: OnboardingCase = {
    id: `ob-${id}`, employee_id: id, template_id: TEMPLATE_ID, buddy_id: null, status: "in_progress", created_at: today(),
  };
  return { employee, next: {
    ...db,
    employees: [...db.employees, employee],
    employment_events: [
      ...db.employment_events,
      { id: `ev-${id}-hire`, employee_id: id, effective_date: input.start_date, kind: "hired", job_title: input.job_title, department_id: input.department_id, note: null },
    ],
    onboarding_cases: [...db.onboarding_cases, kase],
    onboarding_tasks: [...db.onboarding_tasks, ...buildOnboardingTasks(kase.id, input.start_date, null)],
  } };
}

/** The fields PATCH /employees/{id} takes. The server sets regularized_on itself. */
const EMPLOYEE_PATCH = new Set<string>([
  "job_title", "department_id", "location_id", "client_id", "manager_id", "shift_code_id", "phone", "preferred_name", "pronouns",
  "employment_status_ph", "probation_end_date", "standards_given_on", "contract_end_date", "birth_date", "status",
]);

export function updateEmployee(id: string, patch: Partial<Employee>) {
  const body = Object.fromEntries(Object.entries(patch).filter(([k]) => EMPLOYEE_PATCH.has(k)));
  commit({ ...db, employees: db.employees.map((e) => (e.id === id ? { ...e, ...patch } : e)) }, () => api("PATCH", `/employees/${encodeURIComponent(id)}`, body));
}

export function setTaskDone(taskId: string, done: boolean) {
  commit({
    ...db,
    onboarding_tasks: db.onboarding_tasks.map((t) =>
      t.id === taskId ? { ...t, completed_at: done ? `${today()}T09:00:00Z` : null } : t),
  }, () => api("POST", `/onboarding-tasks/${encodeURIComponent(taskId)}/done`, { done }));
}

// Assigning a buddy also ticks the matching checklist task, so the two never disagree.
export function setBuddy(caseId: string, buddyId: string | null) {
  commit({
    ...db,
    onboarding_cases: db.onboarding_cases.map((c) => (c.id === caseId ? { ...c, buddy_id: buddyId } : c)),
    onboarding_tasks: db.onboarding_tasks.map((t) =>
      t.case_id === caseId && t.title === "Choose an onboarding buddy"
        ? { ...t, completed_at: buddyId ? (t.completed_at ?? `${today()}T09:00:00Z`) : null }
        : t),
  }, () => api("PATCH", `/onboarding-cases/${encodeURIComponent(caseId)}`, { buddy_id: buddyId }));
}

// ---- Timekeeping -----------------------------------------------------------

export type NewShiftCode = Omit<ShiftCode, "id" | "organization_id" | "is_default" | "archived_at">;

export function addShiftCodes(rows: NewShiftCode[]): ShiftCode[] {
  const created = rows.map((r) => ({
    ...r,
    id: `sc-${r.code.toLowerCase()}-${Date.now().toString(36)}`,
    organization_id: ORG_ID,
    is_default: false,
    archived_at: null,
  }));
  commit({ ...db, shift_codes: [...db.shift_codes, ...created] },
    () => api("POST", "/shift-codes", { codes: rows.map((r) => pick(r, ["code", "name", "kind", "start_time", "end_time", "break_minutes", "timezone", "grace_minutes", "source"])) }));
  return created;
}

export function setDefaultShift(id: string) {
  commit({ ...db, shift_codes: db.shift_codes.map((s) => ({ ...s, is_default: s.id === id })) }, () => api("POST", `/shift-codes/${enc(id)}/default`));
}

/** Archives a code. People keep it until they're reassigned, so existing time records still make sense. */
export function archiveShiftCode(id: string, archived: boolean) {
  commit({
    ...db,
    shift_codes: db.shift_codes.map((s) => (s.id === id ? { ...s, archived_at: archived ? new Date().toISOString() : null, is_default: archived ? false : s.is_default } : s)),
  }, () => api("PATCH", `/shift-codes/${enc(id)}`, { archived }));
}

export function assignShift(employeeIds: string[], shiftId: string | null) {
  const ids = new Set(employeeIds);
  commit({ ...db, employees: db.employees.map((e) => (ids.has(e.id) ? { ...e, shift_code_id: shiftId } : e)) }, () => (shiftId
    ? api("POST", `/shift-codes/${enc(shiftId)}/members`, { employee_ids: employeeIds })
    : Promise.all(employeeIds.map((e) => api("PATCH", `/employees/${enc(e)}`, { shift_code_id: null })))));
}

export interface TimeCapture {
  employeeId: string;
  kind: TimeRecord["kind"];
  photo: string; // data URL in the prototype; a Storage key in production
  latitude: number;
  longitude: number;
  accuracy_m: number;
  device: string;
}

/**
 * In production this is a server action: the server stamps recorded_at, uploads the photo to the private
 * time-photos bucket and rejects the insert if any of photo, latitude/longitude or accuracy is missing.
 */
export function recordTime(c: TimeCapture): TimeRecord {
  if (!c.photo || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) {
    throw new Error("A photo and a location are both required.");
  }
  const emp = db.employees.find((e) => e.id === c.employeeId)!;
  const nowIso = new Date().toISOString();
  const tz = db.shift_codes.find((s) => s.id === emp.shift_code_id)?.timezone;
  const check = checkPunch(db, emp, c.kind, nowIso, nowIso, false, (iso) => formatInstant(iso, tz));
  if (!check.ok) {
    if ("duplicate" in check) return check.duplicate; // a double tap: the first one stands
    throw new Error(check.message);
  }
  const where = checkLocation(db, emp, c);
  if (where.blocked) throw new Error(where.message!);
  const rec: TimeRecord = {
    id: `tr-${c.employeeId}-${Date.now().toString(36)}`,
    organization_id: ORG_ID,
    employee_id: c.employeeId,
    shift_code_id: check.shiftCodeId,
    kind: c.kind,
    recorded_at: nowIso,
    work_date: check.workDate,
    source: "device",
    correction_request_id: null,
    photo_path: c.photo,
    latitude: c.latitude,
    longitude: c.longitude,
    accuracy_m: c.accuracy_m,
    device: c.device,
    geofence: where.status,
    distance_m: where.distance_m,
    face: initialFace(db, emp), // the server's matcher answers once it's saved
    face_score: null,
    review: null, review_note: null, reviewed_by: null, reviewed_at: null,
  };
  const notice = check.unclosed ? missingOutNotice(db, emp, check.unclosed, nowIso, uid("ntf"), ORG_ID, formatDate) : null;
  commit({ ...db, time_records: [...db.time_records, rec], notifications: notice ? [notice, ...db.notifications] : db.notifications }, async () => {
    const photo_path = await uploadTimePhoto(c.photo);
    await api("POST", "/time-records", { kind: c.kind, photo_path, latitude: c.latitude, longitude: c.longitude, accuracy_m: c.accuracy_m, device: c.device.slice(0, 120) });
  });
  return rec;
}

// ---- Flagged punches, face matching and the office geofence ---------------------------------

/** Marks a flagged punch as fine or a problem. Returns errors by field. */
export function reviewPunch(recordId: string, reviewerId: string, review: "ok" | "problem", note: string | null): Record<string, string> {
  const rec = db.time_records.find((r) => r.id === recordId);
  if (!rec) return { review: "Not found." };
  if (!canReviewPunch(db, actorById(reviewerId), rec.employee_id)) return { review: "Their manager, admin or HR reviews these punches, never their own." };
  const text = note?.trim() || null;
  if (review === "problem" && !text) return { note: "Say what’s wrong, so the follow-up has it." };
  const next: TimeRecord = { ...rec, review, review_note: text, reviewed_by: reviewerId, reviewed_at: new Date().toISOString() };
  commit({ ...db, time_records: db.time_records.map((r) => (r.id === recordId ? next : r)) }, () => api("POST", `/time-records/${enc(recordId)}/review`, { review, note: text }));
  return {};
}

/** The person agrees to face matching, or withdraws (which also removes their reference photo). */
export function setFaceConsent(employeeId: string, consent: boolean) {
  const patch = consent ? { face_consent_at: new Date().toISOString() } : { face_consent_at: null, face_reference_path: null };
  commit({ ...db, employees: db.employees.map((e) => (e.id === employeeId ? { ...e, ...patch } : e)) }, () => api("PUT", "/me/face-consent", { consent }));
}

/** Uses one of the person's punch photos as their reference (null clears it). */
export function setFaceReference(employeeId: string, recordId: string | null): string | null {
  const e = db.employees.find((x) => x.id === employeeId);
  if (!e) return "Not found.";
  const rec = recordId ? db.time_records.find((r) => r.id === recordId && r.employee_id === employeeId) : null;
  if (recordId && !e.face_consent_at) return "They haven’t agreed to face matching. They can turn it on from My time.";
  if (recordId && !rec?.photo_path) return "Pick one of their own punch photos.";
  commit({ ...db, employees: db.employees.map((x) => (x.id === employeeId ? { ...x, face_reference_path: rec?.photo_path ?? null } : x)) },
    () => api("PUT", `/employees/${enc(employeeId)}/face-reference`, { time_record_id: recordId }));
  return null;
}

export function updateTimekeeping(patch: Partial<TimekeepingSettings>) {
  commit({ ...db, timekeeping_settings: { ...settingsOf(db), ...patch } }, () => api("PATCH", "/timekeeping-settings", patch));
}

/** Lets someone record time anywhere (field work, work from home), or puts them back on the office check. */
export function setPunchAnywhere(employeeId: string, anywhere: boolean) {
  commit({ ...db, employees: db.employees.map((e) => (e.id === employeeId ? { ...e, punch_anywhere: anywhere } : e)) }, () => api("PATCH", `/employees/${enc(employeeId)}`, { punch_anywhere: anywhere }));
}

/** The office's position and radius for a branch. null clears it. */
export function setOfficeSite(locationId: string, site: { latitude: number | null; longitude: number | null; geofence_radius_m: number | null }) {
  commit({ ...db, locations: db.locations.map((l) => (l.id === locationId ? { ...l, ...site } : l)) }, () => api("PATCH", `/branches/${enc(locationId)}`, site));
}

/** Overnight shifts belong to the day they started (see lib/schedule.ts). */
export const workDateFor = (emp: Employee, iso: string) => workDateForDb(db, emp, iso);

// ---- Requests: overtime and time corrections -------------------------------------

/** Direct supervisor, or a role the organization allows (lib/approvals.ts). */
export { canApprove } from "./approvals";

export function isPeriodLocked(d: Database, date: string): boolean {
  return d.payroll_periods.some((p) => p.status !== "open" && date >= p.start_date && date <= p.end_date);
}

export function fileOvertime(input: Pick<OvertimeRequest, "employee_id" | "work_date" | "start_at" | "end_at" | "reason">): OvertimeRequest {
  const req: OvertimeRequest = {
    ...input, id: `ot-${Date.now().toString(36)}`, status: "pending", filed_at: new Date().toISOString(),
    decided_by: null, decided_at: null, decision_note: null,
  };
  const { work_date, start_at, end_at, reason } = input;
  commit({ ...db, overtime_requests: [...db.overtime_requests, req] }, () => api("POST", "/overtime-requests", { work_date, start_at, end_at, reason }));
  return req;
}

export function fileCorrection(input: { employee_id: string; work_date: string; kind: CorrectionKind; proposed_at: string; reason: string }): CorrectionRequest {
  const k = input.kind.endsWith("_in") ? "clock_in" : "clock_out";
  const original = db.time_records.find((r) => r.employee_id === input.employee_id && r.work_date === input.work_date && r.kind === k && r.source === "device");
  const req: CorrectionRequest = {
    ...input, id: `cr-${Date.now().toString(36)}`, original_record_id: original?.id ?? null, status: "pending",
    filed_at: new Date().toISOString(), decided_by: null, decided_at: null, decision_note: null,
  };
  const { work_date, kind, proposed_at, reason } = input;
  commit({ ...db, correction_requests: [...db.correction_requests, req] }, () => api("POST", "/correction-requests", { work_date, kind, proposed_at, reason }));
  return req;
}

export function cancelRequest(type: "overtime" | "correction", id: string) {
  const save = () => api("POST", `/${type}-requests/${encodeURIComponent(id)}/cancel`);
  if (type === "overtime") commit({ ...db, overtime_requests: db.overtime_requests.map((r) => (r.id === id && r.status === "pending" ? { ...r, status: "cancelled" } : r)) }, save);
  else commit({ ...db, correction_requests: db.correction_requests.map((r) => (r.id === id && r.status === "pending" ? { ...r, status: "cancelled" } : r)) }, save);
}

export function decideRequest(type: "overtime" | "correction", id: string, approverId: string, approve: boolean, note: string | null) {
  const decided = { status: approve ? ("approved" as const) : ("rejected" as const), decided_by: approverId, decided_at: new Date().toISOString(), decision_note: note };
  const save = () => api("POST", `/${type}-requests/${encodeURIComponent(id)}/decision`, { approve, note });
  if (type === "overtime") {
    commit({ ...db, overtime_requests: db.overtime_requests.map((r) => (r.id === id ? { ...r, ...decided } : r)) }, save);
    return;
  }
  const req = db.correction_requests.find((r) => r.id === id)!;
  const emp = db.employees.find((e) => e.id === req.employee_id)!;
  // Approval appends a correction record. The original device record stays untouched for the audit trail.
  const rec: TimeRecord | null = approve ? {
    id: `tr-corr-${id}`, organization_id: ORG_ID, employee_id: req.employee_id, shift_code_id: emp.shift_code_id,
    kind: req.kind.endsWith("_in") ? "clock_in" : "clock_out", recorded_at: req.proposed_at, work_date: req.work_date,
    source: "correction", correction_request_id: id, photo_path: null, latitude: null, longitude: null, accuracy_m: null, device: null,
  } : null;
  commit({
    ...db,
    correction_requests: db.correction_requests.map((r) => (r.id === id ? { ...r, ...decided } : r)),
    time_records: rec ? [...db.time_records, rec] : db.time_records,
  }, save);
}

/** Pays a day's time outside the schedule as overtime, or records why it wasn't work. Returns errors by field. */
export function decideExtraTime(employeeId: string, date: string, approverId: string, d: ExtraDecision): Record<string, string> {
  if (!canApproveFor(db, actorById(approverId), employeeId)) return { decision: "Only their direct supervisor, or someone in an approver role, can decide this." };
  if (isPeriodLocked(db, date)) return { decision: "Payroll for this date is finalized." };
  const now = new Date().toISOString();
  const day = extraDayOf(db, employeeId, date, `${today()}${now.slice(10)}`);
  const e = validateExtraDecision(day, d);
  if (failed(e)) return e;
  const body = { employee_id: employeeId, work_date: date, ...d };
  if (d.decision === "overtime") commit({ ...db, overtime_requests: [...db.overtime_requests, overtimeFromExtra(day!, approverId, now, uid("ot"), d.note)] }, () => api("POST", "/extra-time/decision", body));
  else commit({ ...db, extra_time_reviews: [...(db.extra_time_reviews ?? []), notWorkReview(day!, approverId, now, uid("xt"), d.reason)] }, () => api("POST", "/extra-time/decision", body));
  return {};
}

export function finalizePayroll(periodId: string, byId: string) {
  const now = new Date().toISOString();
  const period = db.payroll_periods.find((p) => p.id === periodId);
  if (!period || period.status !== "open" || holidayListBlock(db, period)) return;
  if (db.employees.some((e) => (computePayslip(db, e, period, now)?.extraToReview ?? 0) > 0)) return;
  const issued = issuePayslips(db, period, now, ORG_ID);
  commit({
    ...db,
    payroll_periods: db.payroll_periods.map((p) => (p.id === periodId ? { ...p, status: "finalized", finalized_at: now, finalized_by: byId } : p)),
    payslips: [...db.payslips.filter((x) => x.period_id !== periodId), ...issued],
  }, () => api("POST", `/payroll-periods/${encodeURIComponent(periodId)}/finalize`));
}

// ---- Payroll settings and pay items ------------------------------------------------

export function updatePayrollSettings(patch: Partial<PayrollSettings>) {
  commit({ ...db, payroll_settings: { ...db.payroll_settings, ...patch } }, () => api("PATCH", "/payroll-settings", patch));
}

export function setEmployeePayrollSettings(employeeId: string, patch: Partial<Omit<EmployeePayrollSettings, "employee_id">>) {
  const existing = db.employee_payroll_settings.find((s) => s.employee_id === employeeId) ?? {
    employee_id: employeeId, employer_pays_sss: null, employer_pays_philhealth: null, employer_pays_pagibig: null, pagibig_voluntary: 0,
  };
  const next = { ...existing, ...patch };
  const { employee_id: _e, ...body } = next;
  commit({ ...db, employee_payroll_settings: [...db.employee_payroll_settings.filter((s) => s.employee_id !== employeeId), next] },
    () => api("PATCH", `/employees/${encodeURIComponent(employeeId)}/payroll-settings`, body));
}

/** Government numbers and bank account (lib/filings.ts checks them). Admin and HR. Returns errors by field. */
export function setStatutory(employeeId: string, input: StatutoryInput): Record<string, string> {
  const { value, errors } = cleanStatutory(input);
  if (Object.keys(errors).length) return errors;
  const existing = db.employee_statutory.find((s) => s.employee_id === employeeId) ?? EMPTY_STATUTORY(employeeId);
  const next = { ...existing, ...value };
  commit({ ...db, employee_statutory: [...db.employee_statutory.filter((s) => s.employee_id !== employeeId), next] },
    () => api("PATCH", `/employees/${encodeURIComponent(employeeId)}/statutory`, value));
  return {};
}

/** The company's registrations for the filings. Returns errors by field. */
export function updateEmployerRegistration(patch: Partial<EmployerRegistration>): Record<string, string> {
  const { value, errors } = cleanRegistration(patch);
  if (Object.keys(errors).length) return errors;
  commit({ ...db, employer_registration: { ...db.employer_registration, ...value } }, () => api("PATCH", "/employer-registration", value));
  return {};
}

/** Starts tracking the SSS maternity benefit for an approved maternity leave. Admin and HR. */
export function startMaternityClaim(leaveRequestId: string): MaternityClaim | null {
  const leave = db.leave_requests.find((r) => r.id === leaveRequestId);
  if (!leave) return null;
  const row = newMaternityClaim(db, leave, uid("mat"), new Date().toISOString());
  commit({ ...db, maternity_claims: [...db.maternity_claims, row] }, () => api("POST", "/maternity-claims", { leave_request_id: leaveRequestId }));
  return row;
}

/** Records a step of the maternity benefit (notification, advance, reimbursement claim, payment). Returns errors by field. */
export function updateMaternityClaim(id: string, patch: MaternityInput): Record<string, string> {
  const old = db.maternity_claims.find((c) => c.id === id);
  if (!old) return { claim: "Not found." };
  const next = { ...old, ...patch };
  const errors = validateMaternity(next, today());
  if (Object.keys(errors).length) return errors;
  commit({ ...db, maternity_claims: db.maternity_claims.map((c) => (c.id === id ? next : c)) }, () => api("PATCH", `/maternity-claims/${encodeURIComponent(id)}`, patch));
  return {};
}

export function updateCompensation(employeeId: string, patch: Partial<Pick<Compensation, "pay_basis" | "rate" | "is_managerial">>) {
  commit({ ...db, compensation: db.compensation.map((c) => (c.employee_id === employeeId ? { ...c, ...patch } : c)) },
    () => api("PATCH", `/employees/${encodeURIComponent(employeeId)}/compensation`, patch));
}

export function addPayItem(input: Omit<PayItem, "id" | "created_at">): PayItem {
  const row: PayItem = { ...input, id: `pi-${Date.now().toString(36)}`, created_at: new Date().toISOString() };
  const { created_by: _by, ...body } = input;
  commit({ ...db, pay_items: [...db.pay_items, row] }, () => api("POST", "/pay-items", body));
  return row;
}

/** Stop a recurring item from the given date. Items are never deleted, so past payslips stay explainable. */
export function endPayItem(id: string, endDate: string) {
  commit({ ...db, pay_items: db.pay_items.map((p) => (p.id === id ? { ...p, end_date: endDate } : p)) },
    () => api("POST", `/pay-items/${encodeURIComponent(id)}/end`, { end_date: endDate }));
}

export function savePayItemType(row: Omit<PayItemType, "id"> & { id?: string }): PayItemType {
  const saved: PayItemType = { ...row, id: row.id ?? `pt-${Date.now().toString(36)}` };
  const exists = db.pay_item_types.some((t) => t.id === saved.id);
  const { id: _id, is_statutory: _s, ...body } = saved;
  commit({ ...db, pay_item_types: exists ? db.pay_item_types.map((t) => (t.id === saved.id ? saved : t)) : [...db.pay_item_types, saved] },
    () => (exists ? api("PATCH", `/pay-item-types/${encodeURIComponent(saved.id)}`, body) : api("POST", "/pay-item-types", body)));
  return saved;
}

// ---- Leave -----------------------------------------------------------------------

export function fileLeave(input: Pick<LeaveRequest, "employee_id" | "leave_type_id" | "start_date" | "end_date" | "half_day" | "half_day_part" | "reason" | "maternity_kind" | "allocated_days" | "allocated_to">): LeaveRequest {
  const row: LeaveRequest = { ...input, half_day_part: input.half_day ? input.half_day_part ?? null : null, id: `lv-${Date.now().toString(36)}`, status: "pending", filed_at: new Date().toISOString(), decided_by: null, decided_at: null, decision_note: null };
  const next = { ...db, leave_requests: [...db.leave_requests, row] };
  // Short-notice leave on a scheduled shift: operations hears about it now, not at approval.
  const { leave_type_id, start_date, end_date, half_day, reason } = input;
  commit({ ...next, notifications: [...next.notifications, ...leaveNotifications(next, row, "filed", today(), row.filed_at, uid, null)] },
    () => api("POST", "/leave-requests", { leave_type_id, start_date, end_date, half_day, half_day_part: row.half_day_part, reason, maternity_kind: input.maternity_kind ?? null, allocated_days: input.allocated_days ?? null, allocated_to: input.allocated_to ?? null }));
  return row;
}

export function cancelLeave(id: string) {
  commit({ ...db, leave_requests: db.leave_requests.map((r) => (r.id === id && r.status === "pending" ? { ...r, status: "cancelled" as const } : r)) },
    () => api("POST", `/leave-requests/${encodeURIComponent(id)}/cancel`));
}

export function decideLeave(id: string, approverId: string, approve: boolean, note: string | null) {
  const decided = { status: approve ? ("approved" as const) : ("rejected" as const), decided_by: approverId, decided_at: new Date().toISOString(), decision_note: note };
  const next = { ...db, leave_requests: db.leave_requests.map((r) => (r.id === id ? { ...r, ...decided } : r)) };
  const row = next.leave_requests.find((r) => r.id === id)!;
  // Approved leave on scheduled shifts: tell operations, the manager and whoever scheduled them.
  const sent = approve ? leaveNotifications(next, row, "approved", today(), decided.decided_at, uid, approverId) : [];
  commit({ ...next, notifications: [...next.notifications, ...sent] }, () => api("POST", `/leave-requests/${encodeURIComponent(id)}/decision`, { approve, note }));
}

/** Saves a leave policy. Statutory types can be made more generous, never less (enforced in the form and here). */
export function saveLeaveType(row: Omit<LeaveType, "id"> & { id?: string }): LeaveType {
  const id = row.id ?? `lt-${Date.now().toString(36)}`;
  const safe: LeaveType = { ...row, id, days: Math.max(row.days, row.legal_min_days) };
  const exists = db.leave_types.some((t) => t.id === id);
  const { id: _id, statutory: _s, legal_basis: _b, legal_min_days: _m, ...body } = safe;
  commit({ ...db, leave_types: exists ? db.leave_types.map((t) => (t.id === id ? safe : t)) : [...db.leave_types, safe] },
    () => (exists ? api("PATCH", `/leave-types/${encodeURIComponent(id)}`, body) : api("POST", "/leave-types", body)));
  return safe;
}

export function adjustLeave(input: Omit<LeaveAdjustment, "id">) {
  commit({ ...db, leave_adjustments: [...db.leave_adjustments, { ...input, id: `la-${Date.now().toString(36)}` }] }, () => api("POST", "/leave-adjustments", input));
}

// ---- Employment terms and separation ----------------------------------------------

export function regularize(id: string, on: string) {
  const e = db.employees.find((x) => x.id === id)!;
  commit({
    ...db,
    employees: db.employees.map((x) => (x.id === id ? { ...x, employment_status_ph: "regular" as const, regularized_on: on, contract_end_date: null } : x)),
    employment_events: [...db.employment_events, { id: `ev-${id}-reg-${on}`, employee_id: id, effective_date: on, kind: "regularized", job_title: e.job_title, department_id: e.department_id, note: "Regularized" }],
  }, () => api("POST", `/employees/${encodeURIComponent(id)}/regularize`));
}

/** Records the last day and reason, and opens the offboarding case with its clearance (docs/offboarding.md). */
export function separateEmployee(id: string, lastDay: string, reason: SeparationReason, noticeDate: string | null, extra: Partial<Database> = {}, resignationId: string | null = null, save?: Save) {
  const e = db.employees.find((x) => x.id === id)!;
  const { kase, items } = openCase(db, e, lastDay, reason, resignationId, currentUserId, caseNow(), ORG_ID, uid);
  commit({
    ...db,
    ...extra,
    offboarding_cases: [...db.offboarding_cases, kase],
    clearance_items: [...db.clearance_items, ...items],
    employees: db.employees.map((x) => (x.id === id ? { ...x, end_date: lastDay, separation_reason: reason, separation_notice_date: noticeDate, status: lastDay < today() ? "offboarded" as const : x.status } : x)),
    employment_events: [...db.employment_events, { id: `ev-${id}-sep-${lastDay}`, employee_id: id, effective_date: lastDay, kind: "separated", job_title: e.job_title, department_id: e.department_id, note: null }],
  }, save ?? (() => api("POST", `/employees/${encodeURIComponent(id)}/separation`, { last_day: lastDay, reason, notice_date: noticeDate })));
}

// ---- Organization: departments, branches, clients ----------------------------------

let seq = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}${(++seq).toString(36)}`;
/** Only the fields an API body takes (bodies are strict), leaving out ones not given. */
const pick = <T extends object>(o: T, keys: (keyof T)[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const enc = encodeURIComponent;
type Save = () => Promise<unknown>;

type OrgField = "department_id" | "location_id" | "client_id";
const peopleIn = (field: OrgField, id: string) => db.employees.filter((e) => e[field] === id && e.status !== "offboarded");

export function saveDepartment(row: Pick<Department, "name" | "head_id"> & { id?: string }): Department {
  const saved: Department = { id: row.id ?? uid("dep"), organization_id: ORG_ID, name: row.name.trim(), head_id: row.head_id };
  const exists = db.departments.some((d) => d.id === saved.id);
  const body = { name: saved.name, head_id: saved.head_id };
  commit({ ...db, departments: exists ? db.departments.map((d) => (d.id === saved.id ? saved : d)) : [...db.departments, saved] },
    () => (exists ? api("PATCH", `/departments/${enc(saved.id)}`, body) : api("POST", "/departments", body)));
  return saved;
}

export function saveBranch(row: Omit<Location, "id" | "organization_id"> & { id?: string }): Location {
  const old = db.locations.find((l) => l.id === row.id);
  // The office position is set on Punch rules; keep it when the branch details change here.
  const saved: Location = { latitude: old?.latitude ?? null, longitude: old?.longitude ?? null, geofence_radius_m: old?.geofence_radius_m ?? null, ...row, id: row.id ?? uid("loc"), organization_id: ORG_ID, name: row.name.trim() };
  const exists = db.locations.some((l) => l.id === saved.id);
  const body = pick(saved, ["name", "city", "country_code", "timezone", "is_remote", "ph_region", "wage_category"]);
  commit({ ...db, locations: exists ? db.locations.map((l) => (l.id === saved.id ? saved : l)) : [...db.locations, saved] },
    () => (exists ? api("PATCH", `/branches/${enc(saved.id)}`, body) : api("POST", "/branches", body)));
  return saved;
}

export function saveClient(row: Pick<Client, "name" | "code" | "industry"> & { id?: string }): Client {
  const existing = db.clients.find((c) => c.id === row.id);
  const saved: Client = { id: row.id ?? uid("cl"), organization_id: ORG_ID, name: row.name.trim(), code: row.code.trim().toUpperCase(), industry: row.industry, archived_at: existing?.archived_at ?? null };
  const body = { name: saved.name, code: saved.code, industry: saved.industry };
  commit({ ...db, clients: existing ? db.clients.map((c) => (c.id === saved.id ? saved : c)) : [...db.clients, saved] },
    () => (existing ? api("PATCH", `/clients/${enc(saved.id)}`, body) : api("POST", "/clients", body)));
  return saved;
}

/** Archiving a client takes everyone off it; past records keep the name. */
export function archiveClient(id: string, archived: boolean) {
  commit({
    ...db,
    clients: db.clients.map((c) => (c.id === id ? { ...c, archived_at: archived ? new Date().toISOString() : null } : c)),
    employees: archived ? db.employees.map((e) => (e.client_id === id ? { ...e, client_id: null } : e)) : db.employees,
  }, () => api("PATCH", `/clients/${enc(id)}`, { archived }));
}

/** Deletes a department or branch nobody is in. Returns why it can't, or null. */
export function deleteOrgUnit(kind: "department" | "branch", id: string): string | null {
  const field: OrgField = kind === "department" ? "department_id" : "location_id";
  const n = db.employees.filter((e) => e[field] === id).length;
  if (n) return `${n} ${n === 1 ? "person is" : "people are"} still assigned here, including former staff. Move them first.`;
  if (kind === "department") commit({ ...db, departments: db.departments.filter((d) => d.id !== id) }, () => api("DELETE", `/departments/${enc(id)}`));
  else commit({ ...db, locations: db.locations.filter((l) => l.id !== id) }, () => api("DELETE", `/branches/${enc(id)}`));
  return null;
}

/** Moves people into a department, branch or client (null takes them off a client). Department moves are logged as transfers. */
export function assignPeople(field: OrgField, value: string | null, employeeIds: string[]) {
  const ids = new Set(employeeIds);
  const moved = db.employees.filter((e) => ids.has(e.id) && e[field] !== value);
  const dept = field === "department_id" ? db.departments.find((d) => d.id === value) : undefined;
  commit({
    ...db,
    employees: db.employees.map((e) => (ids.has(e.id) ? { ...e, [field]: value } : e)),
    employment_events: dept
      ? [...db.employment_events, ...moved.map((e) => ({ id: uid("ev"), employee_id: e.id, effective_date: today(), kind: "transfer" as const, job_title: e.job_title, department_id: dept.id, note: `Moved to ${dept.name}` }))]
      : db.employment_events,
  }, () => {
    if (value) return api("POST", `/${field === "department_id" ? "departments" : field === "location_id" ? "branches" : "clients"}/${enc(value)}/members`, { employee_ids: employeeIds });
    // Off a client: each person comes off the client they're on.
    const byClient = new Map<string, string[]>();
    for (const e of db.employees) if (ids.has(e.id) && e.client_id) byClient.set(e.client_id, [...(byClient.get(e.client_id) ?? []), e.id]);
    return Promise.all([...byClient].map(([c, list]) => api("DELETE", `/clients/${enc(c)}/members`, { employee_ids: list })));
  });
}

export { peopleIn };

// ---- Schedule ------------------------------------------------------------------------

/** Assigns shifts (or rest days). All or nothing: any error and nothing is saved. Pending leave comes back as warnings. */
export function assignSchedule(entries: AssignmentInput[], byId: string) {
  const { errors, warnings } = checkAssignments(db, entries, today());
  if (Object.keys(errors).length) return { errors, warnings, saved: 0 };
  const rows = toAssignments(ORG_ID, entries, byId, new Date().toISOString());
  const keys = new Set(rows.map((r) => r.id));
  commit({ ...db, shift_assignments: [...db.shift_assignments.filter((a) => !keys.has(a.id)), ...rows] },
    () => api("PUT", "/schedule", { entries: entries.map((x) => ({ employee_id: x.employee_id, date: x.work_date, shift_code_id: x.shift_code_id, covers_employee_id: x.covers_employee_id ?? null, note: x.note ?? null })) }));
  return { errors, warnings, saved: rows.length };
}

/** Puts days back on the person's default shift. Locked days are skipped. */
export function resetSchedule(cells: { employee_id: string; work_date: string }[]) {
  const ok = new Set(cells.filter((c) => {
    const e = db.employees.find((x) => x.id === c.employee_id);
    return e && !lockReason(db, e, c.work_date, today());
  }).map((c) => assignmentId(c.employee_id, c.work_date)));
  const sent = cells.filter((c) => ok.has(assignmentId(c.employee_id, c.work_date))).map((c) => ({ employee_id: c.employee_id, date: c.work_date }));
  commit({ ...db, shift_assignments: db.shift_assignments.filter((a) => !ok.has(a.id)) }, sent.length ? () => api("DELETE", "/schedule", { entries: sent }) : async () => null);
  return ok.size;
}

// ---- Rotations, default rest days, holidays -----------------------------------------------

/** Adds a rotation. Returns errors by field, or the new rotation. */
export function addShiftPattern(x: PatternInput, byId: string): { errors: Record<string, string>; pattern?: ShiftPattern } {
  const errors = validatePattern(db, x);
  if (Object.keys(errors).length) return { errors };
  const row = newPattern(ORG_ID, x, uid("pat"), byId, new Date().toISOString());
  commit({ ...db, shift_patterns: [...db.shift_patterns, row] }, () => api("POST", "/shift-patterns", { name: row.name, days: row.days }));
  return { errors: {}, pattern: row };
}

export function updateShiftPattern(id: string, patch: Partial<PatternInput> & { archived?: boolean }): Record<string, string> {
  const old = db.shift_patterns.find((p) => p.id === id);
  if (!old) return { name: "Not found." };
  const next = { name: patch.name ?? old.name, days: patch.days ?? old.days };
  if (patch.name !== undefined || patch.days !== undefined || patch.archived === false) {
    const errors = validatePattern(db, next, id);
    if (Object.keys(errors).length) return errors;
  }
  const row: ShiftPattern = { ...old, name: next.name.trim(), days: next.days, archived_at: patch.archived === undefined ? old.archived_at : patch.archived ? new Date().toISOString() : null };
  commit({ ...db, shift_patterns: db.shift_patterns.map((p) => (p.id === id ? row : p)) }, () => api("PATCH", `/shift-patterns/${encodeURIComponent(id)}`, patch));
  return {};
}

/** Schedules people on a rotation. Days that can't be scheduled are skipped; the plan says which and why. */
export function applyShiftPattern(id: string, x: ApplyInput, byId: string) {
  const p = db.shift_patterns.find((r) => r.id === id);
  if (!p) return { errors: { pattern: "Not found." }, entries: [], skipped: [], warnings: {} };
  const plan = planPattern(db, p, x, today());
  if (Object.keys(plan.errors).length || !plan.entries.length) return plan;
  const rows = toAssignments(ORG_ID, plan.entries, byId, new Date().toISOString());
  const keys = new Set(rows.map((r) => r.id));
  commit({ ...db, shift_assignments: [...db.shift_assignments.filter((a) => !keys.has(a.id)), ...rows] },
    () => api("POST", `/shift-patterns/${encodeURIComponent(id)}/apply`, { ...x }));
  return plan;
}

/** Sets default rest days for people (null: Saturday and Sunday). */
export function setRestDays(employeeIds: string[], days: number[] | null): string | null {
  const why = validateRestDays(days);
  if (why) return why;
  const ids = new Set(employeeIds);
  const rest_days = normalizeRestDays(days);
  commit({ ...db, employees: db.employees.map((e) => (ids.has(e.id) ? { ...e, rest_days } : e)) },
    () => api("PUT", "/schedule/rest-days", { employee_ids: [...ids], rest_days }));
  return null;
}

/** Checks a CSV without saving anything (docs/imports.md). */
export const previewImport = (text: string): ImportPlan => planImport(db, text, TODAY);

/** Saves the good rows of a CSV. Rows with errors are skipped. Returns the counts, or the file's problems. */
export function importEmployees(text: string): { summary: ReturnType<typeof importSummary> } | { error: string } {
  const plan = planImport(db, text, TODAY);
  if (plan.fileErrors.length) return { error: plan.fileErrors.join(" ") };
  const summary = importSummary(plan);
  if (!summary.create && !summary.update) return { summary };
  const cs = changesetFor(db, plan, { orgId: ORG_ID, newId: uid, today: TODAY });
  commit(applyChangeset(db, cs), () => api("POST", "/imports/employees", { csv: text, dry_run: false }));
  return { summary };
}

export function addHoliday(x: HolidayInput): Record<string, string> {
  const clean = cleanHoliday(x);
  const errors = validateHoliday(db, clean);
  if (Object.keys(errors).length) return errors;
  const row: Holiday = { id: uid("hol"), ...clean };
  commit({ ...db, holidays: [...db.holidays, row].sort((a, b) => a.date.localeCompare(b.date)) }, () => api("POST", "/holidays", clean));
  return {};
}

export function updateHoliday(id: string, x: HolidayInput): Record<string, string> {
  const clean = cleanHoliday(x);
  const errors = validateHoliday(db, clean, id);
  if (Object.keys(errors).length) return errors;
  commit({ ...db, holidays: db.holidays.map((h) => (h.id === id ? { ...h, ...clean } : h)).sort((a, b) => a.date.localeCompare(b.date)) },
    () => api("PATCH", `/holidays/${encodeURIComponent(id)}`, clean));
  return {};
}

export function removeHoliday(id: string): string | null {
  const h = db.holidays.find((x) => x.id === id);
  if (!h) return "Not found.";
  const why = holidayRemoveError(db, h);
  if (why) return why;
  commit({ ...db, holidays: db.holidays.filter((x) => x.id !== id) }, () => api("DELETE", `/holidays/${encodeURIComponent(id)}`));
  return null;
}

export function updateApprovalSettings(patch: Partial<ApprovalSettings>) {
  const next = { ...db.approval_settings, ...patch };
  commit({ ...db, approval_settings: next }, () => api("PATCH", "/approval-settings", { approver_roles: next.approver_roles }));
}

export function updateScheduleSettings(patch: Partial<ScheduleSettings>) {
  commit({ ...db, schedule_settings: { ...db.schedule_settings, ...patch } }, () => api("PATCH", "/schedule/settings", patch));
}

// ---- Notifications -------------------------------------------------------------------

export function markNotificationsRead(recipientId: string, ids?: string[]) {
  const at = new Date().toISOString();
  commit({ ...db, notifications: db.notifications.map((n) => (n.recipient_id === recipientId && !n.read_at && (!ids || ids.includes(n.id)) ? { ...n, read_at: at } : n)) },
    () => api("POST", "/notifications/read", ids ? { ids } : {}));
}

// ---- Loans (lib/loans.ts) ------------------------------------------------------------

export function saveLoan(input: LoanInput, byId: string): { errors: Record<string, string>; loan?: Loan } {
  const errors = validateLoan(db, input);
  if (Object.keys(errors).length) return { errors };
  const loan = buildLoan(input, uid("ln"), ORG_ID, byId, new Date().toISOString());
  commit({ ...db, loans: [...db.loans, loan] }, () => api("POST", "/loans", input));
  return { errors, loan };
}

export function requestLoan(employeeId: string, input: LoanRequestInput): { errors: Record<string, string>; loan?: Loan } {
  const emp = db.employees.find((e) => e.id === employeeId)!;
  const errors = validateLoanRequest(db, emp, input, today());
  if (Object.keys(errors).length) return { errors };
  const loan = buildRequest(input, emp, uid("ln"), ORG_ID, new Date().toISOString(), today());
  commit({ ...db, loans: [...db.loans, loan] }, () => api("POST", "/loan-requests", input));
  return { errors, loan };
}

export function decideLoan(id: string, deciderId: string, input: DecisionInput): Record<string, string> {
  const loan = db.loans.find((l) => l.id === id)!;
  const errors = validateDecision(loan, input.approve, input, deciderId);
  if (Object.keys(errors).length) return errors;
  const next = decidedLoan(loan, input, deciderId, new Date().toISOString());
  commit({ ...db, loans: db.loans.map((l) => (l.id === id ? next : l)) }, () => api("POST", `/loans/${encodeURIComponent(id)}/decision`, input));
  return {};
}

export function cancelLoanRequest(id: string) {
  commit({ ...db, loans: db.loans.map((l) => (l.id === id && l.status === "requested" ? { ...l, status: "cancelled" as const } : l)) },
    () => api("POST", `/loans/${encodeURIComponent(id)}/cancel`));
}

export function updateLoan(id: string, patch: LoanPatch): Record<string, string> {
  const loan = db.loans.find((l) => l.id === id)!;
  const errors = validateLoanPatch(loan, patch);
  if (Object.keys(errors).length) return errors;
  commit({ ...db, loans: db.loans.map((l) => (l.id === id ? patchedLoan(l, patch) : l)) }, () => api("PATCH", `/loans/${encodeURIComponent(id)}`, patch));
  return {};
}

export function recordLoanPayment(loanId: string, input: Pick<LoanPayment, "amount" | "paid_on" | "method" | "note">, byId: string): Record<string, string> {
  const loan = db.loans.find((l) => l.id === loanId)!;
  const errors = validatePayment(db, loan, input, today());
  if (Object.keys(errors).length) return errors;
  const row: LoanPayment = { id: uid("lp"), loan_id: loanId, employee_id: loan.employee_id, paid_on: input.paid_on, amount: Math.round(input.amount * 100) / 100, method: input.method, note: input.note?.trim() || null, recorded_by: byId, recorded_at: new Date().toISOString() };
  commit({ ...db, loan_payments: [...db.loan_payments, row] }, () => api("POST", `/loans/${encodeURIComponent(loanId)}/payments`, { amount: input.amount, paid_on: input.paid_on, method: input.method, note: input.note ?? null }));
  return {};
}

export function updateLoanSettings(patch: Partial<LoanSettings>) {
  commit({ ...db, loan_settings: { ...db.loan_settings, ...patch } }, () => api("PATCH", "/loan-settings", patch));
}

// ---- Documents: the 201 file (lib/documents.ts) -------------------------------------

/** Adds a document. Signed in, `file` is uploaded to private storage first and the server checks it (docs/documents.md). */
export function addDocument(ownerId: string, uploaderId: string, input: NewDocumentInput, file?: Blob): Record<string, string> {
  const owner = db.employees.find((e) => e.id === ownerId)!;
  const uploader = db.employees.find((e) => e.id === uploaderId)!;
  const errors = validateDocument(db, owner, uploader, input);
  if (Object.keys(errors).length) return errors;
  const doc = buildDocument(db, owner, uploader, input, uid("doc"), ORG_ID, new Date().toISOString());
  const patch = probationPatch({ ...db, employee_documents: [...db.employee_documents, doc] }, doc);
  if (boot.signedIn && !file) return { name: "Choose a file." };
  const { type_id, name, issued_on, expires_on, reference_no, category } = input;
  commit({ ...db, employee_documents: [...db.employee_documents, doc], employees: patch ? db.employees.map((e) => (e.id === ownerId ? { ...e, ...patch } : e)) : db.employees }, async () => {
    const upload_id = await uploadDocument(ownerId, name, file!);
    await api("POST", `/employees/${encodeURIComponent(ownerId)}/documents`, { upload_id, type_id, name, issued_on: issued_on ?? null, expires_on: expires_on ?? null, reference_no: reference_no ?? null, ...(category ? { category } : {}) });
  });
  return {};
}

export function reviewDocument(id: string, reviewerId: string, input: ReviewInput): Record<string, string> {
  const doc = db.employee_documents.find((d) => d.id === id)!;
  const errors = validateReview(doc, reviewerId, input);
  if (Object.keys(errors).length) return errors;
  const nowIso = new Date().toISOString();
  const r = reviewed(db, doc, reviewerId, input, nowIso);
  commit({
    ...db,
    employee_documents: db.employee_documents.map((d) => (d.id === id ? r.doc : d)),
    employees: r.employeePatch ? db.employees.map((e) => (e.id === doc.employee_id ? { ...e, ...r.employeePatch } : e)) : db.employees,
    notifications: input.verify ? db.notifications : [returnedNotice(db, r.doc, nowIso, uid("ntf"), ORG_ID), ...db.notifications],
  }, () => api("POST", `/documents/${encodeURIComponent(id)}/review`, { verify: input.verify, note: input.note ?? null, issued_on: input.issued_on ?? null, expires_on: input.expires_on ?? null }));
  return {};
}

export function saveDocumentType(row: Omit<DocumentType, "id" | "organization_id"> & { id?: string }): Record<string, string> {
  const errors = validateType(row);
  if (Object.keys(errors).length) return errors;
  const saved: DocumentType = { ...row, id: row.id ?? uid("dt"), organization_id: ORG_ID, name: row.name.trim() };
  const { id: _id, organization_id: _org, ...body } = saved;
  const exists = db.document_types.some((t) => t.id === saved.id);
  commit({ ...db, document_types: exists ? db.document_types.map((t) => (t.id === saved.id ? saved : t)) : [...db.document_types, saved] },
    () => (exists ? api("PATCH", `/document-types/${encodeURIComponent(saved.id)}`, body) : api("POST", "/document-types", body)));
  return {};
}

// ---- Discipline (docs/discipline.md) ------------------------------------------------------

/** Now, on the prototype's fixed date. */
const caseNow = () => (boot.signedIn ? clock().toISOString() : `${today()}${new Date().toISOString().slice(10)}`);
const caseById = (id: string) => db.disciplinary_cases.find((c) => c.id === id)!;
const withCase = (c: DisciplinaryCase, extra: Partial<Database>, save: Save) =>
  commit({ ...db, disciplinary_cases: db.disciplinary_cases.map((x) => (x.id === c.id ? c : x)), ...extra }, save);

export function reportIncident(reporterId: string, input: ReportInput): Record<string, string> & { id?: string } {
  const reporter = db.employees.find((e) => e.id === reporterId)!;
  const errors = validateReport(db, reporter, input, today());
  if (Object.keys(errors).length) return errors;
  const c = buildCase(input, reporterId, uid("case"), ORG_ID, caseNow());
  commit({ ...db, disciplinary_cases: [...db.disciplinary_cases, c] }, () => api("POST", "/cases", pick(input, ["employee_id", "offense_type_id", "incident_date", "description", "witnesses"])));
  return {};
}

export function issueNoticeToExplain(id: string, actorId: string, input: NteInput): Record<string, string> {
  const c = caseById(id);
  const errors = validateNte(c, actorId, input, today());
  if (Object.keys(errors).length) return errors;
  const now = caseNow();
  const next = issuedNte(db, c, actorId, input, now);
  withCase(next, { notifications: [nteNotice(db, next, now, uid("ntf"), ORG_ID), ...db.notifications] }, () => api("POST", `/cases/${enc(id)}/nte`, pick(input, ["nte_text", "explanation_due"])));
  return {};
}

export function extendExplanation(id: string, actorId: string, due: string): Record<string, string> {
  const c = caseById(id);
  const errors = validateExtend(c, actorId, due, today());
  if (Object.keys(errors).length) return errors;
  const next = { ...c, explanation_due: due };
  withCase(next, { notifications: [{ ...nteNotice(db, next, caseNow(), uid("ntf"), ORG_ID), title: "More time to explain" }, ...db.notifications] }, () => api("POST", `/cases/${enc(id)}/extend`, { explanation_due: due }));
  return {};
}

export function submitExplanation(id: string, actorId: string, input: ExplanationInput): Record<string, string> {
  const c = caseById(id);
  const actor = db.employees.find((e) => e.id === actorId)!;
  const errors = validateExplanation(c, actor, input, today());
  if (Object.keys(errors).length) return errors;
  const now = caseNow();
  const next = explainedCase(c, actorId, input, now);
  withCase(next, { notifications: actorId === c.employee_id && c.nte_issued_by ? [explainedNotice(db, next, now, uid("ntf"), ORG_ID), ...db.notifications] : db.notifications },
    () => api("POST", `/cases/${enc(id)}/explanation`, pick(input, ["explanation", "hearing_requested"])));
  return {};
}

export function saveHearing(id: string, actorId: string, input: HearingInput): Record<string, string> {
  const c = caseById(id);
  const now = caseNow();
  const errors = validateHearing(c, actorId, input, today(), now);
  if (Object.keys(errors).length) return errors;
  const next = heardCase(c, input);
  withCase(next, { notifications: input.held ? db.notifications : [hearingNotice(db, next, now, uid("ntf"), ORG_ID), ...db.notifications] },
    () => api("POST", `/cases/${enc(id)}/hearing`, pick(input, ["hearing_at", "hearing_place", "held", "notes"])));
  return {};
}

export function startPreventiveSuspension(id: string, actorId: string, input: PreventiveInput): Record<string, string> {
  const c = caseById(id);
  const errors = validatePreventive(c, actorId, input, today());
  if (Object.keys(errors).length) return errors;
  withCase(preventiveCase(c, input), {}, () => api("POST", `/cases/${enc(id)}/preventive-suspension`, pick(input, ["start", "days", "reason"])));
  return {};
}

export function decideCase(id: string, actorId: string, input: CaseDecisionInput): Record<string, string> {
  const c = caseById(id);
  const errors = validateCaseDecision(db, c, actorId, input, today());
  if (Object.keys(errors).length) return errors;
  const now = caseNow();
  const r = decidedCase(db, c, actorId, input, now);
  const e = db.employees.find((x) => x.id === c.employee_id)!;
  withCase(r.case, {
    notifications: [decisionNotice(db, r.case, now, uid("ntf"), ORG_ID), ...db.notifications],
    employees: r.employeePatch ? db.employees.map((x) => (x.id === e.id ? { ...x, ...r.employeePatch } : x)) : db.employees,
    employment_events: r.employeePatch
      ? [...db.employment_events, { id: `ev-${e.id}-sep-${r.case.effective_date}`, employee_id: e.id, effective_date: r.case.effective_date!, kind: "separated" as const, job_title: e.job_title, department_id: e.department_id, note: "Dismissed for just cause" }]
      : db.employment_events,
  }, () => api("POST", `/cases/${enc(id)}/decision`, pick(input, ["finding", "penalty", "suspension_start", "reasons", "effective_date"])));
  return {};
}

export function dropCase(id: string, actorId: string, reason: string): Record<string, string> {
  const c = caseById(id);
  const errors = validateDrop(c, actorId, reason, today());
  if (Object.keys(errors).length) return errors;
  withCase(droppedCase(c, reason, caseNow()), {}, () => api("POST", `/cases/${enc(id)}/drop`, { reason }));
  return {};
}

export function saveOffenseType(row: Omit<OffenseType, "id" | "organization_id"> & { id?: string }): Record<string, string> {
  const errors = validateOffense(db, row);
  if (Object.keys(errors).length) return errors;
  const saved: OffenseType = { ...row, id: row.id ?? uid("of"), organization_id: ORG_ID, code: row.code.trim(), name: row.name.trim() };
  const exists = db.offense_types.some((t) => t.id === saved.id);
  const body = pick(saved, ["code", "name", "category", "gravity", "just_cause", "ladder", "reset_months", "description", "active"]);
  commit({ ...db, offense_types: exists ? db.offense_types.map((t) => (t.id === saved.id ? saved : t)) : [...db.offense_types, saved] },
    () => (exists ? api("PATCH", `/offense-types/${enc(saved.id)}`, body) : api("POST", "/offense-types", body)));
  return {};
}

// ---- Performance (docs/performance.md) ------------------------------------------------------

const reviewById = (id: string) => db.performance_reviews.find((r) => r.id === id)!;
const withReview = (r: PerformanceReview, extra: Partial<Database>, save: Save) =>
  commit({ ...db, performance_reviews: db.performance_reviews.map((x) => (x.id === r.id ? r : x)), ...extra }, save);

export function saveCycle(input: CycleInput & { id?: string }): Record<string, string> {
  const errors = validateCycle(input);
  if (Object.keys(errors).length) return errors;
  const old = db.review_cycles.find((c) => c.id === input.id);
  const row: ReviewCycle = { ...(old ?? { status: "draft" as const, launched_at: null, closed_at: null }), ...input, id: input.id ?? uid("cyc"), organization_id: ORG_ID, name: input.name.trim() };
  const body = pick(input, ["name", "period_start", "period_end", "self_due", "manager_due", "goal_weight"]);
  commit({ ...db, review_cycles: old ? db.review_cycles.map((c) => (c.id === row.id ? row : c)) : [...db.review_cycles, row] },
    () => (old ? api("PATCH", `/review-cycles/${enc(old.id)}`, body) : api("POST", "/review-cycles", body)));
  return {};
}

export function launchCycle(id: string): number {
  const c = db.review_cycles.find((x) => x.id === id)!;
  const now = caseNow();
  const open = { ...c, status: "open" as const, launched_at: c.launched_at ?? now };
  const made = launchReviews(db, open, today(), now, () => uid("rv"), ORG_ID);
  commit({ ...db, review_cycles: db.review_cycles.map((x) => (x.id === id ? open : x)), performance_reviews: [...db.performance_reviews, ...made] },
    () => api("POST", `/review-cycles/${enc(id)}/launch`));
  return made.length;
}

export function closeCycle(id: string) {
  commit({ ...db, review_cycles: db.review_cycles.map((x) => (x.id === id ? { ...x, status: "closed" as const, closed_at: caseNow() } : x)) },
    () => api("POST", `/review-cycles/${enc(id)}/close`));
}

export function saveCompetency(row: Omit<Competency, "id" | "organization_id"> & { id?: string }): Record<string, string> {
  if (!row.name.trim()) return { name: "Name it." };
  const saved: Competency = { ...row, id: row.id ?? uid("cp"), organization_id: ORG_ID, name: row.name.trim() };
  const exists = db.competencies.some((c) => c.id === saved.id);
  const body = pick(saved, ["kind", "name", "description", "active"]);
  commit({ ...db, competencies: exists ? db.competencies.map((c) => (c.id === saved.id ? saved : c)) : [...db.competencies, saved] },
    () => (exists ? api("PATCH", `/competencies/${enc(saved.id)}`, body) : api("POST", "/competencies", body)));
  return {};
}

export function saveGoal(actorId: string, input: GoalInput & { id?: string }): Record<string, string> {
  const actor = db.employees.find((e) => e.id === actorId)!;
  const errors = validateGoal(db, actor, input, input.id);
  if (Object.keys(errors).length) return errors;
  const old = db.goals.find((g) => g.id === input.id);
  const row: Goal = {
    ...(old ?? { created_by: actorId, created_at: caseNow() }), id: input.id ?? uid("goal"), organization_id: ORG_ID, employee_id: input.employee_id, cycle_id: input.cycle_id,
    title: input.title.trim(), description: input.description?.trim() || null, weight: input.weight, due_date: input.due_date || null, progress: input.progress ?? old?.progress ?? 0,
    status: input.status ?? old?.status ?? "active",
  } as Goal;
  commit({ ...db, goals: old ? db.goals.map((g) => (g.id === row.id ? row : g)) : [...db.goals, row] }, () => (old
    ? api("PATCH", `/goals/${enc(old.id)}`, pick(input, ["title", "description", "weight", "due_date", "progress", "status"]))
    : api("POST", "/goals", pick(input, ["employee_id", "cycle_id", "title", "description", "weight", "due_date", "progress", "status"]))));
  return {};
}

export function startProbationReview(actorId: string, employeeId: string, kind: ReviewKind): Record<string, string> & { id?: string } {
  const actor = db.employees.find((e) => e.id === actorId)!;
  const errors = validateStartProbation(db, actor, employeeId, kind, today());
  if (Object.keys(errors).length) return errors;
  const r = probationReview(db, db.employees.find((e) => e.id === employeeId)!, kind, uid("rv"), ORG_ID, caseNow());
  commit({ ...db, performance_reviews: [...db.performance_reviews, r] }, () => api("POST", "/reviews", { employee_id: employeeId, kind }));
  return { id: r.id };
}

export function submitSelfReview(id: string, actorId: string, input: SelfInput): Record<string, string> {
  const r = reviewById(id);
  const errors = validateSelf(db, r, actorId, input);
  if (Object.keys(errors).length) return errors;
  withReview(selfReviewed(r, input, caseNow()), {}, () => api("POST", `/reviews/${enc(id)}/self`, pick(input, ["ratings", "comment"])));
  return {};
}

export function submitManagerReview(id: string, actorId: string, input: ManagerInput): Record<string, string> {
  const r = reviewById(id);
  const errors = validateManager(db, r, db.employees.find((e) => e.id === actorId)!, input, today());
  if (Object.keys(errors).length) return errors;
  withReview(managerReviewed(db, r, input, caseNow()), {}, () => api("POST", `/reviews/${enc(id)}/manager`, pick(input, ["ratings", "strengths", "improvements", "recommendation"])));
  return {};
}

export function shareReview(id: string, actorId: string): Record<string, string> {
  const r = reviewById(id);
  const errors = validateShare(db, r, db.employees.find((e) => e.id === actorId)!);
  if (Object.keys(errors).length) return errors;
  withReview({ ...r, status: "shared", shared_at: caseNow() }, {}, () => api("POST", `/reviews/${enc(id)}/share`));
  return {};
}

export function acknowledgeReview(id: string, actorId: string, comment: string): Record<string, string> {
  const r = reviewById(id);
  const errors = validateAcknowledge(r, actorId);
  if (Object.keys(errors).length) return errors;
  withReview({ ...r, status: "acknowledged", acknowledged_at: caseNow(), employee_comment: comment.trim() || null }, {}, () => api("POST", `/reviews/${enc(id)}/acknowledge`, { comment: comment.trim() || null }));
  return {};
}

export function decideProbation(id: string, actorId: string, input: ProbationDecisionInput): Record<string, string> {
  const r = reviewById(id);
  const errors = validateProbationDecision(db, r, db.employees.find((e) => e.id === actorId)!, input, today());
  if (Object.keys(errors).length) return errors;
  const d = probationDecided(db, r, actorId, input, caseNow());
  const e = db.employees.find((x) => x.id === r.employee_id)!;
  withReview(d.review, {
    employees: db.employees.map((x) => (x.id === e.id ? { ...x, ...d.employeePatch } : x)),
    employment_events: [...db.employment_events, input.decision === "regularized"
      ? { id: `ev-${e.id}-reg-${input.date}`, employee_id: e.id, effective_date: input.date, kind: "regularized" as const, job_title: e.job_title, department_id: e.department_id, note: "Regularized after the final probation evaluation" }
      : { id: `ev-${e.id}-sep-${input.date}`, employee_id: e.id, effective_date: input.date, kind: "separated" as const, job_title: e.job_title, department_id: e.department_id, note: "Didn't meet the standards for regularization" }],
  }, () => api("POST", `/reviews/${enc(id)}/probation-decision`, pick(input, ["decision", "date"])));
  return {};
}

// ---- Recruitment (docs/recruitment.md) ------------------------------------------------------

const actorById = (id: string) => db.employees.find((e) => e.id === id)!;
const appById = (id: string) => db.applications.find((a) => a.id === id)!;
const withApp = (a: (typeof db.applications)[number], extra: Partial<Database>, save: Save) =>
  commit({ ...db, applications: db.applications.map((x) => (x.id === a.id ? a : x)), ...extra }, save);
const failed = (e: Record<string, string>) => Object.keys(e).length > 0;

const OPENING_FIELDS: (keyof OpeningInput)[] = ["title", "department_id", "location_id", "client_id", "hiring_manager_id", "headcount", "employment_type", "salary_min", "salary_max", "description", "target_start"];

/** Create (HR: open; a manager: requested) or edit an opening. */
export function saveOpening(actorId: string, input: OpeningInput & { id?: string }): Record<string, string> & { id?: string } {
  const actor = actorById(actorId);
  const old = db.job_openings.find((o) => o.id === input.id);
  const errors = { ...validateOpening(db, input), ...(old ? (["admin", "hr"].includes(actor.role) ? {} : { body: "Admin or HR edits openings." }) : validateRequester(db, actor, input)) };
  if (failed(errors)) return errors;
  if (old) {
    const { id: _id, ...rest } = input;
    commit({ ...db, job_openings: db.job_openings.map((o) => (o.id === old.id ? { ...o, ...rest, title: rest.title.trim(), description: rest.description.trim() } : o)) },
      () => api("PATCH", `/openings/${enc(old.id)}`, pick(input, OPENING_FIELDS)));
    return { id: old.id };
  }
  const row = buildOpening(input, actor, uid("op"), ORG_ID, caseNow());
  commit({ ...db, job_openings: [...db.job_openings, row] }, () => api("POST", "/openings", pick(input, OPENING_FIELDS)));
  return { id: row.id };
}

export function setOpeningStatus(actorId: string, id: string, status: "open" | "on_hold" | "closed"): Record<string, string> {
  const o = db.job_openings.find((x) => x.id === id)!;
  const errors = validateOpeningStatus(db, actorById(actorId), o, status);
  if (failed(errors)) return errors;
  const now = caseNow();
  commit({ ...db, job_openings: db.job_openings.map((x) => (x.id === id ? { ...x, status, opened_at: x.opened_at ?? (status === "open" ? now : null), closed_at: status === "closed" ? now : null } : x)) },
    () => (o.status === "requested" && status === "open" ? api("POST", `/openings/${enc(id)}/approve`) : api("PATCH", `/openings/${enc(id)}`, { status })));
  return {};
}

export function addApplicant(actorId: string, openingId: string, input: CandidateInput): Record<string, string> & { id?: string } {
  const errors = validateApplication(db, actorById(actorId), openingId, input);
  if (failed(errors)) return errors;
  const fields = pick(input, ["first_name", "last_name", "email", "phone", "resume_name", "notes", "consent_future"]);
  const existing = input.source === "referral" ? openApplication(db, openingId, input.email) : undefined;
  if (existing) {
    // Already applied: the referral is noted on their application, and the referrer hears the same thanks (audit M4).
    commit({ ...db, applications: db.applications.map((a) => (a.id === existing.id ? withReferral(a, actorId, caseNow()) : a)) },
      () => api("POST", "/referrals", { opening_id: openingId, ...fields }));
    return {};
  }
  const { candidate, application, isNew } = buildApplication(db, openingId, input, actorId, { candidate: uid("cand"), application: uid("app") }, ORG_ID, caseNow());
  commit({ ...db, candidates: isNew ? [...db.candidates, candidate] : db.candidates.map((c) => (c.id === candidate.id ? candidate : c)), applications: [...db.applications, application] },
    () => (input.source === "referral" ? api("POST", "/referrals", { opening_id: openingId, ...fields }) : api("POST", "/applications", { opening_id: openingId, source: input.source, ...fields })));
  return { id: application.id };
}

export function referCandidate(actorId: string, openingId: string, input: Omit<CandidateInput, "source" | "referred_by">): Record<string, string> {
  return addApplicant(actorId, openingId, { ...input, source: "referral", referred_by: actorId });
}

export function moveApplication(actorId: string, id: string, input: StageInput): Record<string, string> {
  const a = appById(id);
  const errors = validateStage(db, actorById(actorId), a, input);
  if (failed(errors)) return errors;
  withApp(movedApplication(a, input, actorId, caseNow()), {}, () => api("POST", `/applications/${enc(id)}/stage`, pick(input, ["stage", "note"])));
  return {};
}

export function scheduleInterview(actorId: string, id: string, input: InterviewInput): Record<string, string> {
  const a = appById(id);
  const errors = validateInterview(db, actorById(actorId), a, input, caseNow());
  if (failed(errors)) return errors;
  const moved = a.stage === "interview" ? a : movedApplication(a, { stage: "interview" }, actorId, caseNow());
  withApp(moved, { interviews: [...db.interviews, buildInterview(a, input, uid("iv"), ORG_ID)] }, () => api("POST", `/applications/${enc(id)}/interviews`, pick(input, ["kind", "at", "place", "interviewer_id"])));
  return {};
}

export function submitFeedback(actorId: string, interviewId: string, input: FeedbackInput): Record<string, string> {
  const i = db.interviews.find((x) => x.id === interviewId)!;
  const errors = validateFeedback(i, actorId, input, caseNow());
  if (failed(errors)) return errors;
  commit({ ...db, interviews: db.interviews.map((x) => (x.id === i.id ? { ...x, rating: input.rating, recommendation: input.recommendation, notes: input.notes.trim(), submitted_at: caseNow() } : x)) },
    () => api("POST", `/interviews/${enc(interviewId)}/feedback`, pick(input, ["rating", "recommendation", "notes"])));
  return {};
}

export function makeOffer(actorId: string, id: string, input: OfferInput): Record<string, string> {
  const a = appById(id);
  const errors = validateOffer(db, actorById(actorId), a, input, today());
  if (failed(errors)) return errors;
  withApp(offeredApplication(a, input, actorId, caseNow()), {}, () => api("POST", `/applications/${enc(id)}/offer`, pick(input, ["salary", "start_date", "expires"])));
  return {};
}

export function recordOfferResponse(actorId: string, id: string, accepted: boolean): Record<string, string> {
  const a = appById(id);
  const errors = validateOfferResponse(actorById(actorId), a, accepted, today());
  if (failed(errors)) return errors;
  withApp(respondedApplication(a, accepted, actorId, caseNow()), {}, () => api("POST", `/applications/${enc(id)}/offer-response`, { accepted }));
  return {};
}

/** Creates the employee and their onboarding, links the application, and fills the opening at headcount. */
export function hireApplicant(actorId: string, id: string): Record<string, string> & { employee_id?: string } {
  const a = appById(id);
  const errors = validateHire(db, actorById(actorId), a);
  if (failed(errors)) return errors;
  const { employee, next } = employeeRows(hireInput(db, a));
  const now = caseNow();
  const hired = hiredApplication(a, employee.id, actorId, now);
  const apps = next.applications.map((x) => (x.id === a.id ? hired : x));
  const o = next.job_openings.find((x) => x.id === a.opening_id)!;
  const filled = openingAfterHire({ ...next, applications: apps }, o, now);
  commit({
    ...next, applications: apps, job_openings: filled ? next.job_openings.map((x) => (x.id === o.id ? filled : x)) : next.job_openings,
    compensation: [...next.compensation, hireCompensation(next, a, employee.id, uid("comp"))],
  }, () => api("POST", `/applications/${enc(id)}/hire`));
  return { employee_id: employee.id };
}

/** RA 10173: anonymize candidates past retention. Returns how many. */
export function anonymizeCandidates(): number {
  const due = retentionDue(db, today());
  if (!due.length) return 0;
  const ids = new Set(due.map((c) => c.id));
  const apps = new Set(db.applications.filter((a) => ids.has(a.candidate_id)).map((a) => a.id));
  const now = caseNow();
  commit({
    ...db,
    candidates: db.candidates.map((c) => (ids.has(c.id) ? anonymized(c, now) : c)),
    interviews: db.interviews.map((i) => (apps.has(i.application_id) ? scrubbedInterview(i) : i)),
  }, () => api("POST", "/candidates/anonymize"));
  return due.length;
}

// ---- Benefits and claims (docs/benefits.md) -------------------------------------------------

export function saveHmoPlan(row: Omit<HmoPlan, "id" | "organization_id"> & { id?: string }): Record<string, string> {
  const e: Record<string, string> = {};
  if (!row.provider.trim()) e.provider = "The HMO.";
  if (!row.name.trim()) e.name = "The plan's name.";
  if (!(row.annual_limit > 0)) e.annual_limit = "The maximum benefit limit.";
  if (!(row.premium > 0)) e.premium = "The monthly premium per person.";
  if (!Number.isInteger(row.free_dependents) || row.free_dependents < 0) e.free_dependents = "0 or more.";
  if (Object.keys(e).length) return e;
  const saved: HmoPlan = { ...row, id: row.id ?? uid("hmo"), organization_id: ORG_ID, provider: row.provider.trim(), name: row.name.trim() };
  const exists = db.hmo_plans.some((p) => p.id === saved.id);
  const body = pick(saved, ["provider", "name", "room", "annual_limit", "premium", "free_dependents", "eligibility", "active"]);
  commit({ ...db, hmo_plans: exists ? db.hmo_plans.map((p) => (p.id === saved.id ? saved : p)) : [...db.hmo_plans, saved] },
    () => (exists ? api("PATCH", `/hmo-plans/${enc(saved.id)}`, body) : api("POST", "/hmo-plans", body)));
  return {};
}

/** Enroll, or change coverage: the current enrollment and its deduction end the day before. */
export function enrollHmo(actorId: string, input: EnrollmentInput): Record<string, string> {
  const errors = validateEnrollment(db, actorById(actorId), input);
  if (failed(errors)) return errors;
  const plan = db.hmo_plans.find((p) => p.id === input.plan_id)!;
  const now = caseNow();
  const item = enrollmentDeduction(plan, input, uid("pi"), actorId, now);
  const row = buildEnrollment(input, uid("hmo"), ORG_ID, actorId, now, item?.id ?? null);
  const before = addDaysIso(input.start_date, -1);
  const current = db.hmo_enrollments.find((x) => x.employee_id === input.employee_id && (!x.end_date || x.end_date >= input.start_date));
  commit({
    ...db,
    hmo_enrollments: [...db.hmo_enrollments.map((x) => (x.id === current?.id ? { ...x, end_date: before } : x)), row],
    pay_items: [...db.pay_items.map((p) => (p.id === current?.pay_item_id ? { ...p, end_date: before } : p)), ...(item ? [item] : [])],
  }, () => api("POST", "/hmo-enrollments", pick(input, ["employee_id", "plan_id", "start_date", "dependent_ids", "consent_ref"])));
  return {};
}

export function endHmo(actorId: string, id: string, date: string): Record<string, string> {
  const x = db.hmo_enrollments.find((r) => r.id === id)!;
  if (!["admin", "hr"].includes(actorById(actorId).role)) return { body: "Admin or HR ends coverage." };
  if (!date || date < x.start_date) return { date: "On or after the start of coverage." };
  commit({ ...db, hmo_enrollments: db.hmo_enrollments.map((r) => (r.id === id ? { ...r, end_date: date } : r)), pay_items: db.pay_items.map((p) => (p.id === x.pay_item_id ? { ...p, end_date: date } : p)) },
    () => api("POST", `/hmo-enrollments/${enc(id)}/end`, { end_date: date }));
  return {};
}

export function declareDependent(actorId: string, employeeId: string, input: DependentInput): Record<string, string> {
  const actor = actorById(actorId);
  if (actorId !== employeeId && !["admin", "hr"].includes(actor.role)) return { body: "Only you, admin and HR declare your dependents." };
  const errors = validateDependent(db, employeeId, input, today());
  if (failed(errors)) return errors;
  commit({ ...db, dependents: [...db.dependents, buildDependent(employeeId, input, uid("dep"), ORG_ID, caseNow(), actor)] },
    () => api("POST", "/dependents", { employee_id: employeeId, ...pick(input, ["first_name", "last_name", "relationship", "birth_date", "proof"]) }));
  return {};
}

export function decideDependent(actorId: string, id: string, approve: boolean, note: string | null): Record<string, string> {
  const d = db.dependents.find((x) => x.id === id)!;
  const errors = validateDependentDecision(actorById(actorId), d, approve, note);
  if (failed(errors)) return errors;
  commit({ ...db, dependents: db.dependents.map((x) => (x.id === id ? { ...x, status: approve ? "approved" as const : "returned" as const, note: approve ? null : note!.trim(), decided_by: actorId, decided_at: caseNow() } : x)) },
    () => api("POST", `/dependents/${enc(id)}/decision`, { approve, note }));
  return {};
}

export function saveClaimType(row: Omit<ClaimType, "id" | "organization_id"> & { id?: string }): Record<string, string> {
  const e: Record<string, string> = {};
  if (!row.name.trim()) e.name = "Name it.";
  if (row.limit_amount != null && !(row.limit_amount > 0)) e.limit_amount = "A peso amount, or no limit.";
  if (!Number.isInteger(row.file_within_days) || row.file_within_days < 1) e.file_within_days = "1 day or more.";
  if (Object.keys(e).length) return e;
  const saved: ClaimType = { ...row, id: row.id ?? uid("ct"), organization_id: ORG_ID, name: row.name.trim() };
  const exists = db.claim_types.some((t) => t.id === saved.id);
  const body = pick(saved, ["name", "description", "limit_amount", "limit_per", "receipt_required", "file_within_days", "eligibility", "active"]);
  commit({ ...db, claim_types: exists ? db.claim_types.map((t) => (t.id === saved.id ? saved : t)) : [...db.claim_types, saved] },
    () => (exists ? api("PATCH", `/claim-types/${enc(saved.id)}`, body) : api("POST", "/claim-types", body)));
  return {};
}

export function fileClaim(actorId: string, input: ClaimInput): Record<string, string> {
  const me = actorById(actorId);
  const errors = validateClaim(db, me, input, today());
  if (failed(errors)) return errors;
  commit({ ...db, claims: [...db.claims, buildClaim(me, input, uid("clm"), ORG_ID, caseNow())] },
    () => api("POST", "/claims", pick(input, ["type_id", "expense_date", "amount", "description", "receipt_no", "receipt_name"])));
  return {};
}

export function decideClaim(actorId: string, id: string, d: ClaimDecision): Record<string, string> {
  const c = db.claims.find((x) => x.id === id)!;
  const errors = validateClaimDecision(db, actorById(actorId), c, d);
  if (failed(errors)) return errors;
  const r = decidedClaim(db, c, d, actorId, caseNow(), today(), uid("pi"));
  commit({ ...db, claims: db.claims.map((x) => (x.id === id ? r.claim : x)), pay_items: r.payItem ? [...db.pay_items, r.payItem] : db.pay_items },
    () => api("POST", `/claims/${enc(id)}/decision`, pick(d, ["approve", "amount", "note"])));
  return {};
}

export function cancelClaim(actorId: string, id: string): Record<string, string> {
  const c = db.claims.find((x) => x.id === id)!;
  if (c.employee_id !== actorId) return { body: "Only the person who filed it cancels a claim." };
  if (c.status !== "submitted") return { body: "It's already decided." };
  commit({ ...db, claims: db.claims.map((x) => (x.id === id ? { ...x, status: "cancelled" as const, decided_at: caseNow() } : x)) },
    () => api("POST", `/claims/${enc(id)}/cancel`));
  return {};
}

// ---- Offboarding, clearance and COE (docs/offboarding.md) -------------------------------------

export function fileResignation(actorId: string, input: ResignationInput): Record<string, string> {
  const me = actorById(actorId);
  const errors = validateResignation(db, me, input, today());
  if (failed(errors)) return errors;
  commit({ ...db, resignations: [...db.resignations, buildResignation(me, input, uid("rsg"), ORG_ID, caseNow())] },
    () => api("POST", "/resignations", pick(input, ["letter_date", "proposed_last_day", "reason", "short_notice"])));
  return {};
}

export function withdrawResignation(actorId: string, id: string): Record<string, string> {
  const r = db.resignations.find((x) => x.id === id)!;
  const errors = validateWithdraw(actorById(actorId), r);
  if (failed(errors)) return errors;
  commit({ ...db, resignations: db.resignations.map((x) => (x.id === id ? { ...x, status: "withdrawn" as const, decided_by: actorId, decided_at: caseNow() } : x)) },
    () => api("POST", `/resignations/${enc(id)}/withdraw`));
  return {};
}

/** Accepting records the separation and opens the case. */
export function acceptResignation(actorId: string, id: string, input: AcceptInput): Record<string, string> {
  const r = db.resignations.find((x) => x.id === id)!;
  const errors = validateAccept(actorById(actorId), r, input);
  if (failed(errors)) return errors;
  const accepted = { ...r, status: "accepted" as const, last_day: input.last_day, waiver_note: input.waiver_note?.trim() || null, decided_by: actorId, decided_at: caseNow() };
  separateEmployee(r.employee_id, input.last_day, "resignation", r.letter_date, { resignations: db.resignations.map((x) => (x.id === id ? accepted : x)) }, id,
    () => api("POST", `/resignations/${enc(id)}/accept`, pick(input, ["last_day", "waiver_note"])));
  return {};
}

/** A case for a separation recorded without one. */
export function startOffboarding(actorId: string, employeeId: string): Record<string, string> & { id?: string } {
  const actor = actorById(actorId);
  if (!["admin", "hr"].includes(actor.role)) return { body: "Admin or HR starts a case." };
  const e = db.employees.find((x) => x.id === employeeId);
  if (!e?.end_date || !e.separation_reason) return { body: "Record the separation first." };
  if (db.offboarding_cases.some((k) => k.employee_id === employeeId)) return { body: "They already have a case." };
  const { kase, items } = openCase(db, e, e.end_date, e.separation_reason, null, actorId, caseNow(), ORG_ID, uid);
  commit({ ...db, offboarding_cases: [...db.offboarding_cases, kase], clearance_items: [...db.clearance_items, ...items] }, () => api("POST", "/offboarding", { employee_id: employeeId }));
  return { id: kase.id };
}

/** Closes the case once nothing is left. */
function commitCase(next: Database, caseId: string, save: Save) {
  const k = next.offboarding_cases.find((x) => x.id === caseId)!;
  commit(readyToClose(next, k) ? { ...next, offboarding_cases: next.offboarding_cases.map((x) => (x.id === caseId ? { ...x, closed_at: caseNow() } : x)) } : next, save);
}

/** Tick or untick an item. A return item records the asset as returned (or back with them). */
export function tickClearance(actorId: string, caseId: string, itemId: string, done: boolean, note: string | null = null): Record<string, string> {
  const k = db.offboarding_cases.find((x) => x.id === caseId);
  const item = db.clearance_items.find((x) => x.id === itemId);
  const errors = validateTick(db, actorById(actorId), k, item, done);
  if (failed(errors)) return errors;
  const asset = item!.asset_id ? db.assets.find((a) => a.id === item!.asset_id) : undefined;
  commitCase({
    ...db,
    clearance_items: db.clearance_items.map((x) => (x.id === itemId ? { ...x, done_at: done ? caseNow() : null, done_by: done ? actorId : null, note: done ? note?.trim() || null : null } : x)),
    assets: asset ? db.assets.map((a) => (a.id === asset.id ? (done ? { ...a, employee_id: null, returned_on: today() } : { ...a, employee_id: k!.employee_id, returned_on: null }) : a)) : db.assets,
  }, caseId, () => api("POST", `/offboarding/${enc(caseId)}/items/${enc(itemId)}`, { done, note: note?.trim() || null }));
  return {};
}

export function recordFinalPay(actorId: string, caseId: string, input: { released_on: string; amount: number }): Record<string, string> {
  const k = db.offboarding_cases.find((x) => x.id === caseId)!;
  const errors = validateFinalPay(actorById(actorId), k, input, today());
  if (failed(errors)) return errors;
  commitCase({ ...db, offboarding_cases: db.offboarding_cases.map((x) => (x.id === caseId ? { ...x, final_pay_released_on: input.released_on, final_pay_amount: Math.round(input.amount * 100) / 100 } : x)) }, caseId,
    () => api("POST", `/offboarding/${enc(caseId)}/final-pay`, pick(input, ["released_on", "amount"])));
  return {};
}

export function record2316(actorId: string, caseId: string, givenOn: string): Record<string, string> {
  const k = db.offboarding_cases.find((x) => x.id === caseId)!;
  const errors = validate2316(actorById(actorId), k, givenOn, today());
  if (failed(errors)) return errors;
  commitCase({ ...db, offboarding_cases: db.offboarding_cases.map((x) => (x.id === caseId ? { ...x, form_2316_given_on: givenOn } : x)) }, caseId,
    () => api("POST", `/offboarding/${enc(caseId)}/form-2316`, { given_on: givenOn }));
  return {};
}

export function saveExitInterview(actorId: string, caseId: string, notes: string): Record<string, string> {
  if (!["admin", "hr"].includes(actorById(actorId).role)) return { body: "Admin or HR keeps exit interview notes." };
  if (notes.trim().length < 5) return { notes: "What they said." };
  commit({ ...db, offboarding_cases: db.offboarding_cases.map((x) => (x.id === caseId ? { ...x, exit_interview: notes.trim() } : x)) },
    () => api("POST", `/offboarding/${enc(caseId)}/exit-interview`, { notes: notes.trim() }));
  return {};
}

/** Add or change an asset. Giving it to someone else, or to no one, records the return. */
export function saveAsset(actorId: string, input: AssetInput & { id?: string }): Record<string, string> {
  if (!["admin", "hr"].includes(actorById(actorId).role)) return { body: "Admin or HR keeps the register." };
  const errors = validateAsset(db, input, input.id);
  if (failed(errors)) return errors;
  const old = input.id ? db.assets.find((a) => a.id === input.id) : undefined;
  const holder = input.employee_id || null;
  const moved = old && old.employee_id !== holder;
  const row = {
    id: old?.id ?? uid("ast"), organization_id: ORG_ID, kind: input.kind, name: input.name.trim(), serial: input.serial?.trim() || null, value: input.value,
    employee_id: holder, issued_on: holder ? (moved || !old ? input.issued_on! : old.issued_on) : null,
    returned_on: moved && old!.employee_id ? today() : old?.returned_on ?? null,
  };
  const body = { ...pick(input, ["kind", "name", "serial", "value", "issued_on"]), employee_id: holder };
  commit({ ...db, assets: old ? db.assets.map((a) => (a.id === old.id ? row : a)) : [...db.assets, row] },
    () => (old ? api("PATCH", `/assets/${enc(old.id)}`, body) : api("POST", "/assets", body)));
  return {};
}

export function requestCoe(actorId: string, employeeId: string, input: { purpose: string; include_pay?: boolean }): Record<string, string> {
  const errors = validateCoe(db, actorById(actorId), employeeId, input);
  if (failed(errors)) return errors;
  commit({ ...db, coe_requests: [...db.coe_requests, { id: uid("coe"), organization_id: ORG_ID, employee_id: employeeId, purpose: input.purpose.trim(), include_pay: !!input.include_pay, requested_at: caseNow(), requested_by: actorId, issued_at: null, issued_by: null, number: null, text: null }] },
    () => api("POST", "/coe-requests", { employee_id: employeeId, purpose: input.purpose.trim(), include_pay: !!input.include_pay }));
  return {};
}

export function issueCoe(actorId: string, id: string): Record<string, string> {
  const actor = actorById(actorId);
  if (!["admin", "hr"].includes(actor.role)) return { body: "Admin or HR issues certificates." };
  const r = db.coe_requests.find((x) => x.id === id)!;
  if (r.issued_at) return { body: "Already issued." };
  const number = coeNumber(db, today().slice(0, 4));
  commit({ ...db, coe_requests: db.coe_requests.map((x) => (x.id === id ? { ...x, issued_at: caseNow(), issued_by: actorId, number, text: coeText(db, r, number, today(), actor) } : x)) },
    () => api("POST", `/coe-requests/${enc(id)}/issue`));
  return {};
}

// ---- The company account and announcements (docs/saas.md) -------------------------------------

export function updateCompany(actorId: string, patch: Partial<Pick<Organization, "name" | "legal_name" | "tin" | "billing_email">>): Record<string, string> {
  if (actorById(actorId).role !== "admin") return { body: "Only admin changes the company profile." };
  const e: Record<string, string> = {};
  if (patch.name !== undefined && patch.name.trim().length < 2) e.name = "The company's name.";
  if (patch.tin && !/^\d{3}-\d{3}-\d{3}-\d{3,5}$/.test(patch.tin)) e.tin = "Like 009-321-457-000.";
  if (patch.billing_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.billing_email)) e.billing_email = "An email address.";
  if (failed(e)) return e;
  const body = {
    ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
    ...(patch.legal_name?.trim() ? { legal_name: patch.legal_name.trim() } : {}),
    tin: patch.tin?.trim() || null, billing_email: patch.billing_email?.trim() || null,
  };
  commit({ ...db, organization: { ...db.organization, ...patch, legal_name: patch.legal_name?.trim() || db.organization.legal_name, tin: patch.tin?.trim() || null, billing_email: patch.billing_email?.trim() || null } },
    () => api("PATCH", "/organization", body));
  return {};
}

// ---- Privacy notice and time photo retention (docs/privacy.md) -----------------------------------

/** The person says they've read the privacy notice. Recorded once. */
export function acknowledgePrivacy(employeeId: string) {
  const e = db.employees.find((x) => x.id === employeeId);
  if (!e || e.privacy_ack_at) return;
  const at = new Date().toISOString();
  commit({ ...db, employees: db.employees.map((x) => (x.id === employeeId ? { ...x, privacy_ack_at: at } : x)) }, () => api("PUT", "/me/privacy-ack"));
}

/** The Data Protection Officer on the notice, and the company's own notes. Admin only. */
export function updatePrivacyContact(actorId: string, patch: { dpo_name: string; dpo_email: string; privacy_notes: string }): Record<string, string> {
  if (actorById(actorId).role !== "admin") return { body: "Only admin changes the privacy notice." };
  const e: Record<string, string> = {};
  const name = patch.dpo_name.trim(), email = patch.dpo_email.trim(), notes = patch.privacy_notes.trim();
  if (name && name.length < 2) e.dpo_name = "The officer's full name.";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) e.dpo_email = "An email address.";
  if (notes.length > 4000) e.privacy_notes = "At most 4,000 characters.";
  if (failed(e)) return e;
  const body = { dpo_name: name || null, dpo_email: email || null, privacy_notes: notes || null };
  commit({ ...db, organization: { ...db.organization, ...body } }, () => api("PATCH", "/organization", body));
  return {};
}

/** Deletes time photos past the retention period. Returns how many went. */
export function purgeTimePhotos(actorId: string): number {
  const role = actorById(actorId).role;
  if (role !== "admin" && role !== "hr") return 0;
  const due = new Set(photosToPurge(db, today()).map((r) => r.id));
  if (!due.size) return 0;
  const at = new Date().toISOString();
  commit({ ...db, time_records: db.time_records.map((r) => (due.has(r.id) ? { ...r, photo_path: null, photo_purged_at: at } : r)) }, () => api("POST", "/time-records/purge-photos"));
  return due.size;
}

export function addSsoDomain(actorId: string, domain: string): Record<string, string> {
  if (actorById(actorId).role !== "admin") return { body: "Only admin sets up sign-in." };
  const d = domain.trim().toLowerCase().replace(/^@/, "");
  const errors = validateDomain(db.sso_domains, ORG_ID, d);
  if (failed(errors)) return errors;
  commit({ ...db, sso_domains: [...db.sso_domains, { id: uid("ssod"), organization_id: ORG_ID, domain: d, token: Math.random().toString(16).slice(2, 14), verified_at: null, added_by: actorId, added_at: caseNow() }] },
    () => api("POST", "/organization/sso/domains", { domain: d }));
  return {};
}

/** The prototype can't look up DNS, so checking marks the domain verified. The API checks the TXT record. */
export function verifySsoDomain(id: string) {
  const d = db.sso_domains.find((x) => x.id === id);
  commit({ ...db, sso_domains: db.sso_domains.map((x) => (x.id === id ? { ...x, verified_at: caseNow() } : x)) },
    () => api("POST", `/organization/sso/domains/${enc(d?.domain ?? id)}/verify`));
}

export function removeSsoDomain(id: string): Record<string, string> {
  const d = db.sso_domains.find((x) => x.id === id)!;
  if (d.verified_at && db.organization.sso_provider !== "password" && db.sso_domains.filter((x) => x.verified_at).length === 1) return { body: "Switch sign-in back to email and password before removing the last verified domain." };
  commit({ ...db, sso_domains: db.sso_domains.filter((x) => x.id !== id) }, () => api("DELETE", `/organization/sso/domains/${enc(d.domain)}`));
  return {};
}

export function saveSso(actorId: string, input: SsoInput): Record<string, string> {
  const errors = validateSso(db.organization, db.sso_domains, actorById(actorId), input);
  if (failed(errors)) return errors;
  commit({ ...db, organization: { ...db.organization, sso_provider: input.provider, saml_metadata_url: input.provider === "saml" ? input.saml_metadata_url!.trim() : null, sso_idp_id: input.provider === "microsoft" ? input.tenant_id!.trim().toLowerCase() : input.provider === "saml" ? db.organization.sso_idp_id : null, sso_required: !!input.required } },
    () => api("PUT", "/organization/sso", { provider: input.provider, saml_metadata_url: input.saml_metadata_url?.trim() || null, tenant_id: input.tenant_id?.trim() || null, required: !!input.required }));
  return {};
}

export function choosePlan(actorId: string, plan: PlanId): Record<string, string> {
  if (actorById(actorId).role !== "admin") return { body: "Only admin changes the plan." };
  const errors = validatePlanChange(db.organization, plan, today());
  if (failed(errors)) return errors;
  commit({ ...db, organization: { ...db.organization, ...planChange(db.organization, plan, today()) } }, () => api("PUT", "/billing/plan", { plan }));
  return {};
}

export function saveAnnouncement(actorId: string, input: AnnouncementInput & { id?: string }): Record<string, string> {
  const now = caseNow();
  const errors = validateAnnouncement(db, actorById(actorId), input, now);
  if (failed(errors)) return errors;
  const old = input.id ? db.announcements.find((a) => a.id === input.id) : undefined;
  const row = old ? { ...buildAnnouncement(input, old.id, ORG_ID, old.created_by, now), created_at: old.created_at, publish_at: input.publish_at || (old.draft && !input.draft ? now : old.publish_at) } : buildAnnouncement(input, uid("ann"), ORG_ID, actorId, now);
  const body = pick(input, ["title", "body", "audience", "pinned", "requires_ack", "publish_at", "expires_on", "draft"]);
  commit({ ...db, announcements: old ? db.announcements.map((a) => (a.id === old.id ? row : a)) : [...db.announcements, row] },
    () => (old ? api("PATCH", `/announcements/${enc(old.id)}`, body) : api("POST", "/announcements", body)));
  return {};
}

/** Opening the feed marks what's in it read. */
export function markAnnouncementsRead(employeeId: string, ids: string[]) {
  const fresh = ids.filter((id) => !db.announcement_receipts.some((r) => r.announcement_id === id && r.employee_id === employeeId));
  if (!fresh.length) return;
  const now = caseNow();
  commit({ ...db, announcement_receipts: [...db.announcement_receipts, ...fresh.map((id) => ({ id: uid("ar"), organization_id: ORG_ID, announcement_id: id, employee_id: employeeId, read_at: now, acknowledged_at: null }))] },
    () => Promise.all(fresh.map((id) => api("POST", `/announcements/${enc(id)}/read`))));
}

export function acknowledgeAnnouncement(employeeId: string, id: string) {
  const now = caseNow();
  const r = db.announcement_receipts.find((x) => x.announcement_id === id && x.employee_id === employeeId);
  commit({ ...db, announcement_receipts: r ? db.announcement_receipts.map((x) => (x.id === r.id ? { ...x, acknowledged_at: now } : x)) : [...db.announcement_receipts, { id: uid("ar"), organization_id: ORG_ID, announcement_id: id, employee_id: employeeId, read_at: now, acknowledged_at: now }] },
    () => api("POST", `/announcements/${enc(id)}/acknowledge`));
}
