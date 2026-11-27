// Benefits and claims: HMO plans and enrollment, dependents, expense claims (docs/benefits.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, TODAY } from "@/lib/mock-data";
import {
  agingOut, claimLeft, claimState, companyShare, decidedClaim, employeeShare, notEnrolled, payStart, planBlocker, validateClaim, validateClaimDecision, validateDependent,
  validateEnrollment,
} from "@/lib/benefits";
import { addDays } from "@/lib/format";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const NOW = `${TODAY}T02:00:00.000Z`;
const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const plan = (id: string) => seed.hmo_plans.find((p) => p.id === id)!;
const claim = (pred: (c: (typeof seed.claims)[number]) => boolean) => seed.claims.find(pred)!;
const kid = { first_name: "Ana", last_name: "Dizon", relationship: "child" as const, birth_date: "2020-05-01", proof: "Birth certificate (PSA)" };

test("dependents: one spouse; parents and siblings only for single employees; age limits", () => {
  assert.deepEqual(validateDependent(seed, "e42", { ...kid, first_name: "Jun", relationship: "sibling", birth_date: "2010-01-01" }, TODAY), {});
  assert.match(validateDependent(seed, "e16", { ...kid, relationship: "parent", birth_date: "1965-01-01" }, TODAY).relationship, /single employees/);
  assert.match(validateDependent(seed, "e16", { ...kid, relationship: "spouse", birth_date: "1990-01-01" }, TODAY).relationship, /already declared/);
  assert.match(validateDependent(seed, "e42", { ...kid, birth_date: "2005-01-01" }, TODAY).birth_date, /until they turn 21/);
  assert.match(validateDependent(seed, "e42", { ...kid, relationship: "parent", birth_date: "1960-01-01" }, TODAY).birth_date, /until they turn 65/);
  assert.ok(validateDependent(seed, "e42", { ...kid, proof: "" }, TODAY).proof);
  assert.match(validateDependent(seed, "e43", { ...kid, relationship: "parent", birth_date: "1970-01-01" }, TODAY).relationship ?? "", /spouse/, "a pending spouse counts");
});

test("who an HMO plan covers: Philippine branches, not contractors, regular plans wait out probation", () => {
  const p = plan("hmo-std");
  assert.equal(planBlocker(seed, p, emp("e25")), null);
  assert.match(planBlocker(seed, p, emp("e53"))!, /probation/);
  assert.match(planBlocker(seed, p, emp("e12"))!, /Philippine/);
  assert.match(planBlocker(seed, { eligibility: "from_hire" }, emp("e53")) ?? "ok", /ok/);
  const missing = notEnrolled(seed, TODAY).map((e) => e.id);
  assert.ok(missing.includes("e25") && missing.includes("e32"));
  assert.ok(!missing.includes("e16") && !missing.includes("e53") && !missing.includes("e12"));
});

test("extra dependents are charged to the employee, with their signed consent", () => {
  const p = plan("hmo-std");
  assert.equal(employeeShare(p, 2), 1250, "one past the one free");
  assert.equal(companyShare(p, 2), 2500, "the employee and one dependent");
  assert.equal(employeeShare(p, 1), 0);
  const input = { employee_id: "e16", plan_id: "hmo-std", start_date: "2027-01-01", dependent_ids: ["dep-e16-1", "dep-e16-2"] };
  assert.match(validateEnrollment(seed, emp("e10"), input).consent_ref, /Art\. 113/);
  assert.deepEqual(validateEnrollment(seed, emp("e10"), { ...input, consent_ref: "Consent form, Dec 2026" }), {});
  assert.ok(validateEnrollment(seed, emp("e10"), { ...input, dependent_ids: ["dep-e42-1"], consent_ref: "x" }).dependent_ids, "someone else's dependent");
  assert.ok(validateEnrollment(seed, emp("e41"), input).body, "managers don't enroll");
});

