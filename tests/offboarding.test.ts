// Offboarding: resignations, clearance, final pay deadlines, assets and certificates of employment (docs/offboarding.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, TODAY } from "@/lib/mock-data";
import {
  canTick, caseItems, clearanceFor, coeDue, coeText, financeFacts, offboardingAlerts, openPoints, positions, readyToClose, separatedWithoutCase, validateAccept, validateAsset,
  validateCoe, validateResignation,
} from "@/lib/offboarding";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const NOW = `${TODAY}T02:00:00.000Z`;
const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const kase = (id: string) => seed.offboarding_cases.find((k) => k.id === id)!;

test("resignation: 30 days' notice from the letter, unless they ask for less (Art. 300)", () => {
  const input = { letter_date: TODAY, proposed_last_day: "2026-12-20" };
  assert.match(validateResignation(seed, emp("e16"), input, TODAY).proposed_last_day, /At least 30 days.*Dec 27, 2026/);
  assert.deepEqual(validateResignation(seed, emp("e16"), { ...input, short_notice: true }, TODAY), {});
  assert.deepEqual(validateResignation(seed, emp("e16"), { ...input, proposed_last_day: "2026-12-27" }, TODAY), {});
  assert.ok(validateResignation(seed, emp("e16"), { ...input, letter_date: "2026-12-01" }, TODAY).letter_date, "a future letter");
  assert.match(validateResignation(seed, emp("e47"), input, TODAY).body, /already with HR/);
  assert.match(validateResignation(seed, emp("e13"), input, TODAY).body, /last day is already set/);
});

test("accepting a short notice needs a waiver; nobody accepts their own", () => {
  const r = seed.resignations.find((x) => x.id === "rsg-e47")!;
  assert.match(validateAccept(emp("e10"), r, { last_day: "2026-12-12" }).waiver_note, /Less than 30 days/);
  assert.deepEqual(validateAccept(emp("e10"), r, { last_day: "2026-12-12", waiver_note: "Agreed with Angelica; her queue is covered." }), {});
  assert.deepEqual(validateAccept(emp("e10"), r, { last_day: "2026-12-25" }), {});
  assert.ok(validateAccept(emp("e41"), r, { last_day: "2026-12-25" }).body, "a manager");
});

test("clearance: standard items, a return item per asset, and the client roster for agents", () => {
  const titles = (id: string) => clearanceFor(seed, emp(id), "x", "org", () => "i").map((i) => `${i.area}:${i.title}`);
  const carlo = titles("e13");
  assert.ok(carlo.includes("it:Return MacBook Pro 14 (M3)"));
  assert.ok(carlo.includes("admin:Return Company ID") && carlo.includes("admin:Return Makati office access card"));
  assert.ok(!carlo.some((t) => t.includes("roster")), "not on a client account");
  const liza = titles("e47");
  assert.ok(liza.includes("team:Take them off the Bluefin Health roster"));
  assert.ok(liza.includes("it:Return Jabra Evolve2 40"));
  const none = titles("e19");
  assert.ok(none.includes("admin:Return the company ID"), "no ID on record still asks for it");
});

test("who ticks what: the manager for Team, admin for IT and Admin, HR for Finance and HR; never the person", () => {
  const k = kase("obc-e13");
  const items = caseItems(seed, k.id);
  const team = items.find((i) => i.area === "team")!;
  const it = items.find((i) => i.area === "it")!;
  const fin = items.find((i) => i.area === "finance")!;
  assert.ok(canTick(seed, emp("e06"), k, team));
  assert.ok(!canTick(seed, emp("e06"), k, it));
  assert.ok(canTick(seed, emp("e04"), k, it) && !canTick(seed, emp("e10"), k, it), "IT is admin's");
  assert.ok(canTick(seed, emp("e10"), k, fin));
  assert.ok(!canTick(seed, emp("e13"), k, fin));
});

test("finance items show loans and open claims; clearance never holds final pay", () => {
  const f = financeFacts(seed, emp("e13"), TODAY);
  assert.equal(f.loans.length, 1);
  assert.ok(f.loans[0].balance > 0);
  const k = kase("obc-e13");
  assert.equal(k.final_pay_due, "2027-01-08", "30 days after the last day, whatever the clearance");
  assert.deepEqual(openPoints(seed, k).slice(1), ["final pay", "BIR Form 2316"]);
  assert.ok(!readyToClose(seed, k));
  assert.ok(kase("obc-e51").closed_at);
});

