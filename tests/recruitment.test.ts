// Recruitment: openings, applications, interviews, offers, hiring and retention (docs/recruitment.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, TODAY } from "@/lib/mock-data";
import {
  ageRequirement, applicationFor, monthlyMinimum, retentionDue, validateOffer, validateOfferResponse, validateOpening, validateRequester, validateStage,
} from "@/lib/recruitment";
import type { JobOpening } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const NOW = `${TODAY}T02:00:00.000Z`;
const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const app = (id: string) => seed.applications.find((a) => a.id === id)!;
const opening = (id: string) => seed.job_openings.find((o) => o.id === id)!;
const input = (o: JobOpening, patch: Partial<JobOpening> = {}) => {
  const { title, department_id, location_id, client_id, hiring_manager_id, headcount, employment_type, salary_min, salary_max, description, target_start } = { ...o, ...patch };
  return { title, department_id, location_id, client_id, hiring_manager_id, headcount, employment_type, salary_min, salary_max, description, target_start };
};

test("RA 10911: postings can't state an age range or limit", () => {
  assert.ok(ageRequirement("Applicants must be 18 to 35 years old."));
  assert.ok(ageRequirement("Not older than 30, with a pleasing personality."));
  assert.ok(ageRequirement("Age limit: 28"));
  assert.equal(ageRequirement("Two years of BPO experience; we train for 3 weeks."), null);
  const o = opening("op-csr-nw");
  assert.deepEqual(validateOpening(seed, input(o)), {});
  assert.match(validateOpening(seed, input(o, { description: `${o.description} Applicants 18-30 years old only.` })).description, /RA 10911/);
});

test("an opening's pay starts at the branch's minimum wage", () => {
  const floor = monthlyMinimum(seed, "loc-mnl")!;
  assert.ok(floor > 15000 && floor < 20000, `NCR floor ${floor}`);
  assert.match(validateOpening(seed, input(opening("op-csr-nw"), { salary_min: floor - 1 })).salary_min, /minimum wage/);
  assert.ok(validateOpening(seed, input(opening("op-csr-nw"), { salary_max: 19000 })).salary_max, "top below the bottom");
});

test("managers request openings for their own team; admin and HR create them open", () => {
  const o = input(opening("op-csr-nw"));
  assert.deepEqual(validateRequester(seed, emp("e41"), o), {});
  assert.ok(validateRequester(seed, emp("e41"), { ...o, hiring_manager_id: "e06" }).hiring_manager_id);
  assert.ok(validateRequester(seed, emp("e16"), { ...o, hiring_manager_id: "e16" }).body, "no team");
  assert.deepEqual(validateRequester(seed, emp("e10"), { ...o, hiring_manager_id: "e06" }), {});
});

test("who sees an application: the referrer sees the stage, an interviewer their own interviews", () => {
  const referred = applicationFor(seed, emp("e42"), app("app-2"))!;
  assert.deepEqual(Object.keys(referred).sort(), ["candidate", "id", "opening_id", "stage"]);
  assert.deepEqual(Object.keys(referred.candidate).sort(), ["first_name", "last_name"]);
  const asInterviewer = applicationFor(seed, emp("e40"), app("app-6")) as { interviews: { interviewer_id: string }[]; offer_salary: number | null };
  assert.ok(asInterviewer.interviews.length === 1 && asInterviewer.interviews[0].interviewer_id === "e40");
  const camille = applicationFor(seed, emp("e39"), app("app-7")) as { offer_salary: number | null };
  assert.equal(camille.offer_salary, null, "an interviewer doesn't see the offer");
  assert.equal((applicationFor(seed, emp("e41"), app("app-7")) as { offer_salary: number }).offer_salary, 22000, "the hiring manager does");
  assert.equal(applicationFor(seed, emp("e16"), app("app-7")), null);
});

test("stages: offer and hire have their own steps; rejecting needs a reason", () => {
  assert.ok(validateStage(seed, emp("e41"), app("app-3"), { stage: "offer" }).stage);
  assert.ok(validateStage(seed, emp("e41"), app("app-3"), { stage: "rejected" }).note);
  assert.deepEqual(validateStage(seed, emp("e41"), app("app-3"), { stage: "interview" }), {});
  assert.ok(validateStage(seed, emp("e06"), app("app-3"), { stage: "interview" }).body, "not their opening");
  assert.ok(validateStage(seed, emp("e41"), app("app-8"), { stage: "screening" }).body, "already rejected");
});

