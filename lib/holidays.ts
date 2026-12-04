// Holidays by branch: nationwide holidays from the yearly proclamation, plus local ones declared for a city or
// province (a charter day, a fiesta). A local holiday applies only to people whose branch it lists.
// Pure functions over the Database snapshot, shared by the web app and the API.

import type { Database, Employee, Holiday, HolidayKind } from "./types";

/** Stronger first when two apply on one day: a local special day beats a nationwide special working day. */
const RANK: Record<HolidayKind, number> = { regular: 3, special_non_working: 2, special_working: 1 };

export const HOLIDAY_KINDS: { value: HolidayKind; label: string; hint: string }[] = [
  { value: "regular", label: "Regular holiday", hint: "Paid even if not worked when present the workday before. 200% when worked (Art. 94)." },
  { value: "special_non_working", label: "Special non-working day", hint: "No work, no pay unless company policy pays it. 130% when worked." },
  { value: "special_working", label: "Special working day", hint: "An ordinary workday. No premium." },
];
export const kindLabel = (k: HolidayKind) => HOLIDAY_KINDS.find((x) => x.value === k)?.label ?? k;

export const isNationwide = (h: Pick<Holiday, "location_ids">) => !h.location_ids || h.location_ids.length === 0;

/** Does the holiday apply to someone in this branch? No branch (or null): nationwide holidays only. */
export function appliesTo(h: Pick<Holiday, "location_ids">, locationId: string | null | undefined) {
  return isNationwide(h) || (!!locationId && h.location_ids!.includes(locationId));
}

/** The holiday that applies to the person (or to a branch) on a date, or undefined. Nationwide only when no one is given. */
export function holidayFor(db: Pick<Database, "holidays">, who: Pick<Employee, "location_id"> | string | null | undefined, date: string): Holiday | undefined {
  const loc = typeof who === "string" ? who : who?.location_id ?? null;
  let best: Holiday | undefined;
  for (const h of db.holidays) {
    if (h.date !== date || !appliesTo(h, loc)) continue;
    if (!best || RANK[h.kind] > RANK[best.kind]) best = h;
  }
  return best;
}

/** A day off for the person: a regular holiday or special non-working day that applies to them. */
export const isDayOff = (db: Pick<Database, "holidays">, who: Pick<Employee, "location_id"> | string | null | undefined, date: string) => {
  const h = holidayFor(db, who, date);
  return !!h && h.kind !== "special_working";
};

/** Every holiday on a date, nationwide first, for calendars that show all branches. */
export const holidaysOn = (db: Pick<Database, "holidays">, date: string) =>
  db.holidays.filter((h) => h.date === date).sort((a, b) => Number(isNationwide(b)) - Number(isNationwide(a)) || RANK[b.kind] - RANK[a.kind]);

/** "Nationwide" or the branch names. */
export function whereText(db: Pick<Database, "locations">, h: Pick<Holiday, "location_ids">) {
  if (isNationwide(h)) return "Nationwide";
  return h.location_ids!.map((id) => db.locations.find((l) => l.id === id)?.name ?? "Unknown branch").join(", ");
}

// ---- Adding and changing ------------------------------------------------------------------

export interface HolidayInput { date: string; name: string; kind: HolidayKind; location_ids: string[] | null; legal_basis?: string | null }

const finalized = (db: Pick<Database, "payroll_periods">, date: string) =>
  db.payroll_periods.some((p) => p.status !== "open" && date >= p.start_date && date <= p.end_date);

/** Errors by field. `id` is the holiday being changed, so it doesn't clash with itself. */
export function validateHoliday(db: Pick<Database, "holidays" | "locations" | "payroll_periods">, x: HolidayInput, id: string | null = null): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date) || Number.isNaN(Date.parse(x.date))) errors.date = "Pick a date.";
  if (!x.name.trim()) errors.name = "Give it a name, as the proclamation or ordinance does.";
  else if (x.name.trim().length > 120) errors.name = "Keep it under 120 characters.";
  if (!HOLIDAY_KINDS.some((k) => k.value === x.kind)) errors.kind = "Pick a kind.";
  if ((x.legal_basis ?? "").trim().length > 200) errors.legal_basis = "Keep it under 200 characters.";
  const locs = x.location_ids && x.location_ids.length ? x.location_ids : null;
  if (locs) {
    if (locs.some((l) => !db.locations.some((b) => b.id === l))) errors.location_ids = "Unknown branch.";
    else if (new Set(locs).size !== locs.length) errors.location_ids = "A branch is listed twice.";
  }
  if (!errors.date) {
    if (finalized(db, x.date)) errors.date = "Payroll for this date is finalized, so its holidays can't change.";
    const old = id ? db.holidays.find((h) => h.id === id) : undefined;
    if (old && old.date !== x.date && finalized(db, old.date)) errors.date = "Payroll for the old date is finalized, so this holiday can't move.";
    const clash = db.holidays.find((h) => h.id !== id && h.date === x.date && (
      !locs || isNationwide(h) || h.location_ids!.some((l) => locs.includes(l))
    ));
    if (clash) {
      errors.date = !locs && !isNationwide(clash)
        ? `${clash.name} is already on this date for ${clash.location_ids!.length === 1 ? "a branch" : "some branches"}. Change that one, or make this one local too.`
        : `${clash.name} is already on this date${isNationwide(clash) ? ", nationwide" : " for that branch"}.`;
    }
  }
  return errors;
}

export const cleanHoliday = (x: HolidayInput): HolidayInput => ({
  date: x.date, name: x.name.trim(), kind: x.kind, location_ids: x.location_ids && x.location_ids.length ? [...x.location_ids] : null,
  legal_basis: x.legal_basis?.trim() || null,
});

// ---- Is the year's list on file? ----------------------------------------------------------------

/** Does the year have its nationwide regular holidays on file? Without them, holiday pay can't be computed. */
export const hasHolidayList = (db: Pick<Database, "holidays">, year: number) =>
  db.holidays.some((h) => h.kind === "regular" && isNationwide(h) && h.date.startsWith(`${year}-`));

/** Years payroll will need soon with no nationwide regular holidays on file: this year, and next year from December 1. */
export function missingHolidayYears(db: Pick<Database, "holidays">, today: string): number[] {
  const year = Number(today.slice(0, 4));
  const years = today.slice(5, 7) === "12" ? [year, year + 1] : [year];
  return years.filter((y) => !hasHolidayList(db, y));
}

/** Why a period can't be finalized for want of a holiday list, or null. */
export function holidayListBlock(db: Pick<Database, "holidays">, period: { start_date: string; end_date: string }): string | null {
  const years = [...new Set([Number(period.start_date.slice(0, 4)), Number(period.end_date.slice(0, 4))])];
  const missing = years.filter((y) => !hasHolidayList(db, y));
  return missing.length ? `The ${missing.join(" and ")} holidays aren’t on file, so holiday pay can’t be worked out. Add them on the Holidays page from the year’s proclamation first.` : null;
}

/** Can this holiday be removed? Not when payroll for its date is finalized. */
export const removeError = (db: Pick<Database, "payroll_periods">, h: Holiday) =>
  finalized(db, h.date) ? "Payroll for this date is finalized, so its holidays can't change." : null;
