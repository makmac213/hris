// Discipline under due process: the ladder, the two notices, hearings, suspensions in payroll, privacy and the API (docs/discipline.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, TODAY } from "@/lib/mock-data";
import {
  buildCase, caseFor, caseState, decidedCase, explainedCase, heardCase, issuedNte, ladderFor, suspensionOn, validateDecision, validateNte, validateOffense, validateReport, workdaysFrom,
} from "@/lib/discipline";
import { computePayslip } from "@/lib/payroll";
import { finalPay } from "@/lib/finalpay";
import { addDays } from "@/lib/format";
import type { Database, DisciplinaryCase } from "@/lib/types";
import { scheduleFor } from "@/lib/schedule";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const NOW = `${TODAY}T02:00:00.000Z`; // 10 AM in Manila
const emp = (id: string, db: Database = seed) => db.employees.find((e) => e.id === id)!;
const kase = (id: string, db: Database = seed) => db.disciplinary_cases.find((c) => c.id === id)!;
const withCase = (c: DisciplinaryCase, db: Database = seed): Database => ({ ...db, disciplinary_cases: [...db.disciplinary_cases.filter((x) => x.id !== c.id), c] });

test("the sample company has a case at each step", () => {
  const states = new Set(seed.disciplinary_cases.map((c) => caseState(c, TODAY)));
  for (const s of ["reported", "waiting", "explained", "hearing", "decided", "dropped"]) assert.ok(states.has(s as never), s);
});

test("the ladder: earlier offenses within the reset period raise the penalty", () => {
  const second = ladderFor(seed, kase("case-e42-2"));
  assert.equal(second.n, 2);
  assert.deepEqual(second.max, { action: "suspension", days: 3 });
  assert.deepEqual(ladderFor(seed, kase("case-e43-2")).max, { action: "suspension", days: 1 });
  // Past the reset period it counts as a first offense again.
  const later = { ...kase("case-e43-2"), id: "x", incident_date: "2027-09-15" };
  assert.equal(ladderFor(seed, later).n, 1);
  // Past the end of the ladder, the last step repeats.
  const many = { ...kase("case-e43-2"), id: "y" };
  const db = withCase({ ...kase("case-e43-2"), id: "z1", incident_date: "2026-10-01", finding: "liable" }, withCase({ ...kase("case-e43-2"), id: "z2", incident_date: "2026-10-15", finding: "liable" }, withCase({ ...kase("case-e43-2"), id: "z3", incident_date: "2026-11-01", finding: "liable" })));
  assert.deepEqual(ladderFor(db, many).max, { action: "dismissal", days: null });
});

test("report: managers report on their own line only, never themselves", () => {
  const base = { employee_id: "e42", offense_type_id: "of-safety", incident_date: TODAY, description: "Propped the fire exit open for an hour." };
  assert.deepEqual(validateReport(seed, emp("e41"), base, TODAY), {});
  assert.deepEqual(validateReport(seed, emp("e39"), base, TODAY), {}, "two levels up");
  assert.ok(validateReport(seed, emp("e41"), { ...base, employee_id: "e13" }, TODAY).employee_id);
  assert.ok(validateReport(seed, emp("e42"), base, TODAY).employee_id);
  assert.ok(validateReport(seed, emp("e10"), { ...base, incident_date: addDays(TODAY, 1) }, TODAY).incident_date);
});

test("notice to explain: at least 5 calendar days, never your own case, and it states the possible penalty", () => {
  const c = kase("case-e43-2");
  const text = "You were late 7 times in November 2026. This breaks rule A-1.";
  assert.ok(validateNte(c, "e10", { nte_text: text, explanation_due: addDays(TODAY, 4) }, TODAY).explanation_due);
  assert.deepEqual(validateNte(c, "e10", { nte_text: text, explanation_due: addDays(TODAY, 5) }, TODAY), {});
  assert.ok(validateNte(c, "e43", { nte_text: text, explanation_due: addDays(TODAY, 5) }, TODAY).body);
  assert.ok(validateNte(c, "e10", { nte_text: "Late.", explanation_due: addDays(TODAY, 5) }, TODAY).nte_text);
  assert.deepEqual(issuedNte(seed, c, "e10", { nte_text: text, explanation_due: addDays(TODAY, 5) }, NOW).nte_possible_penalty, { action: "suspension", days: 1 });
});

