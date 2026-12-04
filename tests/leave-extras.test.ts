// Half-day mornings and afternoons, the team leave calendar and SSS maternity benefit tracking.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, SEED_NOW, TODAY } from "@/lib/mock-data";
import { leaveByDate, validateLeave } from "@/lib/leave";
import { awayByDay, calendarPeople, cellLabel, leaveCalendar, monthDays, scopesFor } from "@/lib/leave-calendar";
import { benefitAmount, claimStatus, newClaim, salaryDifferential, suggestedMsc, untracked, validateClaim } from "@/lib/maternity";
import { visibleTo } from "@/lib/visibility";
import type { Database, LeaveRequest, MaternityClaim } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const VL = seed.leave_types.find((t) => t.id === "lt-vl")!;
const DAY = "2026-12-02"; // a Wednesday
const lr = (over: Partial<LeaveRequest>): LeaveRequest => ({ id: `t-${Math.random()}`, employee_id: "e13", leave_type_id: "lt-vl", start_date: DAY, end_date: DAY, half_day: false, half_day_part: null, reason: "x", status: "approved", filed_at: SEED_NOW, decided_by: "e06", decided_at: SEED_NOW, decision_note: null, ...over });
const withLeave = (...rows: LeaveRequest[]): Database => ({ ...seed, leave_requests: [...seed.leave_requests, ...rows] });

test("a half day needs a morning or an afternoon, and the other half stays free", () => {
  assert.ok(validateLeave(seed, emp("e13"), VL, DAY, DAY, true, TODAY).half, "no part given");
  assert.deepEqual(validateLeave(seed, emp("e13"), VL, DAY, DAY, true, TODAY, "am"), {});
  const db = withLeave(lr({ half_day: true, half_day_part: "am" }));
  assert.deepEqual(validateLeave(db, emp("e13"), VL, DAY, DAY, true, TODAY, "pm"), {}, "the afternoon is still free");
  assert.ok(validateLeave(db, emp("e13"), VL, DAY, DAY, true, TODAY, "am").start, "the morning is taken");
  assert.ok(validateLeave(db, emp("e13"), VL, DAY, DAY, false, TODAY).start, "a whole day overlaps");
});

test("a morning and an afternoon on the same day count as a whole day", () => {
  const db = withLeave(lr({ id: "a", half_day: true, half_day_part: "am" }), lr({ id: "b", half_day: true, half_day_part: "pm" }));
  const d = leaveByDate(db, "e13").get(DAY)!;
  assert.equal(d.half, false);
  const one = leaveByDate(withLeave(lr({ half_day: true, half_day_part: "am" })), "e13").get(DAY)!;
  assert.equal(one.half, true);
  assert.equal(one.part, "am");
});

test("calendar scopes: HR sees everyone, managers their reports, everyone their team", () => {
  assert.deepEqual(scopesFor(seed, emp("e10")), ["team", "reports", "everyone"]);
  assert.deepEqual(scopesFor(seed, emp("e41")), ["team", "reports"]);
  assert.deepEqual(scopesFor(seed, emp("e42")), ["team"]);
  const team = calendarPeople(seed, emp("e42"), "team").map((e) => e.id);
  assert.ok(team.includes("e42") && team.includes("e43"), "self and teammates under the same lead");
  assert.ok(!team.includes("e41"), "not the lead");
  assert.deepEqual(calendarPeople(seed, emp("e42"), "everyone"), [], "only admin, HR and operations see everyone");
});

test("calendar days: workday leave skips weekends; maternity counts every day; pending shows unless approved", () => {
  const month = "2026-12";
  const days = monthDays(month);
  assert.equal(days.length, 31);
  const rows = leaveCalendar(seed, seed.employees, days[0], days.at(-1)!);
  const bea = rows.find((r) => r.employee.id === "e32")!;
  assert.ok(bea.days["2026-12-12"], "maternity leave covers Saturdays");
  const miguel = rows.find((r) => r.employee.id === "e16")!;
  assert.equal(miguel.days["2026-12-21"].status, "pending");
  assert.equal(cellLabel(miguel.days["2026-12-21"]), "VL");
  const away = awayByDay(rows, days);
  assert.equal(away[days.indexOf("2026-12-21")], 1, "pending leave isn't counted as away");
});

test("teammates see each other's approved leave as dates only", () => {
  const db = withLeave(lr({ id: "peer", employee_id: "e43", start_date: DAY, end_date: DAY, reason: "Private" }));
  const seen = visibleTo(db, emp("e42"), SEED_NOW).leave_requests.find((r) => r.id === "peer")!;
  assert.equal(seen.reason, "");
  assert.equal(seen.leave_type_id, "");
  const row = leaveCalendar(visibleTo(db, emp("e42"), SEED_NOW), [emp("e43")], DAY, DAY)[0];
  assert.equal(row.days[DAY].type, null);
  assert.equal(cellLabel(row.days[DAY]), "Off");
  // Someone on another team sees nothing.
  assert.ok(!visibleTo(db, emp("e13"), SEED_NOW).leave_requests.some((r) => r.id === "peer"));
  // The manager sees the type and reason.
  assert.equal(visibleTo(db, emp("e41"), SEED_NOW).leave_requests.find((r) => r.id === "peer")!.reason, "Private");
});