test("alerts: resignations waiting, separations without a case, COE due, the manager's items", () => {
  const hr = offboardingAlerts(seed, emp("e10"), TODAY).map((a) => a.text);
  assert.ok(hr.some((t) => /Liza Manalo resigned.*shorter notice/.test(t)));
  assert.ok(hr.some((t) => /Bea Robles was separated \(redundancy/.test(t)));
  assert.ok(hr.some((t) => /Miguel Ramos asked for a certificate.*Nov 28, 2026/.test(t)));
  assert.deepEqual(separatedWithoutCase(seed, TODAY).map((e) => e.id), ["e52"]);
  assert.deepEqual(offboardingAlerts(seed, emp("e06"), TODAY).map((a) => a.text), [], "Priya ticked her item");
  const late = offboardingAlerts(seed, emp("e10"), "2027-01-02").find((a) => a.text.startsWith("Carlo"));
  assert.match(late!.text, /due Jan 8, 2027/);
});

test("assets: unique serials, someone still with the company, and when they got it", () => {
  assert.deepEqual(validateAsset(seed, { kind: "headset", name: "Jabra Evolve2 40", serial: "JB-40-1", value: 6500 }), {});
  assert.ok(validateAsset(seed, { kind: "laptop", name: "ThinkPad", serial: "pf4n2k8q", value: 1 }).serial);
  assert.ok(validateAsset(seed, { kind: "laptop", name: "ThinkPad", value: 1, employee_id: "e49", issued_on: TODAY }).employee_id);
  assert.ok(validateAsset(seed, { kind: "laptop", name: "ThinkPad", value: 1, employee_id: "e16" }).issued_on);
});

test("the certificate states positions and dates, pay only when asked, never the reason for leaving", () => {
  const issued = seed.coe_requests.find((r) => r.id === "coe-e42")!;
  assert.match(issued.text!, /KRISTINE DIZON has been employed by Halden Technologies, Inc\. from March 11, 2024 to the present, as Customer Service Representative\. Their basic monthly salary is/);
  const former = seed.coe_requests.find((r) => r.id === "coe-e49")!;
  const text = coeText(seed, former, "COE-2026-0002", TODAY, emp("e10"));
  assert.match(text, /was employed .* to March 31, 2026/);
  assert.doesNotMatch(text, /salary|resign/i);
  assert.equal(coeDue(former), "2026-11-30");
  assert.ok(positions(seed, emp("e12")).length >= 1);
  assert.match(validateCoe(seed, emp("e16"), "e16", { purpose: "visa" }).body, /already with HR/);
  assert.ok(validateCoe(seed, emp("e42"), "e43", { purpose: "a loan" }).body, "only HR asks for someone else");
});

// ---- API ----

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown, now = NOW) {
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers: { authorization: `Bearer dev:${as}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), () => now);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: resign, HR accepts with a waiver, and the case opens with its clearance", async () => {
  const r = await call("POST", "/resignations", "e42", { letter_date: TODAY, proposed_last_day: "2026-12-15", short_notice: true, reason: "Studying abroad." });
  assert.equal(r.status, 201);
  assert.deepEqual((await call("GET", "/resignations", "e41")).body.data.map((x: { employee_id: string }) => x.employee_id).sort(), ["e42", "e47"], "their manager sees the team's");
  assert.equal((await call("GET", "/resignations", "e43")).body.data.length, 0);
  assert.equal((await call("POST", `/resignations/${r.body.id}/accept`, "e10", { last_day: "2026-12-15" })).status, 422);
  const a = await call("POST", `/resignations/${r.body.id}/accept`, "e10", { last_day: "2026-12-15", waiver_note: "Agreed; the account is overstaffed in December." });
  assert.equal(a.status, 200);
  assert.equal(a.body.case.final_pay_due, "2027-01-14");
  const k = await call("GET", `/offboarding/${a.body.case.id}`, "e41");
  assert.ok(k.body.items.some((i: { title: string }) => i.title === "Take them off the Northwind Mobile roster"));
  assert.ok(k.body.items.some((i: { title: string }) => i.title === "Return Jabra Evolve2 40"));
  assert.equal(k.body.finance, undefined, "the manager doesn't see loans");
  assert.equal((await call("POST", `/resignations/${r.body.id}/withdraw`, "e42")).status, 409, "accepted already");
  const emp42 = await call("GET", "/employees/e42", "e10");
  assert.equal(emp42.body.end_date, "2026-12-15");
});

test("API: ticking a return item returns the asset; the case closes when nothing is left", async () => {
  const k = (await call("GET", "/offboarding/obc-e13", "e10")).body;
  const laptop = k.items.find((i: { title: string }) => i.title === "Return MacBook Pro 14 (M3)");
  assert.equal((await call("POST", `/offboarding/obc-e13/items/${laptop.id}`, "e06", { done: true })).status, 409, "IT is admin's");
  assert.equal((await call("POST", `/offboarding/obc-e13/items/${laptop.id}`, "e13", { done: true })).status, 409, "the person never ticks their own");
  const t = await call("POST", `/offboarding/obc-e13/items/${laptop.id}`, "e04", { done: true });
  assert.equal(t.status, 200);
  const assets = await call("GET", "/assets?employee_id=e13", "e10");
  assert.ok(!assets.body.data.some((a: { id: string }) => a.id === "ast-mbp-01"));
  for (const i of t.body.items.filter((x: { done_at: string | null }) => !x.done_at)) {
    const who = i.owner === "admin" ? "e04" : i.owner === "manager" ? "e06" : "e10";
    assert.equal((await call("POST", `/offboarding/obc-e13/items/${i.id}`, who, { done: true })).status, 200, i.title);
  }
  assert.equal((await call("POST", "/offboarding/obc-e13/form-2316", "e10", { given_on: TODAY })).body.closed_at, null);
  assert.equal((await call("POST", "/offboarding/obc-e13/final-pay", "e10", { released_on: "2026-12-01", amount: 41000 })).status, 422, "a future date");
  const done = await call("POST", "/offboarding/obc-e13/final-pay", "e10", { released_on: TODAY, amount: 41000 });
  assert.ok(done.body.closed_at);
});

test("API: the person sees their case without exit interview notes", async () => {
  const mine = await call("GET", "/offboarding/obc-e13", "e13");
  assert.equal(mine.status, 200);
  assert.equal(mine.body.exit_interview, null);
  assert.equal((await call("GET", "/offboarding/obc-e13", "e16")).status, 404);
  assert.ok((await call("GET", "/offboarding/obc-e13", "e10")).body.exit_interview);
  assert.deepEqual((await call("GET", "/offboarding", "e06")).body.data.map((k: { id: string }) => k.id), ["obc-e13"]);
});

test("API: a separation recorded on the profile opens a case; HR starts one for an old separation", async () => {
  const s = await call("POST", "/employees/e48/separation", "e10", { last_day: "2026-12-31", reason: "just_cause" });
  assert.equal(s.status, 200);
  assert.ok(s.body.offboarding_case_id);
  const started = await call("POST", "/offboarding", "e10", { employee_id: "e52" });
  assert.equal(started.status, 201);
  assert.equal((await call("POST", "/offboarding", "e10", { employee_id: "e52" })).status, 409);
  assert.equal((await call("POST", "/offboarding", "e10", { employee_id: "e16" })).status, 409, "no separation recorded");
});

test("API: request and issue a certificate; HR records one for a former employee", async () => {
  const r = await call("POST", "/coe-requests", "e19", { purpose: "a car loan", include_pay: true });
  assert.equal(r.status, 201);
  assert.equal(r.body.due, "2026-11-30");
  assert.equal((await call("POST", `/coe-requests/${r.body.id}/issue`, "e19")).status, 403);
  const i = await call("POST", `/coe-requests/${r.body.id}/issue`, "e10");
  assert.equal(i.body.number, "COE-2026-0002");
  assert.match(i.body.text, /ISABEL NAVARRO/);
  assert.equal((await call("POST", "/coe-requests", "e19", { employee_id: "e16", purpose: "x loan" })).status, 409);
  assert.equal((await call("POST", "/coe-requests", "e10", { employee_id: "e50", purpose: "a new job" })).status, 201);
  assert.deepEqual((await call("GET", "/coe-requests", "e19")).body.data.map((x: { employee_id: string }) => x.employee_id), ["e19"]);
});

test("API: the asset register; moving an asset records the return", async () => {
  const a = await call("POST", "/assets", "e10", { kind: "headset", name: "Jabra Evolve2 40", serial: "JB-40-777", value: 6500, employee_id: "e53", issued_on: TODAY });
  assert.equal(a.status, 201);
  assert.equal((await call("POST", "/assets", "e41", { kind: "headset", name: "x", value: 1 })).status, 403);
  const moved = await call("PATCH", `/assets/${a.body.id}`, "e10", { employee_id: null });
  assert.deepEqual([moved.body.employee_id, moved.body.issued_on, moved.body.returned_on], [null, null, TODAY]);
  assert.deepEqual((await call("GET", "/assets", "e42")).body.data.map((x: { id: string }) => x.id).sort(), ["ast-hs-01", "ast-tp-01"]);
});
