// The signed-in web app saves through /api/v1 (docs/web-sign-in.md, step 2). These tests run the store's write
// functions as a signed-in person, with a transport that calls the API handler directly, and check that each save is
// accepted by the API and lands in the server's data. A store function that sends the wrong body shows up here.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import { putMemoryObject } from "@/lib/server/storage";
import { ORG_ID, SEED_NOW } from "@/lib/mock-data";
import { visibleTo } from "@/lib/visibility";
import { setTransport } from "@/lib/web-api";
import * as store from "@/lib/store";
import type { Database } from "@/lib/types";
import { criteria } from "@/lib/performance";

let repo = resetMemoryRepo();
let me = "e10";
const clock = () => new Date(SEED_NOW);

async function server(): Promise<Database> { return repo.snapshot(ORG_ID); }

setTransport({
  send: (method, path, body) => handle(new Request(`http://localhost/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer dev:${me}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), () => SEED_NOW),
  async upload(bucket, path, _token, file) { putMemoryObject(bucket, path, new Uint8Array(await file.arrayBuffer())); return true; },
  async state() {
    const db = await server();
    return { db: visibleTo(db, db.employees.find((e) => e.id === me)!, SEED_NOW), userId: me, signedIn: true };
  },
});

/** Signs in as someone: the store starts from what the server lets them see. */
async function as(id: string) {
  me = id;
  const db = await server();
  store.bootForTests({ db: visibleTo(db, db.employees.find((e) => e.id === id)!, SEED_NOW), userId: id, signedIn: true }, clock);
}

/** Runs a store write and waits for the API; the API must accept it. */
async function saves(label: string, write: () => unknown) {
  const local = write();
  if (local && typeof local === "object" && !Array.isArray(local) && !("id" in local && !("body" in local))) {
    const errors = "errors" in local ? (local as { errors: object }).errors : Object.fromEntries(Object.entries(local).filter(([k]) => !["id", "saved", "employee_id", "warnings"].includes(k)));
    if (Object.keys(errors).length) assert.fail(`${label}: the store refused it locally: ${JSON.stringify(errors)}`);
  }
  await store.whenSaved();
  assert.equal(store.lastSaveError(), null, `${label}: ${store.lastSaveError()}`);
}

beforeEach(() => { repo = resetMemoryRepo(); });

test("requests, leave, loans and notifications save through the API", async () => {
  await as("e16");
  await saves("file leave", () => store.fileLeave({ employee_id: "e16", leave_type_id: "lt-vl", start_date: "2026-12-14", end_date: "2026-12-14", half_day: false, reason: "Errands" }));
  const leave = (await server()).leave_requests.find((r) => r.employee_id === "e16" && r.start_date === "2026-12-14")!;
  assert.ok(leave, "the leave is on the server");
  await saves("cancel leave", () => store.cancelLeave(leave.id));
  assert.equal((await server()).leave_requests.find((r) => r.id === leave.id)!.status, "cancelled");
  await saves("file overtime", () => store.fileOvertime({ employee_id: "e16", work_date: "2026-11-19", start_at: "2026-11-19T11:00:00Z", end_at: "2026-11-19T13:00:00Z", reason: "Release support for the payroll launch" }));
  await saves("mark read", () => store.markNotificationsRead("e16"));
  await saves("ask for a loan", () => store.requestLoan("e16", { kind: "cash_advance", amount: 2000, installments: 2, purpose: "School fees" }));

  await as("e07");
  const ot = (await server()).overtime_requests.find((r) => r.employee_id === "e16" && r.status === "pending")!;
  await saves("decide overtime", () => store.decideRequest("overtime", ot.id, "e07", true, null));
  assert.equal((await server()).overtime_requests.find((r) => r.id === ot.id)!.status, "approved");
});

test("discipline, performance and recruitment save through the API", async () => {
  await as("e45");
  await saves("report", () => store.reportIncident("e45", { employee_id: "e48", offense_type_id: "of-tardy", incident_date: "2026-11-26", description: "Arrived 40 minutes late without notice." }));
  await as("e10");
  const reported = (await server()).disciplinary_cases.find((c) => c.employee_id === "e48" && c.incident_date === "2026-11-26")!;
  await saves("NTE", () => store.issueNoticeToExplain(reported.id, "e10", { nte_text: "Explain in writing why you arrived 40 minutes late on November 26 without notice.", explanation_due: "2026-12-04" }));
  await saves("offense type", () => store.saveOffenseType({ code: "A-9", name: "Badge sharing", category: "integrity", gravity: "less_serious", just_cause: null, ladder: [{ action: "written_warning", days: null }], reset_months: 12, description: null, active: true }));

  await saves("cycle", () => store.saveCycle({ name: "2027 mid-year", period_start: "2027-01-01", period_end: "2027-06-30", self_due: "2027-07-10", manager_due: "2027-07-20", goal_weight: 50 }));
  const cyc = (await server()).review_cycles.find((c) => c.name === "2027 mid-year")!;
  await saves("edit cycle", () => store.saveCycle({ id: cyc.id, name: "2027 first half", period_start: "2027-01-01", period_end: "2027-06-30", self_due: "2027-07-10", manager_due: "2027-07-20", goal_weight: 50 }));
  assert.equal((await server()).review_cycles.find((c) => c.id === cyc.id)!.name, "2027 first half");
  await saves("competency", () => store.saveCompetency({ kind: "core", name: "Customer focus", description: null, active: true }));

  await saves("opening status", () => store.setOpeningStatus("e10", "op-pss-ceb", "open"));
  assert.equal((await server()).job_openings.find((o) => o.id === "op-pss-ceb")!.status, "open");
  await saves("applicant", () => store.addApplicant("e10", "op-swe", { first_name: "Lia", last_name: "Reyes", email: "lia.reyes@example.com", source: "job_board" }));
  const app = (await server()).applications.find((a) => a.opening_id === "op-swe" && a.stage === "applied")!;
  await saves("stage", () => store.moveApplication("e10", app.id, { stage: "screening" }));

  await as("e16");
  await saves("goal", () => store.saveGoal("e16", { employee_id: "e16", cycle_id: null, title: "Write the onboarding guide", weight: 0 }));
  await saves("referral", () => store.referCandidate("e16", "op-swe", { first_name: "Ben", last_name: "Cruz", email: "ben.cruz@example.com" }));
});

test("benefits and offboarding save through the API", async () => {
  await as("e16");
  await saves("claim", () => store.fileClaim("e16", { type_id: "ct-transport", expense_date: "2026-11-25", amount: 450, description: "Grab to a client site", receipt_no: "GR-1", receipt_name: "grab.pdf" }));
  await saves("dependent", () => store.declareDependent("e16", "e16", { first_name: "Ana", last_name: "Ramos", relationship: "child", birth_date: "2025-03-02", proof: "PSA birth certificate" }));

  await as("e19");
  await saves("COE", () => store.requestCoe("e19", "e19", { purpose: "Bank loan" }));

  await as("e10");
  await saves("claim type", () => store.saveClaimType({ name: "Gym", description: null, limit_amount: 1500, limit_per: "month", receipt_required: true, file_within_days: 30, eligibility: "everyone", active: true }));
  await saves("issue COE", () => store.issueCoe("e10", "coe-e16"));
  await saves("tick clearance", () => store.tickClearance("e10", "obc-e13", "cli-e13-4", true));
  await saves("exit interview", () => store.saveExitInterview("e10", "obc-e13", "Leaving for a role closer to home."));
  await saves("asset", () => store.saveAsset("e10", { kind: "laptop", name: "ThinkPad X1", serial: "TP-99", value: 80000, employee_id: "e16", issued_on: "2026-11-27" }));
  await saves("schedule settings", () => store.updateScheduleSettings({ short_notice_hours: 24 }));
});

test("people, payroll setup, reviews, offers, resignations and the schedule save through the API", async () => {
  await as("e10");
  await saves("profile", () => store.updateEmployee("e16", { preferred_name: "Migs", status: "active" }));
  assert.equal((await server()).employees.find((e) => e.id === "e16")!.preferred_name, "Migs");
  await saves("onboarding task", () => store.setTaskDone("ob-e36-t1", true));
  await saves("pay item", () => store.addPayItem({ type_id: null, employee_id: "e16", direction: "earning", category: "taxable_allowance", de_minimis_kind: null, label: "Phone allowance", amount: 500, schedule: "every_cutoff", start_date: "2026-12-01", end_date: null, installments: null, authorization: null, created_by: "e10" }));
  await saves("leave type", () => store.saveLeaveType({ name: "Study leave", statutory: false, legal_basis: null, legal_min_days: 0, days: 3, accrual: "annual", calendar_days: false, min_service_months: 0, paid: true, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: null, who: null, description: null, active: true }));
  await saves("accept resignation", () => store.acceptResignation("e10", "rsg-e47", { last_day: "2026-12-12", waiver_note: "Short notice waived." }));
  const off = await server();
  assert.equal(off.resignations.find((r) => r.id === "rsg-e47")!.status, "accepted");
  assert.ok(off.offboarding_cases.some((k) => k.employee_id === "e47"), "the offboarding case is open");
  await saves("schedule", () => store.assignSchedule([{ employee_id: "e42", work_date: "2026-12-10", shift_code_id: null }], "e10"));
  await saves("reset schedule", () => store.resetSchedule([{ employee_id: "e42", work_date: "2026-12-10" }]));

  await as("e02");
  const snap = await server();
  const { competencies, goals } = criteria(snap, snap.performance_reviews.find((r) => r.id === "rv-2026-43")!);
  const ratings = Object.fromEntries([...competencies, ...goals].map((x) => [x.id, 4]));
  await saves("self review", () => store.submitSelfReview("rv-2026-43", "e02", { ratings, comment: "A strong year: shipped the payroll engine and the API." }));

  await as("e41");
  await saves("feedback", () => store.submitFeedback("e41", "iv-2", { rating: 4, recommendation: "yes", notes: "Calm with angry callers; clear writing." }));
});

test("company setup, shift codes, announcements and billing save through the API", async () => {
  await as("e04");
  await saves("company", () => store.updateCompany("e04", { name: "Halden Group", tin: "009-321-457-000" }));
  assert.equal((await server()).organization.name, "Halden Group");
  await saves("department", () => store.saveDepartment({ name: "Data", head_id: null }));
  const dep = (await server()).departments.find((d) => d.name === "Data")!;
  await saves("move people", () => store.assignPeople("department_id", dep.id, ["e16"]));
  assert.equal((await server()).employees.find((e) => e.id === "e16")!.department_id, dep.id);
  await saves("branch", () => store.saveBranch({ name: "Iloilo", city: "Iloilo City", country_code: "PH", timezone: "Asia/Manila", is_remote: false, ph_region: "VI" }));
  await saves("client", () => store.saveClient({ name: "Orca Air", code: "ORC", industry: "Airlines" }));
  await saves("client members", () => store.assignPeople("client_id", "cl-northwind", ["e16"]));
  await saves("off client", () => store.assignPeople("client_id", null, ["e16"]));
  await saves("archive client", () => store.archiveClient("cl-kestrel", true));
  const empty = (await server()).locations.find((l) => l.name === "Iloilo")!;
  assert.equal(store.deleteOrgUnit("branch", empty.id), null);
  await store.whenSaved();
  assert.equal(store.lastSaveError(), null);
  assert.ok(!(await server()).locations.some((l) => l.id === empty.id), "the branch is gone");

  await saves("shift codes", () => store.addShiftCodes([{ code: "D1030", name: "Day 10:30", kind: "whole_day", start_time: "10:30", end_time: "19:30", break_minutes: 60, timezone: "Asia/Manila", grace_minutes: 5, source: "manual" }]));
  const sc = (await server()).shift_codes.find((s) => s.code === "D1030")!;
  await saves("assign shift", () => store.assignShift(["e16"], sc.id));
  assert.equal((await server()).employees.find((e) => e.id === "e16")!.shift_code_id, sc.id);
  await saves("default shift", () => store.setDefaultShift(sc.id));
  await saves("archive shift", () => store.archiveShiftCode(sc.id, true));

  await saves("announcement", () => store.saveAnnouncement("e04", { title: "Office closed on Dec 8", body: "The Makati office is closed for the holiday.", audience: { location_ids: [], department_ids: [], client_ids: [] } }));
  await saves("SSO domain", () => store.addSsoDomain("e04", "halden.ph"));
  const dom = (await server()).sso_domains.find((d) => d.domain === "halden.ph")!;
  await saves("remove SSO domain", () => store.removeSsoDomain(dom.id));
  await saves("plan", () => store.choosePlan("e04", "standard"));

  await as("e16");
  const ann = (await server()).announcements.find((a) => a.title === "Office closed on Dec 8")!;
  await saves("read", () => store.markAnnouncementsRead("e16", [ann.id]));
  assert.ok((await server()).announcement_receipts.some((r) => r.announcement_id === ann.id && r.employee_id === "e16"));
});
