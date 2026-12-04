// Default rest days, shift rotations and holidays by branch (docs/scheduling-rotations.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, SEED_NOW, TODAY } from "@/lib/mock-data";
import { addDays } from "@/lib/format";
import { holidayFor, holidayListBlock, isDayOff, missingHolidayYears, validateHoliday } from "@/lib/holidays";
import { workdaysBetween } from "@/lib/leave";
import { computePayslip } from "@/lib/payroll";
import { cycleIndex, patternSummary, planPattern, validatePattern } from "@/lib/patterns";
import { normalizeRestDays, restDaysText, scheduleFor, validateRestDays } from "@/lib/schedule";
import { visibleTo } from "@/lib/visibility";
import type { Database, Employee, ShiftPattern } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const withEmp = (id: string, over: Partial<Employee>): Database => ({ ...seed, employees: seed.employees.map((e) => (e.id === id ? { ...e, ...over } : e)) });
const MON = "2026-11-23", TUE = "2026-11-24", SAT = "2026-11-21";
const DAY = "sc-ph-d0900";
const pattern = (days: (string | null)[], over: Partial<ShiftPattern> = {}): ShiftPattern => ({ id: "p-test", organization_id: seed.organization.id, name: "Test", days, created_by: "e40", created_at: SEED_NOW, archived_at: null, ...over });

// ---- Default rest days ----------------------------------------------------------------

test("default rest days: their own when set, else Saturday and Sunday", () => {
  const plain = scheduleFor(seed, emp("e13"), SAT);
  assert.equal(plain.rest, true);
  assert.equal(scheduleFor(seed, emp("e13"), MON).rest, false);
  const db = withEmp("e13", { rest_days: [1, 2] });
  const e = db.employees.find((x) => x.id === "e13")!;
  assert.equal(scheduleFor(db, e, MON).rest, true);
  assert.equal(scheduleFor(db, e, TUE).rest, true);
  assert.equal(scheduleFor(db, e, SAT).working, true, "Saturday is a workday now");
  assert.equal(restDaysText([1, 2]), "Mon and Tue");
  assert.equal(restDaysText(null, false), "Saturday and Sunday");
  assert.equal(normalizeRestDays([6, 0]), null, "the weekend is stored as the default");
});

test("rest days: one to six distinct weekdays", () => {
  assert.equal(validateRestDays(null), null);
  assert.equal(validateRestDays([5, 6]), null);
  assert.ok(validateRestDays([]));
  assert.ok(validateRestDays([0, 1, 2, 3, 4, 5, 6]));
  assert.ok(validateRestDays([1, 1]));
  assert.ok(validateRestDays([7]));
});

test("payroll pays a custom rest day as a rest day, and a Saturday as an ordinary day", () => {
  const db = withEmp("e13", { rest_days: [1, 2] });
  const e = db.employees.find((x) => x.id === "e13")!;
  const period = db.payroll_periods.find((p) => p.status === "open")!;
  const slip = computePayslip(db, e, period, SEED_NOW)!;
  assert.equal(slip.days.find((d) => d.date === MON)?.type, "rest");
  const sat = slip.days.find((d) => d.date === SAT);
  if (sat) assert.equal(sat.type, "ordinary");
});

