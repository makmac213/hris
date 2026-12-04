// Leave: Philippine statutory leave as the floor, company policies on top. Sources in docs/leave-rules.md.

import type { Database, Employee, HalfDayPart, LeaveRequest, LeaveType, MaternityKind } from "./types";
import { addDays } from "./format";
import { isWeekend } from "./time";
import { isDayOff } from "./holidays";
import { monthsOfService } from "./employment";
import { isScheduledWorkday } from "./schedule";

export const SIL_ID = "lt-sil";
export const MATERNITY_ID = "lt-maternity";
export const MATERNITY_EXTENSION_ID = "lt-maternity-ext";
export const ALLOCATED_MATERNITY_ID = "lt-maternity-alloc";

/** RA 11210: days of maternity leave by case. A solo parent gets 15 more; a miscarriage or emergency termination, 60. */
export const MATERNITY_DAYS: Record<MaternityKind, number> = { live_birth: 105, solo_parent: 120, miscarriage: 60 };
export const MATERNITY_KIND_LABEL: Record<MaternityKind, string> = {
  live_birth: "Live birth (105 days)", solo_parent: "Live birth, solo parent (120 days)", miscarriage: "Miscarriage or emergency termination (60 days)",
};
/** RA 11210 Sec. 6: up to 7 days of maternity leave can go to the child's father or an alternate caregiver. Not after a miscarriage. */
export const MAX_ALLOCATED_DAYS = 7;
/** RA 11210 Sec. 3: an extension of up to 30 days without pay, right after maternity leave for a live birth. */
export const MAX_EXTENSION_DAYS = 30;

/** Statutory leaves. Days are the legal minimum; a company can raise them, never lower them. */
export const STATUTORY_LEAVES: LeaveType[] = [
  {
    id: SIL_ID, name: "Service incentive leave", statutory: true, legal_basis: "Labor Code Art. 95", legal_min_days: 5, days: 5, accrual: "annual", calendar_days: false,
    min_service_months: 12, paid: true, convertible: true, carry_over_max: 0, counts_as_sil: true, requires_document: null,
    who: "Everyone with at least a year of service", description: "Unused days are paid in cash at the end of the year. Not required where the company already gives at least 5 paid vacation days.", active: true,
  },
  {
    id: "lt-maternity", name: "Maternity leave", statutory: true, legal_basis: "RA 11210", legal_min_days: 105, days: 105, accrual: "per_event", calendar_days: true,
    min_service_months: 0, paid: true, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: "Medical certificate or birth certificate; SSS maternity notification",
    who: "Female employees, for each pregnancy. 120 days for solo parents; 60 days for miscarriage or emergency termination. Up to 7 days can be given to the father.",
    description: "Paid in full. The SSS benefit is advanced by the company and reimbursed by SSS; the company pays any salary difference.", active: true,
  },
  {
    id: MATERNITY_EXTENSION_ID, name: "Maternity leave extension", statutory: true, legal_basis: "RA 11210 Sec. 3", legal_min_days: MAX_EXTENSION_DAYS, days: MAX_EXTENSION_DAYS, accrual: "per_event", calendar_days: true,
    min_service_months: 0, paid: false, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: "Written notice at least 45 days before maternity leave ends",
    who: "Mothers after maternity leave for a live birth, if they choose", description: "Up to 30 days without pay, starting the day after maternity leave ends.", active: true,
  },
  {
    id: ALLOCATED_MATERNITY_ID, name: "Allocated maternity leave", statutory: true, legal_basis: "RA 11210 Sec. 6", legal_min_days: MAX_ALLOCATED_DAYS, days: MAX_ALLOCATED_DAYS, accrual: "per_event", calendar_days: false,
    min_service_months: 0, paid: true, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: "The mother's written allocation",
    who: "The child's father or an alternate caregiver, with days the mother gave from her maternity leave", description: "On top of paternity leave. Paid in full.", active: true,
  },
  {
    id: "lt-paternity", name: "Paternity leave", statutory: true, legal_basis: "RA 8187", legal_min_days: 7, days: 7, accrual: "per_event", calendar_days: false,
    min_service_months: 0, paid: true, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: "Birth certificate or medical certificate; marriage certificate",
    who: "Married male employees living with their spouse, for the first four deliveries or miscarriages", description: null, active: true,
  },
  {
    id: "lt-solo", name: "Solo parent leave", statutory: true, legal_basis: "RA 8972 as amended by RA 11861", legal_min_days: 7, days: 7, accrual: "annual", calendar_days: false,
    min_service_months: 6, paid: true, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: "Solo Parent ID",
    who: "Solo parents with at least six months of service", description: null, active: true,
  },
  {
    id: "lt-vawc", name: "VAWC leave", statutory: true, legal_basis: "RA 9262 Sec. 43", legal_min_days: 10, days: 10, accrual: "annual", calendar_days: false,
    min_service_months: 0, paid: true, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: "Barangay, prosecutor or court certification of a pending case",
    who: "Women employees who are victims of violence, and their children", description: "Can be extended when a protection order says so.", active: true,
  },
  {
    id: "lt-women", name: "Special leave for women", statutory: true, legal_basis: "RA 9710 (Magna Carta of Women)", legal_min_days: 60, days: 60, accrual: "per_event", calendar_days: true,
    min_service_months: 6, paid: true, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: "Medical certificate and clinical summary",
    who: "Women recovering from surgery for a gynecological disorder, with six months of service in the last 12", description: "Up to two months with full pay.", active: true,
  },
];

