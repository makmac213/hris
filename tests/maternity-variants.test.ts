// Maternity leave by case, days given to the father or a caregiver, and the unpaid extension (RA 11210).
// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { seed, SEED_NOW, TODAY } from "@/lib/mock-data";
import { addDays } from "@/lib/format";
import {
  ALLOCATED_MATERNITY_ID, MATERNITY_EXTENSION_ID, MATERNITY_ID, allocatedMaternityLeft, isStatutoryType, leaveByDate, maternityLimit, validateLeave,
} from "@/lib/leave";
import { newClaim } from "@/lib/maternity";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import type { Database, LeaveRequest } from "@/lib/types";

const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const type = (id: string) => seed.leave_types.find((t) => t.id === id)!;
const MAT = type(MATERNITY_ID), EXT = type(MATERNITY_EXTENSION_ID), ALLOC = type(ALLOCATED_MATERNITY_ID);
// A mother with no leave on file in the window, and a colleague who can receive days.
const MOTHER = "e13", FATHER = "e16";
const START = "2027-01-04";
const endFor = (days: number) => addDays(START, days - 1);
const lr = (over: Partial<LeaveRequest>): LeaveRequest => ({
  id: `t-${Math.random()}`, employee_id: MOTHER, leave_type_id: MATERNITY_ID, start_date: START, end_date: endFor(105), half_day: false, half_day_part: null,
  reason: "Due date", status: "approved", filed_at: SEED_NOW, decided_by: "e06", decided_at: SEED_NOW, decision_note: null, ...over,
});
const withLeave = (...rows: LeaveRequest[]): Database => ({ ...seed, leave_requests: [...seed.leave_requests, ...rows] });

test("the new statutory types are on the seed list, and the extension is unpaid", () => {
  assert.ok(MAT && EXT && ALLOC);
  assert.equal(EXT.paid, false);
  assert.equal(ALLOC.paid, true);
  assert.ok(isStatutoryType({ id: "uuid-1", name: "Maternity leave", statutory: true }, MATERNITY_ID), "a database id still matches by name");
  assert.ok(!isStatutoryType({ id: "uuid-2", name: "Maternity leave", statutory: false }, MATERNITY_ID), "a company type with the same name doesn't");
});

test("maternity leave by case: 105, 120 for a solo parent, 60 after a miscarriage", () => {
  const v = (days: number, kind: "live_birth" | "solo_parent" | "miscarriage") => validateLeave(seed, emp(MOTHER), MAT, START, endFor(days), false, TODAY, null, { maternity_kind: kind });
  assert.deepEqual(v(105, "live_birth"), {});
  assert.ok(v(106, "live_birth").type);
  assert.deepEqual(v(120, "solo_parent"), {}, "a solo parent can file 120 days");
  assert.ok(v(121, "solo_parent").type);
  assert.deepEqual(v(60, "miscarriage"), {});
  assert.ok(v(61, "miscarriage").type);
  assert.equal(maternityLimit({ ...MAT, days: 110 }, { maternity_kind: "solo_parent" }), 125, "a company's extra days apply to every case");
});

test("days given to the father come off the mother's leave, up to 7, never after a miscarriage", () => {
  const v = (days: number, m: Parameters<typeof validateLeave>[8]) => validateLeave(seed, emp(MOTHER), MAT, START, endFor(days), false, TODAY, null, m);
  assert.deepEqual(v(98, { maternity_kind: "live_birth", allocated_days: 7, allocated_to: FATHER }), {});
  assert.ok(v(105, { maternity_kind: "live_birth", allocated_days: 7, allocated_to: FATHER }).type, "105 less 7 is 98");
  assert.deepEqual(v(113, { maternity_kind: "solo_parent", allocated_days: 7, allocated_to: null }), {}, "to someone outside the company");
  assert.ok(v(97, { maternity_kind: "live_birth", allocated_days: 8, allocated_to: FATHER }).allocated_days);
  assert.ok(v(60, { maternity_kind: "miscarriage", allocated_days: 3, allocated_to: FATHER }).allocated_days);
  assert.ok(v(98, { maternity_kind: "live_birth", allocated_days: 7, allocated_to: MOTHER }).allocated_to, "not to herself");
});