test("dependents reaching the age limit in the next 60 days are flagged", () => {
  const out = agingOut(seed, TODAY).map((a) => [a.dependent.first_name, a.on]);
  assert.deepEqual(out, [["Marco", "2027-01-15"]]);
});

test("claims: within the filing window, the limit and once per receipt", () => {
  const internet = { type_id: "ct-internet", expense_date: "2026-11-20", amount: 500, description: "Second line for calls", receipt_no: "OR-1", receipt_name: "r.jpg" };
  assert.equal(claimLeft(seed, "e43", seed.claim_types.find((t) => t.id === "ct-internet")!, TODAY), 0, "approved at the limit");
  assert.match(validateClaim(seed, emp("e43"), internet, TODAY).amount, /used your ₱1,500 monthly limit/);
  assert.deepEqual(validateClaim(seed, emp("e43"), { ...internet, expense_date: "2026-10-20" }, TODAY), {}, "October is its own month");
  assert.match(validateClaim(seed, emp("e42"), { ...internet, type_id: "ct-medical", expense_date: addDays(TODAY, -61) }, TODAY).expense_date, /within 60 days/);
  assert.ok(validateClaim(seed, emp("e42"), { ...internet, expense_date: addDays(TODAY, 1) }, TODAY).expense_date, "future");
  const used = claim((c) => c.employee_id === "e19").receipt_no;
  assert.match(validateClaim(seed, emp("e42"), { ...internet, receipt_no: used }, TODAY).receipt_no, /already on another claim/);
  assert.ok(validateClaim(seed, emp("e42"), { ...internet, receipt_no: "" }, TODAY).receipt_no, "receipt required");
  assert.match(validateClaim(seed, emp("e53"), internet, TODAY).type_id, /regular employees/);
  assert.match(validateClaim(seed, emp("e42"), { ...internet, type_id: "ct-transport", amount: 1800 }, TODAY).amount, /₱1,720 is left/, "3,000 less the 1,280 pending");
});

test("claim decisions: the person's approvers, never their own; less than claimed needs a reason", () => {
  const c = claim((x) => x.employee_id === "e16" && x.status === "submitted");
  assert.ok(validateClaimDecision(seed, emp("e16"), c, { approve: true }).body, "own claim");
  assert.ok(validateClaimDecision(seed, emp("e42"), c, { approve: true }).body, "not their approver");
  assert.ok(validateClaimDecision(seed, emp("e07"), c, { approve: true, amount: 2000 }).note);
  assert.ok(validateClaimDecision(seed, emp("e07"), c, { approve: true, amount: 5000 }).amount, "more than claimed");
  assert.ok(validateClaimDecision(seed, emp("e07"), c, { approve: false }).note);
  assert.deepEqual(validateClaimDecision(seed, emp("e10"), c, { approve: true }), {}, "HR is an approver role");
  const r = decidedClaim(seed, c, { approve: true, amount: 3000, note: "The vitamins aren't covered." }, "e07", NOW, TODAY, "pi-x");
  assert.equal(r.claim.approved_amount, 3000);
  assert.deepEqual([r.payItem!.category, r.payItem!.schedule, r.payItem!.amount, r.payItem!.start_date], ["reimbursement", "once", 3000, payStart(seed, TODAY)]);
});

test("an approved claim shows as paid once its payslip is issued", () => {
  assert.equal(claimState(seed, claim((c) => c.employee_id === "e43" && c.type_id === "ct-medical")), "paid");
  assert.equal(claimState(seed, claim((c) => c.employee_id === "e19")), "approved", "the current period is still open");
  const slip = seed.payslips.find((s) => s.employee_id === "e43" && s.period_id === "pp-2026-11-a")!;
  const data = slip.data as { additions: { label: string; amount: number }[] };
  assert.ok(data.additions.some((l) => l.label.startsWith("Medical reimbursement") && l.amount === 2200), "on the payslip");
});