/**
 * Is this the statutory leave `id`? In the prototype the ids are fixed; a database gives each company its own ids,
 * so a statutory type is also recognized by its name.
 */
export function isStatutoryType(t: Pick<LeaveType, "id" | "name" | "statutory"> | undefined, id: string): boolean {
  if (!t) return false;
  if (t.id === id) return true;
  const law = STATUTORY_LEAVES.find((x) => x.id === id);
  return !!law && t.statutory && t.name === law.name;
}

/** Workdays in a range: the person's scheduled shift days when given (rotating rest days), else Monday to Friday. Holidays that apply to them (nationwide, or their branch's) don't count. */
export function workdaysBetween(db: Database, start: string, end: string, employee?: Pick<Employee, "id" | "shift_code_id" | "rest_days" | "location_id">): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (employee ? !isScheduledWorkday(db, employee, d) : isWeekend(d)) continue;
    if (isDayOff(db, employee?.location_id ?? null, d)) continue;
    out.push(d);
  }
  return out;
}

const personOf = (db: Database, id: string | undefined) => (id ? db.employees.find((e) => e.id === id) : undefined);

const calendarDays = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;

export function requestDays(db: Database, r: Pick<LeaveRequest, "start_date" | "end_date" | "half_day" | "leave_type_id"> & { employee_id?: string }) {
  if (r.half_day) return 0.5;
  const t = db.leave_types.find((x) => x.id === r.leave_type_id);
  return t?.calendar_days ? calendarDays(r.start_date, r.end_date) : workdaysBetween(db, r.start_date, r.end_date, personOf(db, r.employee_id)).length;
}

/** Leave types this person can see. SIL is hidden when a company leave of at least 5 paid days replaces it (Art. 95). */
export function leaveTypesFor(db: Database): LeaveType[] {
  const active = db.leave_types.filter((t) => t.active);
  const replaced = active.some((t) => !t.statutory && t.counts_as_sil && t.paid && t.days >= 5);
  return active.filter((t) => !(isStatutoryType(t, SIL_ID) && replaced));
}

const roundHalf = (n: number) => Math.round(n * 2) / 2;

/** Days granted for the year, before carry-over and adjustments. */
export function grantedDays(t: LeaveType, e: Employee, year: number, asOf: string): number {
  if (t.accrual === "per_event") return t.days;
  const yStart = `${year}-01-01`, yEnd = `${year}-12-31`;
  const eligibleFrom = addMonths(e.start_date, t.min_service_months);
  if (eligibleFrom > yEnd || (e.end_date && e.end_date < yStart)) return 0;
  // Statutory leave is a yearly entitlement once eligible, not earned pro rata.
  if (t.statutory) return t.days;
  const from = eligibleFrom > yStart ? eligibleFrom : yStart;
  const to = e.end_date && e.end_date < yEnd ? e.end_date : yEnd;
  if (t.accrual === "annual") {
    // Joiners and leavers get the share of the year they're eligible for, in half days.
    const share = monthsOfService(from, addDays(to, 1)) / 12;
    return roundHalf(t.days * Math.min(1, share));
  }
  // Monthly: earned at the end of each full month of eligible service, up to today.
  const until = asOf < to ? asOf : to;
  return roundHalf((t.days / 12) * Math.min(12, monthsOfService(from, addDays(until, 1))));
}