test("allocated maternity leave: only what the mother gave, on top of paternity leave", () => {
  const father = emp(FATHER);
  const d1 = "2027-01-11", d7 = "2027-01-19"; // Monday to the next Tuesday: 7 workdays
  assert.ok(validateLeave(seed, father, ALLOC, d1, d7, false, TODAY).type, "nothing given yet");
  const db = withLeave(lr({ allocated_days: 7, allocated_to: FATHER, maternity_kind: "live_birth", end_date: endFor(98) }));
  assert.equal(allocatedMaternityLeft(db, FATHER), 7);
  assert.deepEqual(validateLeave(db, father, ALLOC, d1, d7, false, TODAY), {});
  assert.ok(validateLeave(db, father, ALLOC, d1, "2027-01-20", false, TODAY).type, "8 days is more than given");
  const used = withLeave(...db.leave_requests.slice(-1), lr({ employee_id: FATHER, leave_type_id: ALLOCATED_MATERNITY_ID, start_date: d1, end_date: "2027-01-13", status: "pending" }));
  assert.equal(allocatedMaternityLeft(used, FATHER), 4, "3 already asked for");
  const rejected = withLeave(lr({ allocated_days: 7, allocated_to: FATHER, status: "rejected" }));
  assert.equal(allocatedMaternityLeft(rejected, FATHER), 0, "a rejected maternity request gives nothing");
});

test("the extension starts the day after maternity leave, up to 30 days, unpaid in payroll", () => {
  const mother = emp(MOTHER);
  const end = endFor(105);
  const db = withLeave(lr({ maternity_kind: "live_birth" }));
  assert.deepEqual(validateLeave(db, mother, EXT, addDays(end, 1), addDays(end, 30), false, TODAY), {});
  assert.ok(validateLeave(db, mother, EXT, addDays(end, 1), addDays(end, 31), false, TODAY).type);
  assert.ok(validateLeave(db, mother, EXT, addDays(end, 3), addDays(end, 10), false, TODAY).start, "must follow right after");
  assert.ok(validateLeave(seed, mother, EXT, addDays(end, 1), addDays(end, 10), false, TODAY).start, "no maternity leave to extend");
  const lost = withLeave(lr({ maternity_kind: "miscarriage", end_date: endFor(60) }));
  assert.ok(validateLeave(lost, mother, EXT, addDays(endFor(60), 1), addDays(endFor(60), 5), false, TODAY).type, "only after a live birth");
  const both = withLeave(lr({ maternity_kind: "live_birth" }), lr({ leave_type_id: MATERNITY_EXTENSION_ID, start_date: addDays(end, 1), end_date: addDays(end, 30) }));
  const days = leaveByDate(both, MOTHER);
  const firstWorkday = [...days.keys()].find((d) => d > end)!;
  assert.equal(days.get(firstWorkday)!.paid, false, "extension days are unpaid");
});

test("an SSS claim takes the case from the request", () => {
  const r = lr({ maternity_kind: "solo_parent", end_date: endFor(120) });
  assert.equal(newClaim(withLeave(r), r, "mat-x", SEED_NOW).kind, "solo_parent");
});

async function call(as: string, method: string, path: string, body?: unknown) {
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers: { authorization: `Bearer dev:${as}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: a solo parent files 120 days, gives 7 to the father, and he files them", async () => {
  resetMemoryRepo();
  const mat = await call(MOTHER, "POST", "/leave-requests", { leave_type_id: MATERNITY_ID, start_date: START, end_date: endFor(113), reason: "Due date in January", maternity_kind: "solo_parent", allocated_days: 7, allocated_to: FATHER });
  assert.equal(mat.status, 201, JSON.stringify(mat.body));
  assert.equal(mat.body.maternity_kind, "solo_parent");
  assert.equal(mat.body.allocated_days, 7);
  const too = await call(FATHER, "POST", "/leave-requests", { leave_type_id: ALLOCATED_MATERNITY_ID, start_date: "2027-01-11", end_date: "2027-01-20", reason: "Caring for the baby" });
  assert.equal(too.status, 422, "8 workdays is more than the 7 given");
  const ok = await call(FATHER, "POST", "/leave-requests", { leave_type_id: ALLOCATED_MATERNITY_ID, start_date: "2027-01-11", end_date: "2027-01-19", reason: "Caring for the baby" });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const other = await call(FATHER, "POST", "/leave-requests", { leave_type_id: "lt-vl", start_date: "2027-02-01", end_date: "2027-02-01", reason: "Errand", maternity_kind: "solo_parent", allocated_days: 3 });
  assert.equal(other.body.maternity_kind ?? null, null, "maternity details are dropped on other leave");
});
