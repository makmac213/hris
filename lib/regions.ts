// Regional daily minimum wages, non-agriculture. Each Regional Tripartite Wages and Productivity Board sets them by
// wage order, often in tranches with their own start dates, and by category: establishment size, sector, or the
// province or locality. Each row here is one category's rate from one start date; payroll uses the row in force.
//
// Source: laborcode.ph summary of the wage orders, checked November 21, 2026 (https://laborcode.ph/minimum-wage-philippines/).
// Verify every figure against the wage order itself (NWPC, https://nwpc.dole.gov.ph/) before running real payroll, and
// add a row whenever a board issues a new order or a tranche is announced. See docs/minimum-wage.md.

import type { PhRegion } from "./types";

export interface WageCategory {
  key: string;
  label: string;
}

export interface RegionInfo {
  region: PhRegion;
  name: string;
  /** The first category is the default: the highest rate, used when a branch hasn't chosen one. */
  categories: WageCategory[];
  note?: string;
}

export interface WageRow {
  region: PhRegion;
  category: string;
  daily: number;
  wageOrder: string;
  effective: string; // first day the rate applies
}

/** A region and the rate that applies, as payroll shows it. */
export interface RegionalWage extends WageRow {
  name: string;
  categoryLabel: string;
}

const STD: WageCategory = { key: "standard", label: "All establishments" };

export const REGIONS: RegionInfo[] = [
  { region: "NCR", name: "National Capital Region", categories: [{ key: "standard", label: "Non-agriculture" }, { key: "small", label: "Retail or service with 15 or fewer workers, manufacturing with fewer than 10" }] },
  { region: "CAR", name: "Cordillera", categories: [STD] },
  { region: "I", name: "Ilocos", categories: [{ key: "standard", label: "Larger establishments" }, { key: "small", label: "Smaller establishments" }], note: "Check RB 1-24 for where the size line falls." },
  { region: "II", name: "Cagayan Valley", categories: [STD] },
  { region: "III", name: "Central Luzon", categories: [{ key: "standard", label: "Highest category" }, { key: "lowest", label: "Lowest category" }], note: "₱560 to ₱600 by province and size. Check RBIII-26 for your branch." },
  { region: "IV-A", name: "CALABARZON", categories: [{ key: "standard", label: "Highest-rate localities" }, { key: "middle", label: "Middle-rate localities" }, { key: "lowest", label: "Lowest-rate localities" }], note: "₱550, ₱590 or ₱645 by locality. Check IVA-23 for your branch." },
  { region: "IV-B", name: "MIMAROPA", categories: [STD] },
  { region: "V", name: "Bicol", categories: [STD] },
  { region: "VI", name: "Western Visayas", categories: [{ key: "standard", label: "More than 10 workers" }, { key: "small", label: "10 or fewer workers" }] },
  { region: "VII", name: "Central Visayas", categories: [{ key: "standard", label: "Class A localities" }, { key: "class_b", label: "Class B localities" }] },
  { region: "VIII", name: "Eastern Visayas", categories: [STD] },
  { region: "IX", name: "Zamboanga Peninsula", categories: [STD] },
  { region: "X", name: "Northern Mindanao", categories: [{ key: "standard", label: "Wage Category I" }, { key: "category_ii", label: "Wage Category II" }], note: "Check RX-24 for which category your locality is in." },
  { region: "XI", name: "Davao", categories: [STD] },
  { region: "XII", name: "SOCCSKSARGEN", categories: [STD] },
  { region: "XIII", name: "Caraga", categories: [STD] },
  { region: "BARMM", name: "Bangsamoro", categories: [{ key: "standard", label: "Cotabato City, Lamitan City and Marawi City" }, { key: "other", label: "Other areas" }] },
];

const r = (region: PhRegion, category: string, daily: number, wageOrder: string, effective: string): WageRow => ({ region, category, daily, wageOrder, effective });