function addMonths(date: string, months: number) {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

export function usedDays(db: Database, employeeId: string, typeId: string, year: number, status: LeaveRequest["status"] = "approved") {
  return db.leave_requests
    .filter((r) => r.employee_id === employeeId && r.leave_type_id === typeId && r.status === status && r.start_date.slice(0, 4) === String(year))
    .reduce((n, r) => n + requestDays(db, r), 0);
}

export interface LeaveBalance {
  type: LeaveType;
  granted: number;
  carried: number;
  adjusted: number;
  used: number;
  pending: number;
  available: number; // per-event types: the days allowed per event
  eligibleFrom: string;
}

export function leaveBalance(db: Database, e: Employee, t: LeaveType, year: number, asOf: string, depth = 0): LeaveBalance {
  const granted = grantedDays(t, e, year, asOf);
  const adjusted = db.leave_adjustments.filter((a) => a.employee_id === e.id && a.leave_type_id === t.id && a.year === year).reduce((n, a) => n + a.days, 0);
  let carried = 0;
  if (t.carry_over_max > 0 && depth < 1 && t.accrual !== "per_event") {
    const prev = leaveBalance(db, e, t, year - 1, `${year - 1}-12-31`, depth + 1);
    carried = Math.min(t.carry_over_max, Math.max(0, prev.available));
  }
  const used = usedDays(db, e.id, t.id, year);
  const pending = usedDays(db, e.id, t.id, year, "pending");
  const available = t.accrual === "per_event" ? t.days : granted + carried + adjusted - used;
  return { type: t, granted, carried, adjusted, used, pending, available, eligibleFrom: addMonths(e.start_date, t.min_service_months) };
}

/** Unused convertible days paid in cash: at year end, or on separation (Art. 95). Carry-over is kept, not paid. */
export function convertibleDays(db: Database, e: Employee, year: number, asOf: string): { type: LeaveType; days: number }[] {
  return leaveTypesFor(db)
    .filter((t) => t.convertible && t.paid && t.accrual !== "per_event")
    .map((t) => {
      const b = leaveBalance(db, e, t, year, asOf);
      const keep = e.end_date ? 0 : t.carry_over_max;
      return { type: t, days: Math.max(0, b.available - keep) };
    })
    .filter((x) => x.days > 0);
}

/** Approved leave by date for one person: which days are on leave, paid or not, and half or whole. */
export interface LeaveDay { type: LeaveType; paid: boolean; half: boolean; part: HalfDayPart | null }

export function leaveByDate(db: Database, employeeId: string): Map<string, LeaveDay> {
  const out = new Map<string, LeaveDay>();
  for (const r of db.leave_requests) {
    if (r.employee_id !== employeeId || r.status !== "approved") continue;
    const t = db.leave_types.find((x) => x.id === r.leave_type_id);
    if (!t) continue;
    for (const d of workdaysBetween(db, r.start_date, r.end_date, personOf(db, employeeId))) {
      const prev = out.get(d);
      // A morning and an afternoon half on the same day make a whole day.
      if (prev && prev.half && r.half_day && prev.part !== (r.half_day_part ?? null)) out.set(d, { ...prev, paid: prev.paid && t.paid, half: false, part: null });
      else out.set(d, { type: t, paid: t.paid, half: r.half_day, part: r.half_day ? r.half_day_part ?? null : null });
    }
  }
  return out;
}

export interface MaternityInput { maternity_kind?: MaternityKind | null; allocated_days?: number | null; allocated_to?: string | null }

const live = (r: LeaveRequest) => r.status === "pending" || r.status === "approved";
const typeOf = (db: Database, id: string) => db.leave_types.find((x) => x.id === id);

/** Maternity days given to this person by mothers' maternity requests, less what they've already asked for. */
export function allocatedMaternityLeft(db: Database, employeeId: string, exceptId?: string): number {
  const given = db.leave_requests.filter((r) => live(r) && r.allocated_to === employeeId && isStatutoryType(typeOf(db, r.leave_type_id), MATERNITY_ID))
    .reduce((n, r) => n + (r.allocated_days ?? 0), 0);
  const used = db.leave_requests.filter((r) => live(r) && r.id !== exceptId && r.employee_id === employeeId && isStatutoryType(typeOf(db, r.leave_type_id), ALLOCATED_MATERNITY_ID))
    .reduce((n, r) => n + requestDays(db, r), 0);
  return Math.max(0, given - used);
}

/**
 * The most days this maternity request can have: the case's days (raised by however much the company adds to the
 * 105), less the days given to the father or caregiver.
 */
export function maternityLimit(t: LeaveType, m: MaternityInput): number {
  const kind = m.maternity_kind ?? "live_birth";
  const extra = Math.max(0, t.days - MATERNITY_DAYS.live_birth);
  return MATERNITY_DAYS[kind] + extra - (kind === "miscarriage" ? 0 : Math.max(0, m.allocated_days ?? 0));
}

/** Problems with the maternity details of a request, by field. */
function maternityErrors(db: Database, e: Employee, t: LeaveType, start: string, days: number, m: MaternityInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (isStatutoryType(t, MATERNITY_ID)) {
    const kind = m.maternity_kind ?? "live_birth";
    const alloc = m.allocated_days ?? 0;
    if (alloc) {
      if (kind === "miscarriage") errors.allocated_days = "Days can be given to the father only after a live birth.";
      else if (!Number.isInteger(alloc) || alloc < 0 || alloc > MAX_ALLOCATED_DAYS) errors.allocated_days = `Up to ${MAX_ALLOCATED_DAYS} whole days.`;
      else if (m.allocated_to && (m.allocated_to === e.id || !db.employees.some((x) => x.id === m.allocated_to))) errors.allocated_to = "Pick the father or caregiver from the list, or someone outside the company.";
    } else if (m.allocated_to) errors.allocated_days = "Say how many days to give.";
    const limit = maternityLimit(t, m);
    if (!errors.allocated_days && days > limit) errors.type = `${MATERNITY_KIND_LABEL[kind].replace(/ \(.*\)$/, "")}: up to ${limit} days${alloc && kind !== "miscarriage" ? `, after the ${alloc} given away` : ""}.`;
  } else if (isStatutoryType(t, MATERNITY_EXTENSION_ID)) {
    const before = db.leave_requests.find((r) => live(r) && r.employee_id === e.id && r.end_date === addDays(start, -1) && isStatutoryType(typeOf(db, r.leave_type_id), MATERNITY_ID));
    if (!before) errors.start = "The extension starts the day after maternity leave ends. Request maternity leave first.";
    else if (before.maternity_kind === "miscarriage") errors.type = "The extension follows maternity leave for a live birth.";
    if (days > MAX_EXTENSION_DAYS) errors.type = `Up to ${MAX_EXTENSION_DAYS} days.`;
  } else if (isStatutoryType(t, ALLOCATED_MATERNITY_ID)) {
    const left = allocatedMaternityLeft(db, e.id);
    if (!left) errors.type = "No maternity leave has been given to you. The mother gives days when she requests her maternity leave.";
    else if (days > left) errors.type = `${left} day${left === 1 ? "" : "s"} were given to you.`;
  }
  return errors;
}

export function validateLeave(db: Database, e: Employee, t: LeaveType, start: string, end: string, halfDay: boolean, today: string, part: HalfDayPart | null = null, maternity: MaternityInput = {}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!start || !end || end < start) { errors.end = "The last day can’t be before the first."; return errors; }
  if (halfDay && start !== end) errors.end = "A half day is a single date.";
  if (halfDay && part !== "am" && part !== "pm") errors.half = "Choose the morning or the afternoon.";
  const days = halfDay ? 0.5 : t.calendar_days ? calendarDays(start, end) : workdaysBetween(db, start, end, e).length;
  if (days === 0) errors.end = "Those dates are all rest days or holidays.";
  const eligible = addMonths(e.start_date, t.min_service_months);
  if (start < eligible) errors.type = `${t.name} needs ${t.min_service_months} months of service. Available from ${eligible}.`;
  const year = Number(start.slice(0, 4));
  if (end.slice(0, 4) !== start.slice(0, 4) && t.accrual !== "per_event") errors.end = "Split leave that crosses into the new year into two requests.";
  // Monthly credits can be used once earned: count what's earned by the first day of the leave.
  const b = leaveBalance(db, e, t, year, start > today ? start : today);
  const special = isStatutoryType(t, MATERNITY_ID) || isStatutoryType(t, MATERNITY_EXTENSION_ID) || isStatutoryType(t, ALLOCATED_MATERNITY_ID);
  if (special) Object.assign(errors, maternityErrors(db, e, t, start, days, maternity), errors.type ? { type: errors.type } : {});
  else if (!errors.type && (t.accrual === "per_event" ? days > t.days : days > b.available - b.pending)) {
    errors.type = t.accrual === "per_event" ? `${t.name} is up to ${t.days} days each time.` : `Only ${Math.max(0, b.available - b.pending)} days left${b.pending ? `, counting ${b.pending} pending` : ""}.`;
  }
  // The other half of a half day is still free.
  const overlap = db.leave_requests.some((r) => r.employee_id === e.id && (r.status === "pending" || r.status === "approved") && r.start_date <= end && r.end_date >= start
    && !(halfDay && r.half_day && r.half_day_part && part && r.half_day_part !== part));
  if (overlap) errors.start = "You already have leave on some of these dates.";
  return errors;
}
