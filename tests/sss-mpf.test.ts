// SSS regular SS and the Mandatory Provident Fund (compliance review M3; docs/filings.md#sss-r-3).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, SEED_NOW } from "@/lib/mock-data";
import { computePayslip, periodFor, sssSplit } from "@/lib/payroll";
import { remittance, sssBreakdownCsv, sssR3 } from "@/lib/filings";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const MONTH = "2026-11";

test("split: the first ₱20,000 of salary credit is regular SS, the rest MPF", () => {
  assert.deepEqual(sssSplit(35000), { regularMsc: 20000, mpfMsc: 15000, ssEe: 1000, ssEr: 2000, mpfEe: 750, mpfEr: 1500 });
  assert.equal(sssSplit(20000).mpfMsc, 0);
  assert.equal(sssSplit(12000).ssEe, 600);
});

test("remittance: each row carries its MPF part, and the parts add up to the SS shares", () => {
  const rows = remittance(seed, MONTH, SEED_NOW);
  const high = rows.filter((r) => r.msc > 20000);
  const low = rows.filter((r) => r.msc > 0 && r.msc <= 20000);
  assert.ok(high.length > 0 && low.length > 0, "the sample has both");
  for (const r of low) assert.equal(r.mpfEe + r.mpfEr, 0);
  for (const r of high) {
    assert.ok(Math.abs(r.mpfEe - (r.msc - 20000) * 0.05) < 0.02, `${r.employee.id} employee MPF`);
    assert.ok(Math.abs(r.mpfEr - (r.msc - 20000) * 0.1) < 0.02, `${r.employee.id} employer MPF`);
  }
});

test("breakdown CSV: totals match the R-3, with SS and MPF apart", () => {
  const lines = String(sssBreakdownCsv(seed, MONTH, SEED_NOW).body).trimEnd().split("\r\n");
  assert.equal(lines[0], "SSS number,Last name,First name,Salary credit,Regular SS employee,Regular SS employer,MPF employee,MPF employer,EC,Total");
  const total = lines[lines.length - 1].split(",");
  assert.equal(total[0], "Total");
  const rows = remittance(seed, MONTH, SEED_NOW).filter((r) => r.sssEe + r.sssEr > 0);
  const ss = rows.reduce((n, r) => n + r.sssEe + r.sssEr, 0);
  const parts = Number(total[4]) + Number(total[5]) + Number(total[6]) + Number(total[7]);
  assert.ok(Math.abs(parts - ss) < 0.05, `${parts} vs ${ss}`);
  // The R-3 trailer has the same SS total in the month's column.
  const r3 = String(sssR3(seed, MONTH, SEED_NOW).body).trimEnd().split("\r\n");
  const trailer = r3[r3.length - 1];
  const cols = [0, 1, 2].map((i) => Number(trailer.slice(2 + i * 12, 14 + i * 12)));
  assert.ok(cols.some((c) => Math.abs(c - ss) < 0.05), trailer);
});

test("payslip: a salary credit above ₱20,000 says the part that goes to MPF", () => {
  const p = { ...periodFor("2026-11-16"), status: "open" as const, finalized_at: null, finalized_by: null };
  const id = remittance(seed, MONTH, SEED_NOW).find((r) => r.msc > 20000)!.employee.id;
  const slip = computePayslip(seed, seed.employees.find((e) => e.id === id)!, p, SEED_NOW)!;
  const line = [...slip.contributions, ...slip.employer].find((l) => l.key.startsWith("sss"))!;
  assert.match(line.detail ?? "", /goes to your MPF savings/);
});

beforeEach(() => { resetMemoryRepo(); });
test("API: the breakdown downloads for a month", async () => {
  const hr = seed.employees.find((e) => e.role === "hr")!.id;
  const res = await handle(new Request(`http://localhost/api/v1/filings/sss-breakdown?month=${MONTH}`, { headers: { authorization: `Bearer dev:${hr}` } }), () => SEED_NOW);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /^SSS number,Last name/);
});