test("leave days skip the person's own rest days", () => {
  const db = withEmp("e13", { rest_days: [1, 2] });
  const e = db.employees.find((x) => x.id === "e13")!;
  // Mon Dec 7 to Sun Dec 13: Mon and Tue off, Dec 8 is a nationwide special day.
  assert.deepEqual(workdaysBetween(db, "2026-12-07", "2026-12-13", e), ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
});

test("the seeded Bluefin Health team rests on Friday and Saturday", () => {
  assert.deepEqual(emp("e44").rest_days, [5, 6]);
  assert.equal(emp("e42").rest_days, null, "Northwind keeps the weekend");
});

// ---- Holidays by branch ---------------------------------------------------------------------

test("a local holiday applies only to its branch", () => {
  const cebu = emp("e44"), manila = emp("e13");
  assert.equal(holidayFor(seed, cebu, "2026-02-24")?.name, "Cebu City Charter Day");
  assert.equal(holidayFor(seed, manila, "2026-02-24"), undefined);
  assert.equal(holidayFor(seed, null, "2026-02-24"), undefined, "no branch: nationwide only");
  assert.ok(isDayOff(seed, cebu, "2026-02-24"));
  assert.equal(holidayFor(seed, manila, "2026-12-25")?.kind, "regular");
  // Leave days: Cebu loses the day, Manila doesn't. Feb 23 to 27, 2026 is Monday to Friday.
  const wdCebu = workdaysBetween(seed, "2026-02-23", "2026-02-27", { ...cebu, rest_days: null });
  assert.equal(wdCebu.includes("2026-02-24"), false);
  assert.equal(workdaysBetween(seed, "2026-02-23", "2026-02-27", manila).includes("2026-02-24"), true);
});

test("the stronger holiday wins when a local one and a nationwide one share a day", () => {
  const db: Database = { ...seed, holidays: [...seed.holidays, { id: "x", date: "2026-02-25", name: "Local day", kind: "special_non_working", location_ids: ["loc-ceb"] }] };
  assert.equal(holidayFor(db, emp("e44"), "2026-02-25")?.name, "Local day", "beats the nationwide special working day");
  assert.equal(holidayFor(db, emp("e13"), "2026-02-25")?.kind, "special_working");
});

test("holidays: clashes, unknown branches and finalized payroll are refused", () => {
  const base = { name: "Test", kind: "special_non_working" as const };
  assert.ok(validateHoliday(seed, { ...base, date: "2026-12-25", location_ids: null }).date, "a nationwide one is already there");
  assert.ok(validateHoliday(seed, { ...base, date: "2026-12-25", location_ids: ["loc-ceb"] }).date, "the nationwide one covers Cebu too");
  assert.deepEqual(validateHoliday(seed, { ...base, date: "2026-02-24", location_ids: ["loc-mnl"] }), {}, "Manila can have its own that day");
  assert.ok(validateHoliday(seed, { ...base, date: "2026-02-24", location_ids: ["loc-ceb"] }).date, "Cebu already has one");
  assert.ok(validateHoliday(seed, { ...base, date: "2026-02-24", location_ids: null }).date, "a nationwide one would overlap Cebu's");
  assert.ok(validateHoliday(seed, { ...base, date: "2027-01-05", location_ids: ["nope"] }).location_ids);
  assert.ok(validateHoliday(seed, { ...base, date: "2026-11-05", location_ids: null }).date, "Nov 1 to 15 is paid");
  assert.ok(validateHoliday(seed, { ...base, name: " ", date: "2027-01-05", location_ids: null }).name);
});

test("the 2026 and 2027 national lists are on file, with where each comes from", () => {
  const h = (d: string) => seed.holidays.find((x) => x.date === d && !x.location_ids);
  assert.equal(h("2026-03-20")?.name, "Eid’l Fitr");
  assert.equal(h("2026-05-27")?.legal_basis, "Proclamation No. 1264, s. 2026");
  for (const d of ["2027-02-06", "2027-03-27", "2027-11-02", "2027-12-24"]) assert.equal(h(d)?.kind, "special_non_working", d);
  assert.equal(h("2027-01-01")?.legal_basis, "Proclamation No. 1427");
});

test("a missing year's list warns from December and blocks finalizing that year", () => {
  assert.deepEqual(missingHolidayYears(seed, "2026-12-04"), []);
  const only2026: Database = { ...seed, holidays: seed.holidays.filter((x) => x.date < "2027-01-01") };
  assert.deepEqual(missingHolidayYears(only2026, "2026-11-27"), [], "next year isn't asked for before December");
  assert.deepEqual(missingHolidayYears(only2026, "2026-12-01"), [2027]);
  assert.match(holidayListBlock(only2026, { start_date: "2027-01-01", end_date: "2027-01-15" })!, /2027 holidays aren’t on file/);
  assert.equal(holidayListBlock(only2026, { start_date: "2026-12-16", end_date: "2026-12-31" }), null);
});

// ---- Rotations ----------------------------------------------------------------------------

test("rotations need a name, 1 to 28 days, a workday and a rest day", () => {
  assert.deepEqual(validatePattern(seed, { name: "New", days: [DAY, null] }), {});
  assert.ok(validatePattern(seed, { name: "", days: [DAY, null] }).name);
  assert.ok(validatePattern(seed, { name: "5 mornings, 2 off", days: [DAY, null] }).name, "name taken");
  assert.ok(validatePattern(seed, { name: "x", days: [null, null] }).days);
  assert.ok(validatePattern(seed, { name: "x", days: [DAY, DAY] }).days);
  assert.ok(validatePattern(seed, { name: "x", days: Array(29).fill(null).map((_, i) => (i ? DAY : null)) }).days);
  assert.ok(validatePattern(seed, { name: "x", days: ["nope", null] }).days);
  const s = patternSummary({ days: [null, DAY, DAY, DAY, DAY, DAY, DAY, DAY, null] });
  assert.equal(s.longest, 7);
});

test("stagger spreads people across the cycle", () => {
  const p = pattern([DAY, DAY, null]);
  assert.equal(cycleIndex(p, "2026-12-01", "2026-12-01", 0, 1), 0);
  assert.equal(cycleIndex(p, "2026-12-01", "2026-12-01", 1, 1), 1);
  assert.equal(cycleIndex(p, "2026-12-01", "2026-12-01", 2, 1), 2);
  assert.equal(cycleIndex(p, "2026-12-01", "2026-12-04", 0, 0), 0, "repeats every 3 days");
});

test("applying a rotation skips approved leave and covers, and schedules the rest", () => {
  const p = pattern([DAY, DAY, DAY, DAY, DAY, null, null]);
  const start = addDays(TODAY, 1), end = addDays(TODAY, 28);
  const cover = addDays(TODAY, 3);
  const db: Database = { ...seed, shift_assignments: [...seed.shift_assignments, { id: `e13:${cover}`, organization_id: seed.organization.id, employee_id: "e13", work_date: cover, shift_code_id: DAY, covers_employee_id: "e08", note: null, assigned_by: "e40", assigned_at: SEED_NOW }] };
  const plan = planPattern(db, p, { employee_ids: ["e13", "e32"], start_date: start, end_date: end, stagger_days: 0 }, TODAY);
  assert.deepEqual(plan.errors, {});
  const maternity = seed.leave_requests.find((r) => r.id === "lv-14")!;
  const skipped32 = plan.skipped.filter((s) => s.employee_id === "e32");
  assert.ok(skipped32.length > 0 && skipped32.every((s) => s.date >= maternity.start_date), "maternity leave days are kept");
  assert.ok(plan.skipped.some((s) => s.employee_id === "e13" && s.date === cover && /covering/.test(s.reason)));
  assert.equal(plan.entries.length + plan.skipped.length, 2 * 28);
  assert.equal(plan.entries.find((e) => e.employee_id === "e13" && e.work_date === start)?.shift_code_id, DAY);
  assert.equal(plan.entries.find((e) => e.employee_id === "e13" && e.work_date === addDays(start, 5))?.shift_code_id, null);
});

test("applying a rotation: dates, people and archived rotations are checked; long runs warn", () => {
  const p = pattern([DAY, null]);
  const bad = planPattern(seed, p, { employee_ids: [], start_date: addDays(TODAY, -1), end_date: addDays(TODAY, 400), stagger_days: 0 }, TODAY);
  assert.ok(bad.errors.employee_ids && bad.errors.start_date && bad.errors.end_date);
  assert.ok(planPattern(seed, pattern([DAY, null], { archived_at: SEED_NOW }), { employee_ids: ["e13"], start_date: addDays(TODAY, 1), end_date: addDays(TODAY, 3), stagger_days: 0 }, TODAY).errors.pattern);
  const long = planPattern(seed, pattern([DAY, DAY, DAY, DAY, DAY, DAY, DAY, DAY, null]), { employee_ids: ["e13"], start_date: addDays(TODAY, 1), end_date: addDays(TODAY, 9), stagger_days: 0 }, TODAY);
  assert.ok(Object.values(long.warnings).some((w) => /Art\. 91/.test(w)));
});

test("rotations reach schedulers only; rest days are in the directory", () => {
  assert.ok(visibleTo(seed, emp("e40"), SEED_NOW).shift_patterns.length > 0);
  assert.equal(visibleTo(seed, emp("e42"), SEED_NOW).shift_patterns.length, 0);
  assert.deepEqual(visibleTo(seed, emp("e42"), SEED_NOW).employees.find((e) => e.id === "e44")!.rest_days, [5, 6]);
});

// ---- API ------------------------------------------------------------------------------------

beforeEach(() => resetMemoryRepo());
async function call(method: string, path: string, as: string, body?: unknown) {
  const headers: Record<string, string> = { authorization: `Bearer dev:${as}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: operations adds a rotation and applies it; a preview saves nothing", async () => {
  const made = await call("POST", "/shift-patterns", "e40", { name: "3 on, 1 off", days: [DAY, DAY, DAY, null] });
  assert.equal(made.status, 201);
  assert.equal((await call("POST", "/shift-patterns", "e42", { name: "Mine", days: [DAY, null] })).status, 403);
  const id = made.body.id;
  const body = { employee_ids: ["e13", "e15"], start_date: addDays(TODAY, 1), end_date: addDays(TODAY, 8), stagger_days: 1 };
  const preview = await call("POST", `/shift-patterns/${id}/apply`, "e40", { ...body, dry_run: true });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.days, 16);
  const before = await call("GET", `/schedule?from=${body.start_date}&to=${body.end_date}&employee_id=e13`, "e40");
  assert.equal(before.body.data[0].days[0].source, "default");
  const done = await call("POST", `/shift-patterns/${id}/apply`, "e40", body);
  assert.equal(done.body.days, 16);
  const after = await call("GET", `/schedule?from=${body.start_date}&to=${body.end_date}&employee_id=e15`, "e40");
  // e15 starts one day into the cycle: day 2, 3 work, day 4 rest.
  assert.deepEqual(after.body.data[0].days.slice(0, 4).map((d: { rest_day: boolean }) => d.rest_day), [false, false, true, false]);
  assert.equal(after.body.data[0].days[0].source, "scheduled");
  const archived = await call("PATCH", `/shift-patterns/${id}`, "e40", { archived: true });
  assert.ok(archived.body.archived_at);
  assert.equal((await call("POST", `/shift-patterns/${id}/apply`, "e40", body)).status, 422);
  assert.equal((await call("GET", "/shift-patterns", "e40")).body.data.some((p: { id: string }) => p.id === id), false);
});

test("API: setting default rest days", async () => {
  const r = await call("PUT", "/schedule/rest-days", "e40", { employee_ids: ["e13"], rest_days: [3, 4] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.rest_days, [3, 4]);
  assert.equal((await call("PUT", "/schedule/rest-days", "e40", { employee_ids: ["e13"], rest_days: [] })).status, 422);
  assert.equal((await call("PUT", "/schedule/rest-days", "e42", { employee_ids: ["e13"], rest_days: [3] })).status, 403);
  const wed = "2026-12-02";
  const s = await call("GET", `/schedule?from=${wed}&to=${wed}&employee_id=e13`, "e40");
  assert.equal(s.body.data[0].days[0].rest_day, true);
});

test("API: HR adds, changes and removes a local holiday", async () => {
  const made = await call("POST", "/holidays", "e10", { date: "2027-01-16", name: "Sinulog", kind: "special_non_working", location_ids: ["loc-ceb"] });
  assert.equal(made.status, 201);
  assert.deepEqual(made.body.location_ids, ["loc-ceb"]);
  assert.equal((await call("POST", "/holidays", "e40", { date: "2027-01-20", name: "X", kind: "regular" })).status, 403);
  assert.equal((await call("POST", "/holidays", "e10", { date: "2026-12-25", name: "Dup", kind: "regular" })).status, 422);
  const listed = await call("GET", "/holidays?year=2027&branch_id=loc-mnl", "e42");
  assert.equal(listed.body.data.some((h: { name: string }) => h.name === "Sinulog"), false, "not Manila's");
  const moved = await call("PATCH", `/holidays/${made.body.id}`, "e10", { date: "2027-01-17" });
  assert.equal(moved.body.date, "2027-01-17");
  assert.equal((await call("DELETE", `/holidays/${made.body.id}`, "e10")).status, 200);
  assert.equal((await call("DELETE", "/holidays/hol-2026-11-02", "e10")).status, 422, "Nov 1 to 15 payroll is paid");
});