test("decision: only after the explanation or its due date, and after a requested hearing; within the ladder", () => {
  const reasons = "The time records show it and he doesn't dispute it.";
  const issued = issuedNte(seed, kase("case-e43-2"), "e10", { nte_text: "Late 7 times in November 2026, rule A-1.", explanation_due: addDays(TODAY, 5) }, NOW);
  assert.ok(validateDecision(seed, kase("case-e43-2"), "e10", { finding: "cleared", reasons }, TODAY).body, "no notice yet");
  assert.ok(validateDecision(seed, issued, "e10", { finding: "cleared", reasons }, TODAY).body, "explanation not yet due");
  assert.deepEqual(validateDecision(seed, issued, "e10", { finding: "cleared", reasons }, addDays(TODAY, 6)), {}, "no explanation by the due date");
  const asked = explainedCase(issued, "e43", { explanation: "The bus route changed again.", hearing_requested: true }, NOW);
  assert.ok(validateDecision(seed, asked, "e10", { finding: "cleared", reasons }, TODAY).body, "hearing asked for");
  const heard = heardCase(asked, { hearing_at: NOW, held: true, notes: "Paul, Leah and Angelica. He explained the new route." });
  assert.deepEqual(validateDecision(seed, heard, "e10", { finding: "liable", penalty: { action: "suspension", days: 1 }, suspension_start: TODAY, reasons }, TODAY), {});
  assert.ok(validateDecision(seed, heard, "e10", { finding: "liable", penalty: { action: "suspension", days: 3 }, suspension_start: TODAY, reasons }, TODAY).penalty, "heavier than the ladder");
  assert.ok(validateDecision(seed, heard, "e10", { finding: "liable", penalty: { action: "written_warning", days: null }, reasons: "Late." }, TODAY).reasons);
  assert.ok(validateDecision(seed, heard, "e43", { finding: "cleared", reasons }, TODAY).body, "own case");
  // Discourtesy has no just cause: never dismissal, even when the ladder is past its end.
  const ready = kase("case-e46-1");
  assert.match(validateDecision(seed, ready, "e10", { finding: "liable", penalty: { action: "dismissal", days: null }, reasons }, TODAY).penalty!, /just cause/);
});

test("a suspension covers the next scheduled workdays and shows on the payslip, not as absences", () => {
  const e = emp("e42");
  const days = workdaysFrom(seed, e, "2026-11-18", 3);
  assert.equal(days.length, 3);
  assert.ok(days.every((d) => scheduleFor(seed, e, d).working));
  const c = kase("case-e42-2");
  assert.deepEqual([c.suspension_start, c.suspension_end], [days[0], days[2]]);
  const period = seed.payroll_periods.find((p) => p.status === "open")!;
  const slip = computePayslip(seed, e, period, NOW)!;
  const line = slip.deductions.find((d) => d.key === "suspension")!;
  assert.match(line.detail ?? "", /^3 days/);
  assert.ok(!slip.deductions.some((d) => d.key === "absent"));
  assert.ok(slip.days.filter((d) => d.suspension?.kind === "penalty").length === 3);
});

test("preventive suspension: unpaid for 30 days, paid after", () => {
  const c = kase("case-e44-1");
  assert.equal(suspensionOn(seed, "e44", c.preventive_start!)?.paid, false);
  assert.equal(suspensionOn(seed, "e44", addDays(c.preventive_start!, 29))?.paid, false);
  const longer = withCase({ ...c, preventive_end: addDays(c.preventive_start!, 44) });
  assert.equal(suspensionOn(longer, "e44", addDays(c.preventive_start!, 30))?.paid, true);
  // A decision ends it.
  const r = decidedCase(seed, c, "e10", { finding: "liable", penalty: { action: "suspension", days: 15 }, suspension_start: addDays(TODAY, 1), reasons: "She admits it. The client's report confirms 3 records." }, NOW);
  assert.equal(r.case.preventive_end, addDays(TODAY, -1));
});

