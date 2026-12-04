// The team leave calendar: who is away on which day, for a month. Pure over the Database the viewer can see, so the
// browser and the API (GET /leave-calendar) show the same thing. Teammates see dates only (lib/visibility.ts).

import type { Database, Employee, HalfDayPart, LeaveRequest } from "./types";
import { addDays } from "./format";
import { workdaysBetween } from "./leave";

export type CalendarScope = "team" | "reports" | "everyone";

export interface CalendarDay {
  request: LeaveRequest;
  status: "approved" | "pending";
  type: string | null; // null when the viewer may only see that the person is away
  half: boolean;
  part: HalfDayPart | null;
}

export interface CalendarRow { employee: Employee; days: Record<string, CalendarDay> }

const isHr = (e: Pick<Employee, "role">) => e.role === "admin" || e.role === "hr";

/** Which views the person has: their team (same manager), their direct reports, and everyone for admin, HR and operations. */
export function scopesFor(db: Database, me: Employee): CalendarScope[] {
  const out: CalendarScope[] = [];
  if (me.manager_id) out.push("team");
  if (db.employees.some((e) => e.manager_id === me.id && e.status !== "offboarded")) out.push("reports");
  if (isHr(me) || me.role === "operations") out.push("everyone");
  return out.length ? out : ["team"];
}

/** The people in a view, current staff only, sorted by name. The viewer is in their own team. */
export function calendarPeople(db: Database, me: Employee, scope: CalendarScope, departmentId?: string | null): Employee[] {
  const live = db.employees.filter((e) => e.status !== "offboarded");
  const list = scope === "reports" ? live.filter((e) => e.manager_id === me.id)
    : scope === "everyone" ? (isHr(me) || me.role === "operations" ? live.filter((e) => !departmentId || e.department_id === departmentId) : [])
    : live.filter((e) => e.id === me.id || (me.manager_id && e.manager_id === me.manager_id));
  return [...list].sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
}

export const monthDays = (month: string) => {
  const out: string[] = [];
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) out.push(d);
  return out;
};

/** Each person's leave days in [from, to]: workdays for workday leave, every day for calendar-day leave (maternity). */
export function leaveCalendar(db: Database, people: Employee[], from: string, to: string): CalendarRow[] {
  const ids = new Set(people.map((e) => e.id));
  const rows = new Map<string, CalendarRow>(people.map((e) => [e.id, { employee: e, days: {} }]));
  for (const r of db.leave_requests) {
    if (!ids.has(r.employee_id) || (r.status !== "approved" && r.status !== "pending") || r.end_date < from || r.start_date > to) continue;
    const t = db.leave_types.find((x) => x.id === r.leave_type_id);
    const e = rows.get(r.employee_id)!;
    const start = r.start_date < from ? from : r.start_date, end = r.end_date > to ? to : r.end_date;
    const dates: string[] = [];
    if (t?.calendar_days) for (let d = start; d <= end; d = addDays(d, 1)) dates.push(d);
    else dates.push(...workdaysBetween(db, start, end, e.employee));
    for (const d of dates) {
      const prev = e.days[d];
      if (prev && prev.status === "approved" && r.status === "pending") continue; // approved wins
      e.days[d] = { request: r, status: r.status, type: t?.name ?? null, half: r.half_day && !(prev?.half && prev.part !== r.half_day_part), part: r.half_day ? r.half_day_part ?? null : null };
    }
  }
  return [...rows.values()];
}

/** How many people are away each day (half days count as half), for the busiest-day summary. */
export function awayByDay(rows: CalendarRow[], dates: string[], approvedOnly = true) {
  return dates.map((d) => rows.reduce((n, r) => {
    const x = r.days[d];
    return !x || (approvedOnly && x.status !== "approved") ? n : n + (x.half ? 0.5 : 1);
  }, 0));
}

/** Short label for a cell: the leave's initials, or "Away" when the type isn't shown. */
export function cellLabel(c: CalendarDay) {
  const base = c.type ? c.type.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).map((w) => w[0].toUpperCase()).join("").slice(0, 3) : "Off";
  return c.half ? `${base} ${c.part ? c.part.toUpperCase() : "1/2"}` : base;
}