export const WAGE_ROWS: WageRow[] = [
  r("NCR", "standard", 695, "NCR-26", "2025-07-18"),
  r("NCR", "small", 658, "NCR-26", "2025-07-18"),
  r("NCR", "standard", 755, "NCR-28", "2026-09-26"),
  r("NCR", "small", 718, "NCR-28", "2026-09-26"),
  r("CAR", "standard", 505, "CAR-24", "2025-12-30"),
  r("I", "standard", 505, "RB 1-24", "2025-11-19"),
  r("I", "small", 480, "RB 1-24", "2025-11-19"),
  r("II", "standard", 500, "RTWPB 2-24", "2025-11-05"),
  r("III", "standard", 600, "RBIII-26", "2026-04-16"),
  r("III", "lowest", 560, "RBIII-26", "2026-04-16"),
  r("IV-A", "standard", 645, "IVA-23", "2026-10-26"),
  r("IV-A", "middle", 590, "IVA-23", "2026-10-26"),
  r("IV-A", "lowest", 550, "IVA-23", "2026-10-26"),
  r("IV-B", "standard", 455, "RB-MIMAROPA-13", "2026-01-01"),
  r("V", "standard", 455, "RBV-23", "2026-04-08"),
  r("V", "standard", 480, "RBV-23", "2026-12-01"),
  r("VI", "standard", 590, "VI-30", "2026-11-20"),
  r("VI", "small", 565, "VI-30", "2026-11-20"),
  r("VII", "standard", 582, "ROVII-27", "2026-10-14"),
  r("VII", "class_b", 542, "ROVII-27", "2026-10-14"),
  r("VIII", "standard", 470, "RB VIII-25", "2026-06-01"),
  r("IX", "standard", 464, "RIX-24", "2026-06-01"),
  r("X", "standard", 500, "RX-24", "2026-05-01"),
  r("X", "category_ii", 485, "RX-24", "2026-05-01"),
  r("XI", "standard", 540, "RB XI-24", "2026-09-01"),
  r("XII", "standard", 460, "RB XII-25", "2025-12-15"),
  r("XII", "standard", 476, "XII-26", "2026-11-22"),
  r("XII", "standard", 501, "XII-26", "2027-01-01"),
  r("XIII", "standard", 475, "RXIII-20", "2026-05-01"),
  r("BARMM", "standard", 436, "BARMM-05", "2026-08-06"),
  r("BARMM", "other", 411, "BARMM-05", "2026-08-06"),
  r("BARMM", "standard", 461, "BARMM-05", "2026-12-01"),
  r("BARMM", "other", 436, "BARMM-05", "2026-12-01"),
];

export const regionInfo = (region: PhRegion | null | undefined) => REGIONS.find((x) => x.region === region);

/** The branch's category if the region has it, else the region's default (its highest rate). */
export function categoryFor(region: PhRegion, category: string | null | undefined): WageCategory {
  const info = regionInfo(region)!;
  return info.categories.find((c) => c.key === category) ?? info.categories[0];
}

const rowsOf = (region: PhRegion, category: string) =>
  WAGE_ROWS.filter((w) => w.region === region && w.category === category).sort((a, b) => a.effective.localeCompare(b.effective));

const describe = (w: WageRow): RegionalWage => {
  const info = regionInfo(w.region)!;
  return { ...w, name: info.name, categoryLabel: categoryFor(w.region, w.category).label };
};

/**
 * The rate in force on `date`. Before the earliest row on file, the earliest is used: older wage orders aren't
 * loaded, and payroll that far back runs elsewhere.
 */
export function wageOn(region: PhRegion | null | undefined, date: string, category?: string | null): RegionalWage | undefined {
  if (!region || !regionInfo(region)) return undefined;
  const rows = rowsOf(region, categoryFor(region, category).key);
  if (!rows.length) return undefined;
  const inForce = rows.filter((w) => w.effective <= date).pop() ?? rows[0];
  return describe(inForce);
}

/**
 * The highest rate in force on any day from `start` to `end`. A tranche can start mid-cutoff; from that day the
 * person must earn at least the new rate, so a rate below it is below the minimum for part of the cutoff.
 */
export function wageInRange(region: PhRegion | null | undefined, start: string, end: string, category?: string | null): RegionalWage | undefined {
  const first = wageOn(region, start, category);
  if (!first) return undefined;
  const later = rowsOf(first.region, first.category).filter((w) => w.effective > start && w.effective <= end).map(describe);
  return [first, ...later].reduce((best, w) => (w.daily > best.daily ? w : best));
}

/** Tranches that start after `date`, soonest first, for the settings screen. */
export const upcomingWages = (date: string): RegionalWage[] =>
  WAGE_ROWS.filter((w) => w.effective > date).sort((a, b) => a.effective.localeCompare(b.effective)).map(describe);

/** Every category's rate in force on `date`, region by region, for the settings screen. */
export const wagesOn = (date: string): RegionalWage[] =>
  REGIONS.flatMap((info) => info.categories.map((c) => wageOn(info.region, date, c.key)).filter((w): w is RegionalWage => !!w));