test("dismissal sets the separation, and final pay sees the two notices", () => {
  const base = buildCase({ employee_id: "e46", offense_type_id: "of-theft", incident_date: "2026-11-02", description: "Took cash from the pantry fund." }, "e45", "c-theft", "org", "2026-11-03T01:00:00Z");
  let c = issuedNte(seed, base, "e10", { nte_text: "On November 2, 2026 you took P2,000 from the pantry fund. Rule C-2.", explanation_due: "2026-11-09" }, "2026-11-04T01:00:00Z");
  c = explainedCase(c, "e46", { explanation: "I meant to put it back.", hearing_requested: false }, "2026-11-08T01:00:00Z");
  const r = decidedCase(withCase(c), c, "e10", { finding: "liable", penalty: { action: "dismissal", days: null }, effective_date: TODAY, reasons: "She admits taking it; returning it later doesn't undo the breach of trust." }, NOW);
  assert.equal(r.employeePatch?.separation_reason, "just_cause");
  assert.equal(r.employeePatch?.end_date, TODAY);
  const db = withCase(r.case, { ...seed, employees: seed.employees.map((e) => (e.id === "e46" ? { ...e, ...r.employeePatch } : e)) });
  const fp = finalPay(db, emp("e46", db), TODAY, "just_cause", NOW);
  assert.ok(fp.checks.some((x) => x.ok && /Two-notice process on file/.test(x.text)));
  const without = finalPay(seed, emp("e46"), TODAY, "just_cause", NOW);
  assert.ok(without.checks.some((x) => !x.ok && /No decided discipline case/.test(x.text)));
});

test("privacy: the employee sees nothing before the notice and never the reporter; the reporter sees the state", () => {
  const before = kase("case-e43-2");
  assert.equal(caseFor(emp("e43"), before, TODAY), null);
  const after = kase("case-e48-1");
  const mine = caseFor(emp("e48"), after, TODAY) as Record<string, unknown>;
  assert.equal(mine.reported_by, undefined);
  assert.equal(mine.description, undefined);
  assert.ok(mine.nte_text);
  assert.deepEqual(Object.keys(caseFor(emp("e45"), after, TODAY)!).sort(), ["employee_id", "id", "incident_date", "offense_type_id", "reported_at", "state"]);
  assert.equal(caseFor(emp("e41"), after, TODAY), null, "another team lead");
  assert.ok(caseFor(emp("e10"), after, TODAY));
});

test("code of conduct: dismissal needs a just cause; steps don't get lighter", () => {
  const o = seed.offense_types.find((t) => t.id === "of-discourtesy")!;
  assert.deepEqual(validateOffense(seed, o), {});
  assert.ok(validateOffense(seed, { ...o, ladder: [...o.ladder, { action: "dismissal", days: null }] }).just_cause);
  assert.ok(validateOffense(seed, { ...o, ladder: [{ action: "suspension", days: 3 }, { action: "written_warning", days: null }] }).ladder);
  assert.ok(validateOffense(seed, { ...o, id: undefined, code: "A-1" }).code);
});

