// Night shifts that run past midnight into a rest day (Art. 93; docs/ph-labor-compliance-review.md H2).
// Each part of a shift takes the type of the calendar date it falls on, as it already did for holidays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeDay, RULES, type DayContext } from "@/lib/payroll";
import { localToIso } from "@/lib/time";
import type { Holiday, OvertimeRequest, ShiftCode, TimeRecord } from "@/lib/types";

const TZ = "Asia/Manila";
const NIGHT: ShiftCode = { id: "s-night", organization_id: "o", code: "N", name: "Night", kind: "whole_day", start_time: "22:00", end_time: "07:00", break_minutes: 60, timezone: TZ, grace_minutes: 5, source: "system_default", is_default: true, archived_at: null } as ShiftCode;
const FRI = "2027-03-05", SAT = "2027-03-06", SUN = "2027-03-07", MON = "2027-03-08";
const at = (date: string, hm: string) => localToIso(date, hm, TZ);
let n = 0;
const rec = (date: string, kind: "clock_in" | "clock_out", iso: string): TimeRecord => ({ id: `r${++n}`, organization_id: "o", employee_id: "p", shift_code_id: NIGHT.id, kind, recorded_at: iso, work_date: date, source: "device", correction_request_id: null, photo_path: "p", latitude: 0, longitude: 0 } as TimeRecord);
const shiftOn = (date: string, next: string) => [rec(date, "clock_in", at(date, "21:58")), rec(date, "clock_out", at(next, "07:00"))];
const ctx = (over: Partial<DayContext> = {}): DayContext => ({ holidayOn: () => undefined, prevWorkdayPresent: true, nowMs: Date.parse("2027-12-31T00:00:00Z"), managerial: false, ...over });
const byType = (segs: { kind: string; dayType: string; min: number }[], kind: string) =>
  segs.filter((s) => s.kind === kind).reduce<Record<string, number>>((m, s) => ({ ...m, [s.dayType]: Math.round((m[s.dayType] ?? 0) + s.min) }), {});

test("Friday night into a Saturday rest day: the hours after midnight are rest day work", () => {
  const d = computeDay(FRI, NIGHT, shiftOn(FRI, SAT), [], [], ctx());
  // 22:00 to 07:00 less a 1-hour break is 8 paid hours: 2 before midnight, 6 after, scaled for the break.
  const t = byType(d.segments, "regular");
  assert.ok(t.ordinary > 0 && t.rest > 0, JSON.stringify(t));
  assert.equal(t.ordinary + t.rest, 480);
  assert.ok(d.segments.filter((s) => s.dayType === "rest").every((s) => s.mult === RULES.restDay), "130% after midnight");
});

test("a rotation's own rest days are used, not the weekend", () => {
  const restOn = (d: string) => d === MON; // Monday is this person's rest day
  const sun = computeDay(SUN, NIGHT, shiftOn(SUN, MON), [], [], ctx({ rest: false, restOn }));
  assert.ok(byType(sun.segments, "regular").rest > 0, "Sunday night into a Monday rest day");
  const fri = computeDay(FRI, NIGHT, shiftOn(FRI, SAT), [], [], ctx({ rest: false, restOn }));
  assert.equal(byType(fri.segments, "regular").rest ?? 0, 0, "Saturday is a workday for them");
});

test("Thursday night into Friday is unchanged: ordinary time with night differential", () => {
  const THU = "2027-03-04";
  const d = computeDay(THU, NIGHT, shiftOn(THU, FRI), [], [], ctx());
  assert.deepEqual(Object.keys(byType(d.segments, "regular")), ["ordinary"]);
  assert.ok(d.nsdMin > 0);
});

test("into a regular holiday that is also a rest day: 260%", () => {
  const hol: Holiday = { id: "h", date: SAT, name: "Test holiday", kind: "regular" } as Holiday;
  const d = computeDay(FRI, NIGHT, shiftOn(FRI, SAT), [], [], ctx({ holidayOn: (x) => (x === SAT ? hol : undefined) }));
  assert.ok(d.segments.some((s) => s.dayType === "regular_rest" && s.mult === RULES.regularOnRestDay));
});

test("approved overtime past midnight into a rest day takes the rest day overtime rate", () => {
  const ot: OvertimeRequest = { id: "ot", employee_id: "p", work_date: FRI, start_at: at(SAT, "07:00"), end_at: at(SAT, "09:00"), reason: "Release", status: "approved", filed_at: "", decided_by: "m", decided_at: "", decision_note: null } as OvertimeRequest;
  const recs = [rec(FRI, "clock_in", at(FRI, "21:58")), rec(FRI, "clock_out", at(SAT, "09:00"))];
  const d = computeDay(FRI, NIGHT, recs, [ot], [], ctx());
  const otSegs = d.segments.filter((s) => s.kind === "ot");
  assert.equal(Math.round(otSegs.reduce((m, s) => m + s.min, 0)), 120);
  assert.ok(otSegs.every((s) => s.dayType === "rest" && Math.abs(s.mult - RULES.restDay * RULES.otOnPremiumDay) < 1e-9), JSON.stringify(otSegs));
});
