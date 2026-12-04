// Shift rotations: a named cycle of shifts and rest days (for example five mornings, two off, five nights, two off)
// that operations applies to a group of people over a date range. Applying one writes ordinary shift assignments,
// through the same checks as assigning days by hand, so leave, finalized payroll and the window all still hold.

import type { Database, ShiftPattern } from "./types";
import { addDays, daysBetween, displayName, formatShortDate } from "./format";
import { type AssignmentInput, checkAssignments, lockReason, scheduleFor, scheduleWindow } from "./schedule";

export const PATTERN_MAX_DAYS = 28;

export interface PatternInput { name: string; days: (string | null)[] }

export function validatePattern(db: Pick<Database, "shift_codes" | "shift_patterns">, x: PatternInput, id: string | null = null): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = x.name.trim();
  if (!name) errors.name = "Name the rotation, for example “5 mornings, 2 off”.";
  else if (name.length > 80) errors.name = "Keep it under 80 characters.";
  else if ((db.shift_patterns ?? []).some((p) => p.id !== id && !p.archived_at && p.name.trim().toLowerCase() === name.toLowerCase())) errors.name = "Another rotation has this name.";
  if (!Array.isArray(x.days) || x.days.length < 1 || x.days.length > PATTERN_MAX_DAYS) errors.days = `A rotation runs 1 to ${PATTERN_MAX_DAYS} days before it repeats.`;
  else if (x.days.some((d) => d !== null && !db.shift_codes.some((s) => s.id === d && !s.archived_at))) errors.days = "A day uses an unknown or archived shift code.";
  else if (x.days.every((d) => d === null)) errors.days = "A rotation needs at least one working day.";
  else if (!x.days.includes(null)) errors.days = "A rotation needs at least one rest day. The Labor Code gives one after six workdays (Art. 91).";
  return errors;
}

/** Workdays and rest days in one cycle, and the longest run of workdays (wrapping around). */
export function patternSummary(p: Pick<ShiftPattern, "days">) {
  const work = p.days.filter(Boolean).length;
  let longest = 0;
  if (p.days.some((d) => d === null)) {
    const twice = [...p.days, ...p.days];
    let run = 0;
    for (const d of twice) { run = d ? run + 1 : 0; longest = Math.max(longest, Math.min(run, work)); }
  } else longest = Infinity;
  return { length: p.days.length, work, rest: p.days.length - work, longest };
}

export interface ApplyInput { employee_ids: string[]; start_date: string; end_date: string; stagger_days: number }
export interface Skipped { employee_id: string; date: string; reason: string }
export interface ApplyPlan {
  errors: Record<string, string>;
  entries: AssignmentInput[];
  skipped: Skipped[];
  warnings: Record<string, string>;
}

/** The day of the cycle a person is on: person i starts `i × stagger` days into it, so a team can be spread across a rotation. */
export const cycleIndex = (p: Pick<ShiftPattern, "days">, start: string, date: string, personIndex: number, stagger: number) => {
  const n = p.days.length;
  return (((daysBetween(start, date) + personIndex * stagger) % n) + n) % n;
};

/**
 * What applying a rotation would do. Days that can't be scheduled (past, outside the window, approved leave,
 * finalized payroll, before they start or after they leave) are skipped with the reason, and so are days where the
 * person is already covering for someone. Everything else becomes an assignment.
 */
export function planPattern(db: Database, p: ShiftPattern, x: ApplyInput, today: string): ApplyPlan {
  const errors: Record<string, string> = {};
  const win = scheduleWindow(db, today);
  if (p.archived_at) errors.pattern = "This rotation is archived. Restore it first.";
  else if (p.days.some((d) => d !== null && !db.shift_codes.some((s) => s.id === d && !s.archived_at))) errors.pattern = "This rotation uses an archived shift code. Edit it first.";
  if (!x.employee_ids.length) errors.employee_ids = "Pick at least one person.";
  else if (x.employee_ids.some((id) => !db.employees.some((e) => e.id === id))) errors.employee_ids = "Unknown person.";
  else if (new Set(x.employee_ids).size !== x.employee_ids.length) errors.employee_ids = "Someone is listed twice.";
  if (x.start_date < today) errors.start_date = "Start today or later. Past days can’t be changed.";
  if (x.end_date < x.start_date) errors.end_date = "End on or after the start.";
  else if (x.end_date > win.last) errors.end_date = `Only the next ${(db.schedule_settings).horizon_days} days can be scheduled, through ${formatShortDate(win.last)}.`;
  if (!Number.isInteger(x.stagger_days) || x.stagger_days < 0 || x.stagger_days > PATTERN_MAX_DAYS) errors.stagger_days = `A whole number from 0 to ${PATTERN_MAX_DAYS}.`;
  if (Object.keys(errors).length) return { errors, entries: [], skipped: [], warnings: {} };

  const entries: AssignmentInput[] = [];
  const skipped: Skipped[] = [];
  x.employee_ids.forEach((id, i) => {
    const e = db.employees.find((p2) => p2.id === id)!;
    for (let d = x.start_date; d <= x.end_date; d = addDays(d, 1)) {
      const code = p.days[cycleIndex(p, x.start_date, d, i, x.stagger_days)];
      const shift = code ? db.shift_codes.find((s) => s.id === code) ?? null : null;
      const why = lockReason(db, e, d, today, shift);
      if (why) { skipped.push({ employee_id: id, date: d, reason: why }); continue; }
      const a = scheduleFor(db, e, d).assignment;
      if (a?.covers_employee_id) {
        const who = db.employees.find((c) => c.id === a.covers_employee_id);
        skipped.push({ employee_id: id, date: d, reason: `${displayName(e)} is covering for ${who ? displayName(who) : "someone"} that day.` });
        continue;
      }
      entries.push({ employee_id: id, work_date: d, shift_code_id: code, covers_employee_id: null, note: `Rotation: ${p.name}` });
    }
  });
  const checked = entries.length ? checkAssignments(db, entries, today) : { errors: {}, warnings: {} };
  return { errors: checked.errors, entries, skipped, warnings: checked.warnings };
}

/** Skipped days grouped by reason, for a short summary. */
export function skippedByReason(skipped: Skipped[]) {
  const m = new Map<string, number>();
  for (const s of skipped) m.set(s.reason, (m.get(s.reason) ?? 0) + 1);
  return [...m.entries()].map(([reason, days]) => ({ reason, days })).sort((a, b) => b.days - a.days);
}

export function newPattern(orgId: string, x: PatternInput, id: string, by: string, nowIso: string): ShiftPattern {
  return { id, organization_id: orgId, name: x.name.trim(), days: [...x.days], created_by: by, created_at: nowIso, archived_at: null };
}
