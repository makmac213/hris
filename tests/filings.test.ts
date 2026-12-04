// Government filings, the bank file and payslip PDFs (lib/filings.ts, docs/filings.md), and their API.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, SEED_NOW } from "@/lib/mock-data";
import {
  alphalistDat, bankFile, bankLines, bir1601cPdf, bir2316Pdf, cleanRegistration, cleanStatutory, figures1601C, pagibigDue, pagibigMcrf, payslipPdf,
  philhealthDue, philhealthRf1, readiness, registrationOf, remittance, sssDue, sssR3,
} from "@/lib/filings";
import { PdfDoc } from "@/lib/pdf";
import { annualSummary } from "@/lib/yearend";
import { slipFor } from "@/lib/payslips";
import { parseParams, runReport, viewerFor } from "@/lib/reports";
import { visibleTo } from "@/lib/visibility";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const MONTH = "2026-11";
const db = seed;
const text = (b: string | Uint8Array) => (typeof b === "string" ? b : new TextDecoder("latin1").decode(b));
const lines = (b: string | Uint8Array) => text(b).split("\r\n").filter(Boolean);

test("PDF: a valid file with a cross-reference table that points at each object", () => {
  const doc = new PdfDoc("Test (with parens)");
  doc.text({ x: 40, y: 40, text: "Hello ₱1,000 — ok" }).line(40, 50, 200, 50).rect(40, 60, 100, 20, 0.9);
  doc.addPage().text({ x: 40, y: 40, text: "Page two", bold: true, align: "right" });
  const s = text(doc.bytes());
  assert.ok(s.startsWith("%PDF-1.4"));
  assert.ok(s.trimEnd().endsWith("%%EOF"));
  assert.match(s, /\/Count 2/);
  assert.match(s, /\(Hello PHP 1,000 - ok\)/, "peso sign and em dash are replaced");
  const xref = Number(s.match(/startxref\n(\d+)/)![1]);
  assert.ok(s.slice(xref).startsWith("xref"));
  const offsets = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.ok(s.slice(o).startsWith(`${i + 1} 0 obj`), `object ${i + 1} at its offset`));
});

test("numbers are cleaned to digits and checked for length", () => {
  const ok = cleanStatutory({ tin: "123-456-789-000", sss_no: "34-1234567-8", philhealth_no: "12-345678901-2", pagibig_mid: "1234-5678-9012", bank_account_no: "0012 3456 78" });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.value.tin, "123456789", "the branch part is dropped for employees");
  assert.equal(ok.value.sss_no, "3412345678");
  const bad = cleanStatutory({ sss_no: "123", philhealth_no: "1", bank_account_no: "12", bank_code: "XYZ", sex: "X" as never });
  assert.deepEqual(Object.keys(bad.errors).sort(), ["bank_account_no", "bank_code", "philhealth_no", "sex", "sss_no"]);
  assert.equal(cleanStatutory({ tin: "" }).value.tin, null, "an empty number clears it");
  assert.ok(cleanRegistration({ tin: "12345" }).errors.tin);
  assert.equal(cleanRegistration({ branch_code: "0" }).value.branch_code, "0000");
});

test("remittance matches the contributions report, person by person", () => {
  const rows = remittance(db, MONTH, SEED_NOW);
  const report = runReport(db, "contributions", viewerFor(db, db.employees.find((e) => e.id === "e04")!), parseParams(db, "2026-11-27", { month: MONTH }), SEED_NOW);
  assert.ok(report.ok);
  const byName = new Map(report.result.rows.map((r) => [r.employee_number, r]));
  assert.ok(rows.length > 20);
  for (const r of rows) {
    const x = byName.get(r.employee.employee_number)!;
    assert.equal(r.sssEe, x.sss_ee);
    assert.equal(Math.round((r.sssEr + r.ec) * 100) / 100, x.sss_er, "SS plus EC is the employer column");
    assert.equal(r.phEe + r.phEr, Number(x.ph_ee) + Number(x.ph_er));
    assert.ok(r.ec === 10 || r.ec === 30);
  }
});