test("offers: after interview feedback, inside the approved range, above minimum wage", () => {
  const ok = { salary: 22000, start_date: "2027-01-05", expires: "2026-12-04" };
  assert.match(validateOffer(seed, emp("e10"), app("app-3"), ok, TODAY).body, /Interview them first/);
  assert.deepEqual(validateOffer(seed, emp("e10"), app("app-5"), ok, TODAY), {});
  assert.match(validateOffer(seed, emp("e10"), app("app-5"), { ...ok, salary: 26000 }, TODAY).salary, /approved range/);
  assert.match(validateOffer(seed, emp("e10"), app("app-5"), { ...ok, salary: 9000 }, TODAY).salary, /minimum wage/);
  assert.ok(validateOffer(seed, emp("e10"), app("app-5"), { ...ok, expires: "2027-01-06" }, TODAY).expires, "expires before the start");
  assert.ok(validateOffer(seed, emp("e41"), app("app-5"), ok, TODAY).body, "a hiring manager doesn't make offers");
  assert.ok(validateOffer(seed, emp("e10"), app("app-7"), ok, TODAY).body, "one offer out already");
});

test("an expired offer can't be accepted", () => {
  assert.deepEqual(validateOfferResponse(emp("e10"), app("app-7"), true, TODAY), {});
  assert.match(validateOfferResponse(emp("e10"), app("app-7"), true, "2026-12-02").body, /expired/);
  assert.deepEqual(validateOfferResponse(emp("e10"), app("app-7"), false, "2026-12-02"), {}, "declining still records");
});

test("RA 10173: rejected applicants without consent are anonymized after 12 months", () => {
  const due = retentionDue(seed, TODAY).map((c) => `${c.first_name} ${c.last_name}`);
  assert.deepEqual(due, ["Ella Fajardo"], "Ian agreed to be kept on file; this year's applicants aren't due");
  assert.deepEqual(retentionDue(seed, "2026-08-14"), [], "not until a full year after the application closed");
});

