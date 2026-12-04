// The DOLE 13th month pay compliance report (compliance review M2; docs/filings.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, SEED_NOW } from "@/lib/mock-data";
import { annualFilings, readiness, thirteenthCsv, thirteenthReport } from "@/lib/filings";
import type { Database } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const onPayroll = seed.employees.filter((e) => seed.compensation.some((c) => c.employee_id === e.id && c.on_ph_payroll));

test("report: everyone on the Philippine payroll, paid in the December payroll, totals that add up", () => {
  const r = thirteenthReport(seed, 2026, SEED_NOW);
  assert.equal(r.due, "2027-01-15");
  assert.equal(r.totalEmployment, onPayroll.length);
  assert.equal(r.recipients, r.rows.filter((x) => x.amount > 0).length);
  assert.ok(Math.abs(r.total - r.rows.reduce((n, x) => n + x.amount, 0)) < 0.01);
  assert.ok(r.rows.every((x) => x.paidIn === "December payroll"));
  assert.equal(r.establishment.line_of_business, "Software development and IT services");
  assert.deepEqual(r.missing, []);
});

test("report: someone who left mid-year is counted with the 13th month from their final pay", () => {
  const leaver = onPayroll.find((e) => !seed.compensation.find((c) => c.employee_id === e.id)!.is_managerial)!;
  const db: Database = { ...seed, employees: seed.employees.map((e) => (e.id === leaver.id ? { ...e, end_date: "2026-06-30", separation_reason: "resignation", status: "offboarded" } : e)) };
  const row = thirteenthReport(db, 2026, SEED_NOW).rows.find((x) => x.employee.id === leaver.id)!;
  assert.equal(row.paidIn, "Final pay");
  assert.ok(row.amount > 0);
  const full = thirteenthReport(seed, 2026, SEED_NOW).rows.find((x) => x.employee.id === leaver.id)!;
  assert.ok(row.amount < full.amount * 0.6, "about half the year");
});

test("report: managers aren't owed it unless company policy pays them; a rank-and-file person with nothing is listed", () => {
  const db: Database = { ...seed, payroll_settings: { ...seed.payroll_settings, thirteenth_month_for_managerial: false } };
  const r = thirteenthReport(db, 2026, SEED_NOW);
  const managers = r.rows.filter((x) => !x.rankAndFile);
  assert.ok(managers.length > 0);
  assert.ok(managers.every((x) => x.amount === 0 && x.paidIn === "Not paid"));
  assert.deepEqual(r.missing, [], "managers aren't missing");
  // A rank-and-file person whose leaving date is set but who has no separation reason yet: no final pay, so missing.
  const e = r.rows.find((x) => x.rankAndFile)!.employee;
  const left: Database = { ...db, employees: db.employees.map((x) => (x.id === e.id ? { ...x, end_date: "2026-06-30", separation_reason: null } : x)) };
  assert.deepEqual(thirteenthReport(left, 2026, SEED_NOW).missing.map((x) => x.employee.id), [e.id]);
});

test("CSV: the establishment block, totals, then one row per person", () => {
  const f = thirteenthCsv(seed, 2026, SEED_NOW);
  assert.equal(f.filename, "DOLE_13th_month_2026.csv");
  const lines = String(f.body).trimEnd().split("\r\n");
  assert.equal(lines[0], "13th Month Pay Compliance Report,2026");
  assert.match(lines[1], /^Name of establishment,"Halden Technologies, Inc\."$/);
  assert.ok(lines.includes("Main product or line of business,Software development and IT services"));
  assert.ok(lines.includes(`Total employment,${onPayroll.length}`));
  const header = lines.indexOf("Employee number,Last name,First name,Rank and file,13th month pay,Paid in");
  assert.ok(header > 0);
  assert.equal(lines.length - header - 1, onPayroll.length);
});

test("filings: due January 15, and asks for the line of business and phone", () => {
  assert.equal(annualFilings(2026).find((f) => f.kind === "dole-13th")?.due, "2027-01-15");
  const db: Database = { ...seed, employer_registration: { ...seed.employer_registration, line_of_business: "", contact_phone: "" } };
  assert.deepEqual(readiness(db, "dole-13th", onPayroll).employer, ["line of business", "contact phone"]);
  assert.deepEqual(readiness(seed, "dole-13th", onPayroll).employer, []);
});

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown) {
  const headers: Record<string, string> = { authorization: `Bearer dev:${as}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  return { status: res.status, type: res.headers.get("content-type"), text: await res.text() };
}

test("API: HR downloads the report and sets the new registration fields", async () => {
  const hr = seed.employees.find((e) => e.role === "hr")!.id;
  const f = await call("GET", "/filings/dole-13th?year=2026", hr);
  assert.equal(f.status, 200, f.text);
  assert.match(f.text, /^13th Month Pay Compliance Report,2026/);
  assert.equal((await call("GET", "/filings/dole-13th", hr)).status, 422, "year required");
  assert.equal((await call("GET", "/filings/dole-13th?year=2026", "e34")).status, 403);
  const put = await call("PATCH", "/employer-registration", hr, { line_of_business: "BPO", contact_phone: "0917 000 0000" });
  assert.equal(put.status, 200, put.text);
  assert.equal(JSON.parse(put.text).line_of_business, "BPO");
});