test("SSS R-3: header, one fixed-width line per member, and a trailer that adds up", () => {
  const f = sssR3(db, MONTH, SEED_NOW);
  const ls = lines(f.body);
  const members = remittance(db, MONTH, SEED_NOW).filter((r) => r.sssEe > 0);
  assert.equal(ls[0].slice(0, 2), "00");
  assert.equal(ls[0].slice(32, 38), "112026");
  assert.equal(ls[0].slice(38, 48), "0398765432");
  assert.equal(ls.length, members.length + 2);
  const details = ls.slice(1, -1);
  assert.ok(details.every((l) => l.startsWith("20") && l.length === details[0].length), "every detail is the same width");
  // November is the second month of the quarter: only the middle SS column has amounts.
  const ss = details.map((l) => [0, 1, 2].map((i) => Number(l.slice(43 + i * 7, 50 + i * 7))));
  assert.ok(ss.every(([a, b, c]) => a === 0 && b > 0 && c === 0));
  const total = Number(ls.at(-1)!.slice(2 + 12, 2 + 24));
  assert.equal(total, Math.round(ss.reduce((n, x) => n + x[1], 0) * 100) / 100);
  assert.equal(Number(ls.at(-1)!.slice(-6)), members.length);
  assert.ok(!/[^\x20-\x7e]/.test(text(f.body).replace(/\r\n/g, "")), "plain ASCII");
});

test("PhilHealth RF-1 and Pag-IBIG MCRF: employer block, members and totals", () => {
  const rf = lines(philhealthRf1(db, MONTH, SEED_NOW).body);
  assert.equal(rf[0], "PEN,200012345678");
  const members = remittance(db, MONTH, SEED_NOW).filter((r) => r.phEe > 0);
  assert.equal(rf.length, 5 + members.length + 1);
  assert.equal(rf.at(-1)!.split(",")[10], String(members.length));
  const mc = lines(pagibigMcrf(db, MONTH, SEED_NOW).body);
  assert.equal(mc[0], "EMPLOYER ID,201234567890");
  const ee = mc.slice(5, -1).reduce((n, l) => n + Number(l.split(",")[8]), 0);
  assert.equal(Number(mc.at(-1)!.split(",")[8]), Math.round(ee * 100) / 100);
});

test("1601-C: non-taxable and taxable add up to total compensation, and tax matches the payslips", () => {
  const f = figures1601C(db, MONTH, SEED_NOW);
  assert.equal(Math.round((f.nonTaxable + f.taxable) * 100) / 100, f.total);
  assert.ok(Math.abs(f.mwePay + f.benefits + f.contributions - f.nonTaxable) < 0.05, "the items add up to the non-taxable total");
  const slips = db.employees.flatMap((e) => db.payroll_periods.filter((p) => p.start_date.startsWith(MONTH)).map((p) => slipFor(db, e, p, SEED_NOW)).filter((s) => !!s));
  assert.equal(f.taxWithheld, Math.round(slips.reduce((n, s) => n + s!.tax, 0) * 100) / 100);
  assert.equal(f.due, "2026-12-10");
  assert.ok(text(bir1601cPdf(db, MONTH, SEED_NOW).body).startsWith("%PDF"));
});

test("alphalist DAT: schedules split MWEs from the rest, and the control line totals the details", () => {
  const s1 = lines(alphalistDat(db, 2026, 1, SEED_NOW).body);
  const s2 = lines(alphalistDat(db, 2026, 2, SEED_NOW).body);
  const all = db.employees.map((e) => annualSummary(db, e, 2026, SEED_NOW)).filter((a) => !!a);
  assert.equal(s1[0], "H1604C,009321457,0000,12/31/2026,050");
  assert.equal(s1.length - 2 + s2.length - 2, all.length);
  assert.equal(s2.length - 2, all.filter((a) => a!.mwe).length);
  const d = s1.slice(1, -1).map((l) => l.split(","));
  assert.ok(d.every((x) => x[0] === "D1" && x[1] === "1604C"));
  const c = s1.at(-1)!.split(",");
  assert.equal(c[0], "C1");
  assert.equal(Number(c[5]), Math.round(d.reduce((n, x) => n + Number(x[13]), 0) * 100) / 100, "gross");
  assert.equal(Number(c[12]), Math.round(d.reduce((n, x) => n + Number(x[20]), 0) * 100) / 100, "tax withheld");
  assert.equal(alphalistDat(db, 2026, 1, SEED_NOW).filename, "009321457000012312026" + "1604CS1.DAT");
});