// ---- API ----

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown, now = NOW) {
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers: { authorization: `Bearer dev:${as}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), () => now);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: an offer accepted, a hire, and the employee starts on probation with onboarding", async () => {
  assert.equal((await call("POST", "/applications/app-7/hire", "e10")).status, 409, "not accepted yet");
  assert.equal((await call("POST", "/applications/app-7/offer-response", "e41", { accepted: true })).status, 403);
  assert.equal((await call("POST", "/applications/app-7/offer-response", "e10", { accepted: true })).status, 200);
  const h = await call("POST", "/applications/app-7/hire", "e10");
  assert.equal(h.status, 200);
  const e = h.body.employee;
  assert.equal(e.job_title, "Customer Service Representative");
  assert.deepEqual([e.manager_id, e.client_id, e.location_id, e.start_date, e.status], ["e41", "cl-northwind", "loc-mnl", "2027-01-05", "onboarding"]);
  assert.equal(e.employment_status_ph, "probationary");
  assert.equal(h.body.application.stage, "hired");
  assert.equal(h.body.application.employee_id, e.id);
  assert.deepEqual([h.body.compensation.rate, h.body.compensation.pay_basis, h.body.compensation.effective_from], [22000, "monthly", "2027-01-05"], "paid what the offer said");
  const o = await call("GET", "/openings/op-csr-nw", "e10");
  assert.equal(o.body.status, "open", "1 of 3 hired");
  assert.equal(o.body.counts.hired, 1);
});

test("API: the last hire fills the opening", async () => {
  const offer = await call("POST", "/applications/app-11/offer", "e10", { salary: 80000, start_date: "2027-01-04", expires: "2026-12-04" });
  assert.equal(offer.status, 200);
  assert.equal(offer.body.stage, "offer");
  await call("POST", "/applications/app-11/offer-response", "e10", { accepted: true });
  assert.equal((await call("POST", "/applications/app-11/hire", "e10")).status, 200);
  assert.equal((await call("GET", "/openings/op-swe", "e10")).body.status, "filled");
  assert.equal((await call("POST", "/applications", "e10", { opening_id: "op-swe", source: "job_board", first_name: "Paolo", last_name: "Reyes", email: "paolo.reyes@mail.example" })).status, 422, "filled: no new applicants");
});

test("API: the hiring manager runs the pipeline up to interview; only admin and HR offer", async () => {
  assert.equal((await call("POST", "/applications/app-3/stage", "e41", { stage: "interview" })).status, 200);
  const iv = await call("POST", "/applications/app-4/interviews", "e41", { kind: "phone", at: "2026-11-28T06:00:00.000Z", place: "Phone", interviewer_id: "e41" });
  assert.equal(iv.status, 201);
  assert.equal((await call("GET", "/applications/app-4", "e41")).body.stage, "interview", "scheduling moves them to Interview");
  assert.equal((await call("POST", "/applications/app-5/offer", "e41", { salary: 22000, start_date: "2027-01-05", expires: "2026-12-04" })).status, 403);
  assert.equal((await call("POST", "/applications/app-3/stage", "e06", { stage: "rejected", note: "Not a fit." })).status, 404, "not their opening");
  const list = await call("GET", "/applications", "e16");
  assert.deepEqual(list.body.data, []);
});

test("API: interview feedback comes from the interviewer, after the interview", async () => {
  const iv = seed.interviews.find((i) => i.application_id === "app-6" && !i.submitted_at)!;
  const fb = { rating: 4, recommendation: "yes", notes: "Navigated the billing system quickly; two small slips." };
  assert.equal((await call("POST", `/interviews/${iv.id}/feedback`, "e40", fb)).status, 409, "on Dec 1");
  assert.equal((await call("POST", `/interviews/${iv.id}/feedback`, "e41", fb, "2026-12-01T05:00:00.000Z")).status, 404);
  const ok = await call("POST", `/interviews/${iv.id}/feedback`, "e40", fb, "2026-12-01T05:00:00.000Z");
  assert.equal(ok.status, 200);
  assert.equal(ok.body.rating, 4);
});

test("API: anyone sees open roles without pay and refers people; referrers see the stage only", async () => {
  const roles = await call("GET", "/openings", "e16");
  assert.deepEqual(roles.body.data.map((o: JobOpening) => o.id).sort(), ["op-csr-nw", "op-swe"]);
  assert.equal(roles.body.data[0].salary_min, undefined);
  const r = await call("POST", "/referrals", "e16", { opening_id: "op-csr-nw", first_name: "Bea", last_name: "Lim", email: "bea.lim@mail.example", phone: "0917 555 1111" });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body, { message: "Thanks for the referral. HR will follow up." });
  // Referring someone who already applied gets the same answer and changes nothing about them (audit M4).
  const again = await call("POST", "/referrals", "e42", { opening_id: "op-csr-nw", first_name: "B", last_name: "L", email: "bea.lim@mail.example", phone: "0000" });
  assert.equal(again.status, 201);
  assert.deepEqual(again.body, r.body);
  const hr = await call("GET", "/applications?opening_id=op-csr-nw", "e10");
  const bea = hr.body.data.filter((a: { candidate: { email: string } }) => a.candidate.email === "bea.lim@mail.example");
  assert.equal(bea.length, 1, "one application");
  assert.equal(bea[0].candidate.phone, "0917 555 1111");
  assert.equal(bea[0].candidate.first_name, "Bea");
  assert.equal((await call("POST", "/referrals", "e16", { opening_id: "op-pss-ceb", first_name: "Bea", last_name: "Lim", email: "bea.lim@mail.example" })).status, 422, "requested, not open");
  const mine = await call("GET", "/referrals", "e42");
  assert.deepEqual(mine.body.data.map((x: { candidate: { first_name: string }; stage: string }) => [x.candidate.first_name, x.stage]), [["Joel", "applied"]]);
  assert.equal((await call("GET", "/applications/app-2", "e42")).status, 404);
});

test("API: a manager's request opens on approval; age limits are refused", async () => {
  const body = { ...input(opening("op-csr-nw")), title: "Team Lead, Northwind Mobile", headcount: 1, salary_min: 30000, salary_max: 36000 };
  const req = await call("POST", "/openings", "e41", body);
  assert.equal(req.status, 201);
  assert.equal(req.body.status, "requested");
  assert.equal((await call("POST", `/openings/${req.body.id}/approve`, "e41")).status, 403);
  assert.equal((await call("POST", `/openings/${req.body.id}/approve`, "e10")).body.status, "open");
  const aged = await call("POST", "/openings", "e10", { ...body, description: "Leads a team of 12. Must be 25 to 40 years old." });
  assert.equal(aged.status, 422);
  assert.match(aged.body.error.details.description, /RA 10911/);
});

test("API: anonymize removes the personal data of applicants past retention", async () => {
  assert.equal((await call("POST", "/candidates/anonymize", "e16")).status, 403);
  const r = await call("POST", "/candidates/anonymize", "e10");
  assert.deepEqual(r.body, { anonymized: 1 });
  const again = await call("POST", "/candidates/anonymize", "e10");
  assert.deepEqual(again.body, { anonymized: 0 });
});