// ---- API ----

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown, now = NOW) {
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers: { authorization: `Bearer dev:${as}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), () => now);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: a case from report to decision, with a hearing", async () => {
  const r = await call("POST", "/cases", "e41", { employee_id: "e42", offense_type_id: "of-safety", incident_date: TODAY, description: "Propped the fire exit open for an hour during the night shift.", witnesses: "Security log" });
  assert.equal(r.status, 201);
  const id = r.body.id;
  assert.equal((await call("POST", "/cases", "e41", { employee_id: "e13", offense_type_id: "of-safety", incident_date: TODAY, description: "Not on my team at all." })).status, 422);
  assert.equal((await call("GET", `/cases/${id}`, "e42")).status, 404, "not told yet");
  assert.equal((await call("POST", `/cases/${id}/nte`, "e41", { nte_text: "x".repeat(30), explanation_due: addDays(TODAY, 5) })).status, 403);
  assert.equal((await call("POST", `/cases/${id}/nte`, "e10", { nte_text: "On Nov 27 you propped the fire exit open. Rule D-1.", explanation_due: addDays(TODAY, 3) })).status, 422);
  const nte = await call("POST", `/cases/${id}/nte`, "e10", { nte_text: "On Nov 27 you propped the fire exit open. Rule D-1.", explanation_due: addDays(TODAY, 5) });
  assert.equal(nte.status, 200);
  assert.deepEqual(nte.body.nte_possible_penalty, { action: "written_warning", days: null });
  const ntf = await call("GET", "/notifications", "e42");
  assert.ok(ntf.body.data.some((n: { kind: string }) => n.kind === "nte_issued"));

  const seen = await call("GET", `/cases/${id}`, "e42");
  assert.equal(seen.status, 200);
  assert.equal(seen.body.reported_by, undefined);
  assert.equal((await call("POST", `/cases/${id}/decision`, "e10", { finding: "cleared", reasons: "Nothing to it after all, we checked." })).status, 409, "explanation not yet due");
  assert.equal((await call("POST", `/cases/${id}/explanation`, "e42", { explanation: "The aircon broke and it was too hot.", hearing_requested: true })).status, 200);
  assert.equal((await call("POST", `/cases/${id}/decision`, "e10", { finding: "cleared", reasons: "Nothing to it after all, we checked." })).status, 409, "hearing asked for");

  const at = `${addDays(TODAY, 2)}T02:00:00.000Z`;
  assert.equal((await call("POST", `/cases/${id}/hearing`, "e10", { hearing_at: at, hearing_place: "Room 3" })).status, 200);
  assert.equal((await call("POST", `/cases/${id}/hearing`, "e10", { hearing_at: at, held: true, notes: "Kristine, Leah, Angelica. Facilities confirmed the aircon was down." })).status, 422, "not yet happened");
  const later = `${addDays(TODAY, 2)}T05:00:00.000Z`;
  assert.equal((await call("POST", `/cases/${id}/hearing`, "e10", { hearing_at: at, held: true, notes: "Kristine, Leah, Angelica. Facilities confirmed the aircon was down." }, later)).status, 200);
  assert.equal((await call("POST", `/cases/${id}/decision`, "e10", { finding: "liable", penalty: { action: "suspension", days: 3 }, suspension_start: addDays(TODAY, 3), reasons: "The exit was open and the log shows an hour." }, later)).status, 422, "first offense: written warning at most");
  const d = await call("POST", `/cases/${id}/decision`, "e10", { finding: "liable", penalty: { action: "written_warning", days: null }, reasons: "The exit was open for an hour. The broken aircon explains it but a fire exit isn't for cooling." }, later);
  assert.equal(d.status, 200);
  assert.equal(d.body.state, "decided");
  assert.ok((await call("GET", "/notifications", "e42")).body.data.some((n: { kind: string }) => n.kind === "case_decided"));
  const rep = await call("GET", `/cases/${id}`, "e41");
  assert.deepEqual([rep.body.state, rep.body.description], ["decided", undefined]);
  assert.equal((await call("GET", `/cases/${id}`, "e43")).status, 404);
});

test("API: lists by viewer; the code of conduct is HR's", async () => {
  const all = await call("GET", "/cases", "e10");
  assert.equal(all.body.data.length, seed.disciplinary_cases.length);
  const mine = await call("GET", "/cases", "e43");
  assert.deepEqual(mine.body.data.map((c: { id: string }) => c.id), ["case-e43-1"], "the new report isn't shown yet");
  const waiting = await call("GET", "/cases?state=explained", "e10");
  assert.ok(waiting.body.data.every((c: { state: string }) => c.state === "explained"));
  assert.equal((await call("GET", "/offense-types", "e43")).status, 200);
  assert.equal((await call("POST", "/offense-types", "e43", { code: "E-1", name: "x", category: "other", gravity: "minor", ladder: [{ action: "verbal_warning" }] })).status, 403);
  assert.equal((await call("POST", "/offense-types", "e10", { code: "E-1", name: "Vaping indoors", category: "safety", gravity: "minor", ladder: [{ action: "written_warning" }, { action: "dismissal" }] })).status, 422);
  const ok = await call("POST", "/offense-types", "e10", { code: "E-1", name: "Vaping indoors", category: "safety", gravity: "minor", ladder: [{ action: "written_warning" }, { action: "suspension", days: 1 }] });
  assert.equal(ok.status, 201);
});