test("2316: one page per employee; a single person's file is named for them", () => {
  const all = bir2316Pdf(db, 2026, SEED_NOW)!;
  const count = db.employees.map((e) => annualSummary(db, e, 2026, SEED_NOW)).filter((a) => !!a).length;
  assert.match(text(all.body), new RegExp(`/Count ${count}\\b`));
  const one = bir2316Pdf(db, 2026, SEED_NOW, ["e10"])!;
  assert.equal(one.filename, "2316_2026_HLD-0010.pdf");
  assert.equal(bir2316Pdf(db, 1999, SEED_NOW), null);
});

test("bank file: one line per account, people without one are listed apart", () => {
  const p = db.payroll_periods.find((x) => x.status !== "open")!;
  const { lines: ok, missing } = bankLines(db, p, SEED_NOW);
  assert.ok(missing.some((l) => l.employee.id === "e47"), "the sample leaves e47 without an account");
  const ls = lines(bankFile(db, p, SEED_NOW).body);
  assert.equal(ls.length, 5 + ok.length + 1);
  const total = ls.at(-1)!.split(",");
  assert.equal(total[1], String(ok.length));
  assert.equal(Number(total[2]), Math.round(ok.reduce((n, l) => n + l.net, 0) * 100) / 100);
});

test("readiness names the missing company numbers and people", () => {
  const r = readiness(db, "sss-r3", db.employees);
  assert.deepEqual(r.employer, []);
  assert.deepEqual(r.people.map((p) => p.employee.id).sort(), ["e47", "e48"]);
  const blank = { ...db, employer_registration: { ...db.employer_registration, sss_employer_no: "" } };
  assert.deepEqual(readiness(blank, "sss-r3", []).employer, ["SSS employer number"]);
  // The company's legal name and TIN stand in until registrations are saved.
  const fresh = registrationOf({ ...db, employer_registration: undefined as never });
  assert.equal(fresh.registered_name, "Halden Technologies, Inc.");
  assert.equal(fresh.tin, "009321457");
});

test("due dates follow each agency's rule", () => {
  assert.equal(sssDue("2026-11"), "2026-12-31");
  assert.equal(sssDue("2026-12"), "2027-01-31");
  assert.equal(philhealthDue("2026-11", "200012345674"), "2026-12-15");
  assert.equal(philhealthDue("2026-11", "200012345678"), "2026-12-20");
  assert.equal(pagibigDue("2026-11", "Halden"), "2026-12-19");
  assert.equal(pagibigDue("2026-11", "Zenith"), "2026-12-31");
});

test("payslip PDF carries the net pay", () => {
  const p = db.payroll_periods.find((x) => x.status !== "open")!;
  const s = slipFor(db, db.employees.find((e) => e.id === "e10")!, p, SEED_NOW)!;
  const f = payslipPdf(db, s);
  assert.equal(f.contentType, "application/pdf");
  assert.ok(text(f.body).includes(`(PHP ${s.net.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`));
});

test("visibility: people see only their own numbers, and only admin and HR see the company's bank account", () => {
  const emp = db.employees.find((e) => e.id === "e05")!;
  const mine = visibleTo(db, emp, SEED_NOW);
  assert.deepEqual(mine.employee_statutory.map((s) => s.employee_id), ["e05"]);
  assert.equal(mine.employer_registration.payroll_account_no, "");
  const hr = visibleTo(db, db.employees.find((e) => e.id === "e10")!, SEED_NOW);
  assert.equal(hr.employee_statutory.length, db.employee_statutory.length);
});

