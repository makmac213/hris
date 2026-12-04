// Regional minimum wages: tranches by start date, categories per branch (docs/minimum-wage.md). Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REGIONS, WAGE_ROWS, categoryFor, upcomingWages, wageInRange, wageOn, wagesOn } from "@/lib/regions";
import { DEFAULT_SETTINGS, minimumWageFor } from "@/lib/payroll";
import { monthlyMinimum } from "@/lib/recruitment";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import { SEED_NOW } from "@/lib/mock-data";
import type { Database, Employee, Location } from "@/lib/types";

test("every wage row belongs to a known region and category", () => {
  for (const w of WAGE_ROWS) {
    const info = REGIONS.find((r) => r.region === w.region);
    assert.ok(info, `${w.region} is a region`);
    assert.ok(info.categories.some((c) => c.key === w.category), `${w.region} has ${w.category}`);
  }
  for (const info of REGIONS) {
    assert.ok(wageOn(info.region, "2026-12-04"), `${info.region} has a rate today`);
    // The default category is the highest rate, so a branch that hasn't picked one is never under-checked.
    const today = info.categories.map((c) => wageOn(info.region, "2026-12-04", c.key)!.daily);
    assert.equal(today[0], Math.max(...today), `${info.region}'s first category is its highest`);
  }
});

test("a tranche applies from its start date", () => {
  assert.equal(wageOn("V", "2026-11-30")!.daily, 455);
  assert.equal(wageOn("V", "2026-12-01")!.daily, 480, "Bicol, RBV-23 second tranche");
  assert.equal(wageOn("XII", "2026-11-21")!.daily, 460);
  assert.equal(wageOn("XII", "2026-11-22")!.daily, 476);
  assert.equal(wageOn("XII", "2027-01-01")!.daily, 501);
  assert.equal(wageOn("BARMM", "2026-12-01")!.daily, 461);
  assert.equal(wageOn("BARMM", "2026-12-01", "other")!.daily, 436);
  assert.equal(wageOn("NCR", "2026-09-25")!.daily, 695);
  assert.equal(wageOn("NCR", "2026-09-26")!.daily, 755);
  assert.equal(wageOn("NCR", "2026-09-26", "small")!.daily, 718);
});

test("before the oldest row on file, the oldest is used; an unknown category falls back to the highest", () => {
  assert.equal(wageOn("V", "2020-01-01")!.daily, 455);
  assert.equal(wageOn("VII", "2026-12-04", "nope")!.daily, 582);
  assert.equal(categoryFor("VII", null).key, "standard");
  assert.equal(wageOn(null, "2026-12-04"), undefined);
});

test("a tranche that starts mid-cutoff sets the minimum for the cutoff", () => {
  assert.equal(wageInRange("V", "2026-11-16", "2026-11-30")!.daily, 455);
  assert.equal(wageInRange("V", "2026-11-24", "2026-12-08")!.daily, 480);
  assert.equal(wageInRange("XII", "2026-12-16", "2027-01-15")!.daily, 501);
});

test("the settings screen lists every category in force and the tranches coming", () => {
  const now = wagesOn("2026-12-04");
  assert.equal(now.length, REGIONS.reduce((n, r) => n + r.categories.length, 0));
  assert.ok(now.find((w) => w.region === "V")!.daily === 480);
  const next = upcomingWages("2026-12-04");
  assert.ok(next.some((w) => w.region === "XII" && w.daily === 501 && w.effective === "2027-01-01"));
});

const loc = (over: Partial<Location> = {}): Location => ({ id: "loc-x", organization_id: "o", name: "Branch", city: null, country_code: "PH", timezone: "Asia/Manila", is_remote: false, ph_region: "V", ...over });
const dbWith = (l: Location) => ({ locations: [l], payroll_settings: DEFAULT_SETTINGS } as unknown as Database);
const person = { location_id: "loc-x" } as Employee;

test("payroll's minimum follows the branch's region, category and the cutoff dates", () => {
  assert.equal(minimumWageFor(dbWith(loc()), person, "2026-11-16", "2026-11-30").daily, 455);
  const dec = minimumWageFor(dbWith(loc()), person, "2026-12-01", "2026-12-15");
  assert.equal(dec.daily, 480);
  assert.match(dec.label, /Bicol, Wage Order No\. RBV-23 from 2026-12-01/);
  const small = minimumWageFor(dbWith(loc({ ph_region: "NCR", wage_category: "small" })), person, "2026-12-01", "2026-12-15");
  assert.equal(small.daily, 718);
  assert.match(small.label, /15 or fewer workers/);
  const off = minimumWageFor({ ...dbWith(loc()), payroll_settings: { ...DEFAULT_SETTINGS, use_regional_minimum_wage: false } } as Database, person, "2026-12-01");
  assert.equal(off.daily, DEFAULT_SETTINGS.minimum_wage_daily, "the company figure when regional wages are off");
});

test("recruitment's floor uses the rate on the start date", () => {
  const d = dbWith(loc());
  assert.equal(monthlyMinimum(d, "loc-x", "2026-11-30"), Math.ceil((455 * 261) / 12));
  assert.equal(monthlyMinimum(d, "loc-x", "2026-12-01"), Math.ceil((480 * 261) / 12));
});

async function call(method: string, path: string, body?: unknown) {
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers: { authorization: "Bearer dev:e10", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: a branch's wage category must be one of its region's", async () => {
  resetMemoryRepo();
  const base = { name: "Quezon City", city: "Quezon City", country_code: "PH", ph_region: "NCR" };
  const ok = await call("POST", "/branches", { ...base, wage_category: "small" });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.wage_category, "small");
  const bad = await call("POST", "/branches", { ...base, name: "Pasig", wage_category: "class_b" });
  assert.equal(bad.status, 422);
  assert.match(JSON.stringify(bad.body), /no class_b category/);
  const moved = await call("PATCH", `/branches/${ok.body.id}`, { ph_region: "VII" });
  assert.equal(moved.status, 422, "changing the region needs a category that region has");
  assert.equal((await call("PATCH", `/branches/${ok.body.id}`, { ph_region: "VII", wage_category: "class_b" })).status, 200);
});