test("maternity benefit: the six highest salary credits over 180 days, capped at the ₱20,000 regular credit", () => {
  assert.equal(benefitAmount({ kind: "live_birth", msc_basis: 20000 }), 70000);
  assert.equal(benefitAmount({ kind: "live_birth", msc_basis: 35000 }), 70000, "the MPF part above ₱20,000 doesn't count");
  assert.equal(benefitAmount({ kind: "solo_parent", msc_basis: 20000 }), 80000);
  assert.equal(benefitAmount({ kind: "miscarriage", msc_basis: 15000 }), 30000);
  assert.ok(suggestedMsc(seed, "e32") > 0 && suggestedMsc(seed, "e32") <= 20000);
});

test("maternity steps run in order with their due dates, and the differential is full pay less the benefit", () => {
  const c = seed.maternity_claims[0];
  const s = claimStatus(seed, c, TODAY);
  assert.equal(s.step, "advance");
  assert.ok(s.due && !s.overdue);
  assert.ok(s.differential > 0);
  assert.equal(salaryDifferential(seed, { ...c, differential_exempt: true }), 0);
  const next = (p: Partial<MaternityClaim>) => validateClaim({ ...c, ...p }, TODAY);
  assert.ok(next({ advanced_on: TODAY, advance_amount: null }).advance_amount);
  assert.ok(next({ claim_filed_on: TODAY }).claim_filed_on, "file after the advance");
  assert.ok(next({ advanced_on: TODAY, advance_amount: 70000, claim_filed_on: TODAY }).actual_delivery, "filing needs the delivery date");
  assert.ok(next({ notified_sss_on: "2099-01-01" }).notified_sss_on, "not in the future");
  const done = { ...c, advanced_on: TODAY, advance_amount: 70000, actual_delivery: TODAY, claim_filed_on: TODAY, reimbursed_on: TODAY, reimbursed_amount: 65000 };
  assert.deepEqual(validateClaim(done, TODAY), {});
  const ds = claimStatus(seed, done, TODAY);
  assert.equal(ds.step, "done");
  assert.equal(ds.shortfall, 5000);
});

test("approved maternity leave without a claim is listed to start tracking", () => {
  assert.deepEqual(untracked(seed), []);
  const db = withLeave(lr({ id: "mat-new", employee_id: "e53", leave_type_id: "lt-maternity", start_date: "2027-01-04", end_date: "2027-04-18" }));
  assert.deepEqual(untracked(db).map((r) => r.id), ["mat-new"]);
  const c = newClaim(db, untracked(db)[0], "m2", SEED_NOW);
  assert.equal(c.expected_delivery, "2027-01-04");
  assert.equal(c.kind, "live_birth");
});

// ---- API ----

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown) {
  const headers: Record<string, string> = { authorization: `Bearer dev:${as}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: filing a half day asks for the morning or the afternoon", async () => {
  const base = { leave_type_id: "lt-vl", start_date: "2026-12-09", end_date: "2026-12-09", half_day: true, reason: "Errand" };
  const r = await call("POST", "/leave-requests", "e13", base);
  assert.equal(r.status, 422);
  assert.ok(r.body.error.details.half);
  const ok = await call("POST", "/leave-requests", "e13", { ...base, half_day_part: "am" });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.half_day_part, "am");
  assert.equal((await call("POST", "/leave-requests", "e13", { ...base, half_day_part: "pm" })).status, 201, "the afternoon is still free");
});

test("API: leave calendar by scope", async () => {
  const mine = await call("GET", "/leave-calendar?month=2026-12", "e42");
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.scopes, ["team"]);
  assert.equal((await call("GET", "/leave-calendar?month=2026-12&scope=everyone", "e42")).status, 403);
  const all = await call("GET", "/leave-calendar?month=2026-12&scope=everyone", "e10");
  const bea = all.body.data.find((r: { employee_id: string }) => r.employee_id === "e32");
  assert.equal(bea.days[0].leave_type, "Maternity leave");
});

test("API: maternity claims for HR; the person reads their own; nobody records their own", async () => {
  const list = await call("GET", "/maternity-claims", "e10");
  assert.equal(list.body.data[0].step, "advance");
  assert.equal((await call("GET", "/maternity-claims", "e32")).body.data.length, 1);
  assert.equal((await call("GET", "/maternity-claims", "e13")).body.data.length, 0);
  const r = await call("PATCH", "/maternity-claims/mat-1", "e10", { advanced_on: TODAY, advance_amount: 70000 });
  assert.equal(r.status, 200);
  assert.equal(r.body.step, "file");
  assert.equal((await call("PATCH", "/maternity-claims/mat-1", "e10", { reimbursed_on: TODAY })).status, 422);
  assert.equal((await call("PATCH", "/maternity-claims/mat-1", "e32", { note: "x" })).status, 403);
  assert.equal((await call("POST", "/maternity-claims", "e10", { leave_request_id: "lv-14" })).status, 409, "already tracked");
  assert.equal((await call("POST", "/maternity-claims", "e10", { leave_request_id: "lv-1" })).status, 422, "not maternity leave");
});