// ---- API ----

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown, now = NOW) {
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers: { authorization: `Bearer dev:${as}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), () => now);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: file a claim, the supervisor approves part, and it goes on the next payroll", async () => {
  const f = await call("POST", "/claims", "e47", { type_id: "ct-transport", expense_date: "2026-11-24", amount: 640, description: "Grab to the Bluefin onsite and back", receipt_no: "OR-99812", receipt_name: "grab.jpg" });
  assert.equal(f.status, 201);
  assert.equal(f.body.state, "submitted");
  assert.equal((await call("GET", `/claims/${f.body.id}`, "e42")).status, 404, "a teammate");
  assert.equal((await call("POST", `/claims/${f.body.id}/decision`, "e47", { approve: true })).status, 409, "own claim");
  const d = await call("POST", `/claims/${f.body.id}/decision`, "e41", { approve: true, amount: 520, note: "Parking isn't covered." });
  assert.equal(d.status, 200);
  assert.deepEqual([d.body.status, d.body.approved_amount], ["approved", 520]);
  const mine = await call("GET", "/benefits/e47", "e47");
  assert.equal(mine.body.limits.find((l: { type_id: string }) => l.type_id === "ct-transport").left, 2480);
  assert.equal((await call("GET", "/benefits/e47", "e41")).status, 404, "managers don't see benefits");
  assert.equal((await call("POST", `/claims/${f.body.id}/cancel`, "e47")).status, 409, "decided already");
});

test("API: dependents stay between the person and HR; HR approves, then enrolls", async () => {
  assert.deepEqual((await call("GET", "/dependents?employee_id=e42", "e41")).body.data.map((d: { employee_id: string }) => d.employee_id), ["e41"], "a manager sees only their own");
  assert.equal((await call("GET", "/dependents?employee_id=e42", "e10")).body.data.length, 1);
  assert.equal((await call("POST", "/dependents", "e43", { first_name: "Rosa", last_name: "Ignacio", relationship: "parent", birth_date: "1970-03-03", proof: "Birth certificate" })).status, 422);
  assert.equal((await call("POST", "/dependents/dep-e43-1/decision", "e41", { approve: true })).status, 403);
  assert.equal((await call("POST", "/dependents/dep-e43-1/decision", "e10", { approve: true })).body.status, "approved");
  const e = await call("POST", "/hmo-enrollments", "e10", { employee_id: "e43", plan_id: "hmo-std", start_date: "2026-12-01", dependent_ids: ["dep-e43-1"] });
  assert.equal(e.status, 201);
  assert.equal(e.body.pay_item_id, null, "one dependent is free");
  const all = await call("GET", "/hmo-enrollments?employee_id=e43", "e10");
  assert.deepEqual(all.body.data.map((x: { start_date: string; end_date: string | null }) => [x.start_date, x.end_date]), [["2026-01-01", "2026-11-30"], ["2026-12-01", null]]);
});

test("API: covering more dependents than the plan pays for adds a deduction, with consent", async () => {
  await call("POST", "/dependents", "e19", { first_name: "Paolo", last_name: "Navarro", relationship: "child", birth_date: "2023-02-02", proof: "Birth certificate (PSA)" });
  const deps = await call("GET", "/dependents?employee_id=e19", "e10");
  const id = deps.body.data.find((d: { first_name: string }) => d.first_name === "Paolo").id;
  await call("POST", `/dependents/${id}/decision`, "e10", { approve: true });
  const body = { employee_id: "e19", plan_id: "hmo-std", start_date: "2026-12-01", dependent_ids: ["dep-e19-1", id] };
  assert.equal((await call("POST", "/hmo-enrollments", "e10", body)).status, 422);
  const ok = await call("POST", "/hmo-enrollments", "e10", { ...body, consent_ref: "Consent form, Nov 27, 2026" });
  assert.equal(ok.status, 201);
  assert.ok(ok.body.pay_item_id);
});