// ---- API ----

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown) {
  const headers: Record<string, string> = { authorization: `Bearer dev:${as}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  return { status: res.status, type: res.headers.get("content-type") ?? "", disposition: res.headers.get("content-disposition") ?? "", bytes: new Uint8Array(await res.arrayBuffer()) };
}
const json = (r: { bytes: Uint8Array }) => JSON.parse(new TextDecoder().decode(r.bytes));

test("API: HR downloads each file; employees can't", async () => {
  for (const [kind, q] of [["sss-r3", "month=2026-11"], ["philhealth-rf1", "month=2026-11"], ["pagibig-mcrf", "month=2026-11"], ["bir-1601c", "month=2026-11"], ["bir-alphalist", "year=2026&schedule=2"], ["bir-2316", "year=2026&employee_id=e10"], ["bank-file", `period_id=${db.payroll_periods[0].id}`]]) {
    const r = await call("GET", `/filings/${kind}?${q}`, "e10");
    assert.equal(r.status, 200, kind);
    assert.match(r.disposition, /attachment; filename=/);
  }
  assert.equal((await call("GET", "/filings/sss-r3?month=2026-11", "e05")).status, 403);
  assert.equal((await call("GET", "/filings/sss-r3", "e10")).status, 422, "month is required");
  assert.equal((await call("GET", "/filings/nope?month=2026-11", "e10")).status, 404);
  const list = json(await call("GET", "/filings?month=2026-11&year=2026", "e10"));
  assert.equal(list.monthly.length, 4);
  assert.deepEqual(list.monthly[0].missing_people.map((p: { employee_id: string }) => p.employee_id).sort(), ["e47", "e48"]);
});

test("API: payslip PDF for the person and HR, not for a colleague", async () => {
  const who = db.employees.find((e) => e.role === "employee" && db.compensation.some((c) => c.employee_id === e.id && c.on_ph_payroll) && !db.employees.some((x) => x.manager_id === e.id))!;
  const other = db.employees.find((e) => e.role === "employee" && e.id !== who.id && e.id !== who.manager_id)!;
  const id = `${db.payroll_periods.find((p) => p.status !== "open")!.id}:${who.id}`;
  const mine = await call("GET", `/payslips/${id}/pdf`, who.id);
  assert.equal(mine.status, 200);
  assert.equal(mine.type, "application/pdf");
  assert.equal(new TextDecoder("latin1").decode(mine.bytes.slice(0, 5)), "%PDF-");
  assert.equal((await call("GET", `/payslips/${id}/pdf`, "e10")).status, 200);
  assert.equal((await call("GET", `/payslips/${id}/pdf`, other.id)).status, 403);
});

test("API: HR keeps numbers and bank accounts, never their own; bad numbers are refused", async () => {
  const r = await call("PATCH", "/employees/e47/statutory", "e10", { sss_no: "34-1234567-8", bank_code: "BPI", bank_account_no: "1234 5678 90" });
  assert.equal(r.status, 200);
  assert.equal(json(r).sss_no, "3412345678");
  assert.equal(json(await call("GET", "/employees/e47/statutory", "e47")).bank_account_no, "1234567890", "the person reads their own");
  assert.equal((await call("GET", "/employees/e47/statutory", "e05")).status, 403);
  assert.equal((await call("PATCH", "/employees/e47/statutory", "e10", { sss_no: "123" })).status, 422);
  assert.equal((await call("PATCH", "/employees/e10/statutory", "e10", { bank_account_no: "999999999" })).status, 403, "not their own");
  assert.equal((await call("PATCH", "/employees/e47/statutory", "e47", { bank_account_no: "999999999" })).status, 403, "not the employee");
  const reg = await call("PATCH", "/employer-registration", "e10", { rdo_code: "049" });
  assert.equal(json(reg).rdo_code, "049");
  assert.equal((await call("PATCH", "/employer-registration", "e10", { tin: "12" })).status, 422);
  assert.equal((await call("GET", "/employer-registration", "e05")).status, 403);
});
