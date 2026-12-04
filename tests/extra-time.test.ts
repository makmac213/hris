// Time recorded outside the schedule without approved overtime (compliance review M1; docs/extra-time.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, SEED_NOW } from "@/lib/mock-data";
import { computePayslip, periodFor } from "@/lib/payroll";
import { extraDayOf, extraTimeFor, extraTimeIn, notWorkReview, overtimeFromExtra, validateExtraDecision } from "@/lib/extratime";
import type { Database, PayrollPeriod } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import { MemoryRepository } from "@/lib/server/repo/memory";

// The sample company: e21 (8 AM to 5 PM) stayed until 6:15 PM one day with no overtime filed. Their supervisor is e09.
const admin = seed.employees.find((x) => x.role === "admin")!;
const DATE = extraTimeFor(seed, admin, SEED_NOW)[0]?.date ?? "missing";
const P: PayrollPeriod = { ...periodFor(DATE), status: "open", finalized_at: null, finalized_by: null };
const e = (id: string) => seed.employees.find((x) => x.id === id)!;
const dayOf = (db: Database) => computePayslip(db, e("e21"), P, SEED_NOW)!.days.find((d) => d.date === DATE)!;

test("engine: the stretch after the schedule is placed for approving as overtime", () => {
  const d = dayOf(seed);
  assert.equal(d.unapprovedExtraMin, 75);
  assert.equal(d.extraFrom, `${DATE}T09:00:00.000Z`, "5:00 PM Manila, the end of the schedule");
  assert.equal(d.extraTo, `${DATE}T10:15:00.000Z`, "6:15 PM, the time out");
});

test("list: the day goes to the supervisor and approver roles, never to the person", () => {
  assert.deepEqual(extraTimeFor(seed, e("e09"), SEED_NOW).map((x) => [x.employee.id, x.date, x.minutes]), [["e21", DATE, 75]]);
  assert.equal(extraTimeFor(seed, admin, SEED_NOW).length, 1);
  assert.equal(extraTimeFor(seed, e("e21"), SEED_NOW).length, 0);
  const slip = computePayslip(seed, e("e21"), P, SEED_NOW)!;
  assert.equal(slip.extraToReview, 1);
  assert.ok(slip.flags.some((f) => /outside the schedule without approved overtime, on 1 day/.test(f)));
});

test("decision: paying it as overtime adds an approved request and the pay", () => {
  const day = extraDayOf(seed, "e21", DATE, SEED_NOW)!;
  assert.deepEqual(validateExtraDecision(day, { decision: "overtime" }), {});
  const before = computePayslip(seed, e("e21"), P, SEED_NOW)!;
  const db = { ...seed, overtime_requests: [...seed.overtime_requests, overtimeFromExtra(day, "e09", SEED_NOW, "ot-x")] };
  const after = computePayslip(db, e("e21"), P, SEED_NOW)!;
  assert.equal(after.extraToReview, 0);
  assert.equal(dayOf(db).otMin, 75);
  assert.equal(dayOf(db).unapprovedExtraMin, 0);
  assert.ok(after.gross > before.gross);
  assert.equal(extraTimeIn(db, P, SEED_NOW).length, 0);
});

test("decision: not work needs a reason, stays on the record, and more time later needs a new decision", () => {
  const day = extraDayOf(seed, "e21", DATE, SEED_NOW)!;
  assert.ok(validateExtraDecision(day, { decision: "not_work", reason: "no" }).reason);
  const db = { ...seed, extra_time_reviews: [notWorkReview(day, "e09", SEED_NOW, "xt-1", "Forgot to time out")] };
  const slip = computePayslip(db, e("e21"), P, SEED_NOW)!;
  assert.equal(slip.extraToReview, 0);
  assert.equal(dayOf(db).extraNotWork, "Forgot to time out");
  assert.ok(!slip.flags.some((f) => /outside the schedule/.test(f)));
  const smaller = { ...seed, extra_time_reviews: [{ ...notWorkReview(day, "e09", SEED_NOW, "xt-1", "Forgot to time out"), minutes: 60 }] };
  assert.equal(computePayslip(smaller, e("e21"), P, SEED_NOW)!.extraToReview, 1, "covered 60 of 75 minutes");
});

test("decision: a rejected overtime request is already a decision", () => {
  const e19 = computePayslip(seed, seed.employees.find((x) => x.id === "e19")!, P, SEED_NOW)!;
  const day = e19.days.find((d) => d.unapprovedExtraMin > 0)!;
  assert.match(day.extraNotWork!, /overtime request rejected/);
  assert.equal(e19.extraToReview, 0);
});

test("decision: none to decide, or a stretch over 12 hours", () => {
  assert.ok(validateExtraDecision(null, { decision: "overtime" }).decision);
  const day = extraDayOf(seed, "e21", DATE, SEED_NOW)!;
  assert.match(validateExtraDecision({ ...day, to: "2026-11-20T00:00:00.000Z", from: "2026-11-19T10:00:00.000Z" }, { decision: "overtime" }).decision, /12 hours/);
  assert.match(validateExtraDecision({ ...day, from: null, to: null }, { decision: "overtime" }).decision, /can't be placed/);
});

// ---- API ------------------------------------------------------------------------------------

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown, now = SEED_NOW) {
  const headers: Record<string, string> = { authorization: `Bearer dev:${as}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => now);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: the supervisor lists the day and pays it as overtime; the person can't decide their own", async () => {
  const list = await call("GET", "/extra-time", "e09");
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.data.map((x: { employee_id: string; minutes: number }) => [x.employee_id, x.minutes]), [["e21", 75]]);
  assert.equal((await call("POST", "/extra-time/decision", "e21", { employee_id: "e21", work_date: DATE, decision: "overtime" })).status, 403);
  const r = await call("POST", "/extra-time/decision", "e09", { employee_id: "e21", work_date: DATE, decision: "overtime" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.overtime_request.status, "approved");
  assert.equal(r.body.overtime_request.decided_by, "e09");
  assert.equal((await call("GET", "/extra-time", "e09")).body.data.length, 0);
  assert.equal((await call("POST", "/extra-time/decision", "e09", { employee_id: "e21", work_date: DATE, decision: "overtime" })).status, 422, "already decided");
});

test("API: finalizing waits until every day is decided", async () => {
  const settled = <T extends { status: string }>(rs: T[]) => rs.map((r) => (r.status === "pending" ? { ...r, status: "rejected", decided_by: admin.id, decided_at: SEED_NOW, decision_note: "Not this time" } : r));
  resetMemoryRepo(new MemoryRepository({ ...seed, overtime_requests: settled(seed.overtime_requests), correction_requests: settled(seed.correction_requests), leave_requests: settled(seed.leave_requests) }));
  const after = "2026-12-01T03:00:00.000Z";
  const hr = seed.employees.find((x) => x.role === "hr")!.id;
  const blocked = await call("POST", `/payroll-periods/${P.id}/finalize`, hr, undefined, after);
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.match(JSON.stringify(blocked.body), /time outside the schedule/);
  const r = await call("POST", "/extra-time/decision", "e09", { employee_id: "e21", work_date: DATE, decision: "not_work", reason: "Stayed for personal reasons, not work" }, after);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.review.minutes, 75);
  const ok = await call("POST", `/payroll-periods/${P.id}/finalize`, hr, undefined, after);
  assert.ok(ok.status !== 409 || !/time outside the schedule/.test(JSON.stringify(ok.body)), JSON.stringify(ok.body));
});
