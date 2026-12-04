// Government filings and payroll files: the SSS, PhilHealth and Pag-IBIG remittance files, BIR 1601-C, the 1604-C
// alphalist DAT file and each 2316, the bank credit file, and the payslip PDF. Pure functions over the Database
// snapshot, so the browser (download buttons) and the API (/api/v1/filings) build the same bytes. See docs/filings.md.

import type { Database, Employee, EmployeeStatutory, EmployerRegistration, PayrollPeriod } from "./types";
import { displayName, formatDate } from "./format";
import { RULES, periodFor, sssSplit, type Payslip } from "./payroll";
import { finalPay } from "./finalpay";
import { slipFor } from "./payslips";
import { annualSummary, type AnnualSummary } from "./yearend";
import { PdfDoc, amt } from "./pdf";

// ---- Reference data ---------------------------------------------------------------------

/** Banks with a payroll credit service. The bank file is the same CSV for each; the bank's own layout is named in docs/filings.md. */
export const BANKS: { code: string; name: string }[] = [
  { code: "BDO", name: "BDO Unibank" }, { code: "BPI", name: "Bank of the Philippine Islands" }, { code: "MBTC", name: "Metrobank" },
  { code: "LBP", name: "Land Bank of the Philippines" }, { code: "PNB", name: "Philippine National Bank" }, { code: "SECB", name: "Security Bank" },
  { code: "UBP", name: "UnionBank" }, { code: "RCBC", name: "RCBC" }, { code: "CBC", name: "China Bank" }, { code: "EWB", name: "EastWest Bank" },
];
export const bankName = (code: string | null | undefined) => BANKS.find((b) => b.code === code)?.name ?? code ?? "";

export const DEFAULT_EMPLOYER_REGISTRATION: EmployerRegistration = {
  registered_name: "", tin: "", branch_code: "0000", rdo_code: "", address: "", zip_code: "",
  sss_employer_no: "", philhealth_employer_no: "", pagibig_employer_no: "", payroll_bank: "", payroll_account_no: "",
  signatory_name: "", signatory_title: "", line_of_business: "", contact_phone: "",
};

export const EMPTY_STATUTORY = (employee_id: string): EmployeeStatutory => ({
  employee_id, middle_name: null, sex: null, tin: null, sss_no: null, philhealth_no: null, pagibig_mid: null, bank_code: null, bank_account_no: null, bank_account_name: null,
});

export const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

/** The company's registrations, with the name and TIN from the account when not set here. */
export function registrationOf(db: Database): EmployerRegistration {
  const r = { ...DEFAULT_EMPLOYER_REGISTRATION, ...(db.employer_registration ?? {}) };
  return {
    ...r,
    registered_name: r.registered_name || db.organization?.legal_name || db.organization?.name || "",
    tin: r.tin || digits(db.organization?.tin).slice(0, 9),
  };
}

export const statutoryOf = (db: Database, employeeId: string): EmployeeStatutory => (db.employee_statutory ?? []).find((s) => s.employee_id === employeeId) ?? EMPTY_STATUTORY(employeeId);

// ---- Formats and checks ------------------------------------------------------------------

const groups = (d: string, sizes: number[]) => { const out: string[] = []; let i = 0; for (const n of sizes) { if (i < d.length) out.push(d.slice(i, i + n)); i += n; } return out.join("-"); };
export const formatTin = (s: string | null | undefined) => groups(digits(s), [3, 3, 3, 4]);
export const formatSss = (s: string | null | undefined) => groups(digits(s), [2, 7, 1]);
export const formatPhilhealth = (s: string | null | undefined) => groups(digits(s), [2, 9, 1]);
export const formatPagibig = (s: string | null | undefined) => groups(digits(s), [4, 4, 4]);

/** Digits each number must have. TIN: 9, with an optional 3 to 5 digit branch code that is dropped for employees. */
export const ID_RULES = {
  tin: { label: "TIN", lengths: [9, 12, 13, 14] },
  sss_no: { label: "SSS number", lengths: [10] },
  philhealth_no: { label: "PhilHealth number", lengths: [12] },
  pagibig_mid: { label: "Pag-IBIG MID", lengths: [12] },
} as const;

export type StatutoryInput = Partial<Omit<EmployeeStatutory, "employee_id">>;

/** Cleans the numbers to digits and checks their length. Returns the cleaned row and errors by field. */
export function cleanStatutory(input: StatutoryInput): { value: StatutoryInput; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const value: StatutoryInput = { ...input };
  for (const [k, rule] of Object.entries(ID_RULES) as [keyof typeof ID_RULES, (typeof ID_RULES)[keyof typeof ID_RULES]][]) {
    if (!(k in input)) continue;
    const d = digits(input[k]);
    if (!d) { value[k] = null; continue; }
    if (!(rule.lengths as readonly number[]).includes(d.length)) errors[k] = `${rule.label} has ${rule.lengths.join(" or ")} digits. This one has ${d.length}.`;
    value[k] = k === "tin" ? d.slice(0, 9) : d;
  }
  if ("bank_account_no" in input) {
    const d = digits(input.bank_account_no);
    if (d && (d.length < 6 || d.length > 20)) errors.bank_account_no = "An account number has 6 to 20 digits.";
    value.bank_account_no = d || null;
  }
  if ("bank_code" in input && input.bank_code && !BANKS.some((b) => b.code === input.bank_code)) errors.bank_code = "Pick a bank from the list.";
  if ("sex" in input && input.sex && input.sex !== "M" && input.sex !== "F") errors.sex = "Choose M or F, as on the PhilHealth record.";
  for (const k of ["middle_name", "bank_account_name"] as const) if (k in input) value[k] = input[k]?.trim() || null;
  return { value, errors };
}

export function cleanRegistration(input: Partial<EmployerRegistration>): { value: Partial<EmployerRegistration>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const value: Partial<EmployerRegistration> = {};
  const lengths: Partial<Record<keyof EmployerRegistration, number[]>> = {
    tin: [9], branch_code: [3, 4, 5], rdo_code: [3], zip_code: [4], sss_employer_no: [10, 13], philhealth_employer_no: [12], pagibig_employer_no: [12], payroll_account_no: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
  };
  for (const [k, v] of Object.entries(input) as [keyof EmployerRegistration, string][]) {
    if (lengths[k]) {
      const d = digits(v);
      if (d && !lengths[k]!.includes(d.length)) errors[k] = `Expected ${lengths[k]!.length > 3 ? "6 to 20" : lengths[k]!.join(" or ")} digits, got ${d.length}.`;
      value[k] = k === "branch_code" ? d.padStart(4, "0").slice(-4) : d;
    } else value[k] = (v ?? "").trim();
  }
  if (value.payroll_bank && !BANKS.some((b) => b.code === value.payroll_bank)) errors.payroll_bank = "Pick a bank from the list.";
  return { value, errors };
}

// ---- What the month owes ----------------------------------------------------------------

export interface RemitRow {
  employee: Employee;
  ids: EmployeeStatutory;
  monthlySalary: number; // basic monthly rate, for PhilHealth and Pag-IBIG
  sssEe: number; sssEr: number; ec: number; // sssEr excludes EC; both include the MPF part
  msc: number; // the month's SSS salary credit
  mpfEe: number; mpfEr: number; // the part of sssEe and sssEr on the salary credit above ₱20,000 (Mandatory Provident Fund)
  phEe: number; phEr: number;
  pagEe: number; pagEr: number; pagVoluntary: number;
  hired: string | null; // start date if it falls in the month
  separated: string | null; // end date if it falls in the month
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const sumKey = (ls: { key: string; amount: number }[], k: string) => ls.filter((l) => l.key === k).reduce((n, l) => n + l.amount, 0);
export const periodsOfMonth = (db: Database, month: string) => db.payroll_periods.filter((p) => p.start_date.startsWith(month)).sort((a, b) => a.start_date.localeCompare(b.start_date));

/** Contributions owed for a month, both cutoffs together. An employee share the company pays still counts as the employee's. */
export function remittance(db: Database, month: string, nowIso: string, include: (e: Employee) => boolean = () => true): RemitRow[] {
  const periods = periodsOfMonth(db, month);
  const out: RemitRow[] = [];
  for (const e of db.employees) {
    if (!include(e)) continue;
    const slips = periods.map((p) => slipFor(db, e, p, nowIso)).filter((s): s is Payslip => !!s);
    if (!slips.length) continue;
    const ee = (k: string) => slips.reduce((n, s) => n + sumKey(s.contributions, k) + sumKey(s.employer, `${k}-ee-by-er`), 0);
    const er = (k: string) => slips.reduce((n, s) => n + sumKey(s.employer, `${k}-er`), 0);
    const sssEe = ee("sss");
    const msc = sssEe / RULES.sss.employee;
    const ec = sssEe > 0 ? (msc < 15000 ? RULES.sss.ecLow : RULES.sss.ecHigh) : 0;
    const mpfShare = msc > 0 ? sssSplit(msc).mpfMsc / msc : 0;
    const row: RemitRow = {
      employee: e, ids: statutoryOf(db, e.id), monthlySalary: r2(slips[0].comp.pay_basis === "monthly" ? slips[0].comp.rate : slips[0].comp.rate * 8 * 261 / 12),
      sssEe: r2(sssEe), sssEr: r2(er("sss") - ec), ec,
      msc: r2(msc), mpfEe: r2(sssEe * mpfShare), mpfEr: r2((er("sss") - ec) * mpfShare),
      phEe: r2(ee("philhealth")), phEr: r2(er("philhealth")),
      pagEe: r2(ee("pagibig")), pagEr: r2(er("pagibig")), pagVoluntary: r2(slips.reduce((n, s) => n + sumKey(s.contributions, "pagibig-voluntary"), 0)),
      hired: e.start_date.startsWith(month) ? e.start_date : null,
      separated: e.end_date?.startsWith(month) ? e.end_date : null,
    };
    if (row.sssEe + row.phEe + row.pagEe + row.sssEr + row.phEr + row.pagEr > 0) out.push(row);
  }
  return out.sort((a, b) => a.employee.last_name.localeCompare(b.employee.last_name) || a.employee.first_name.localeCompare(b.employee.first_name));
}

// ---- Due dates -----------------------------------------------------------------------------

const lastDay = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const nextMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); };

/** SSS: the last day of the month after (RA 11199 and SSS Circular 2020-014). */
export const sssDue = (month: string) => lastDay(nextMonth(month));
/** PhilHealth: by the 15th (PEN ending 0 to 4) or the 20th (5 to 9) of the month after. */
export const philhealthDue = (month: string, pen: string) => `${nextMonth(month)}-${Number(digits(pen).slice(-1) || 0) <= 4 ? "15" : "20"}`;
/** Pag-IBIG: a window in the month after, by the first letter of the employer's name. */
export function pagibigDue(month: string, employerName: string) {
  const c = (employerName.trim()[0] ?? "A").toUpperCase();
  const day = c <= "D" ? "14" : c <= "L" ? "19" : c <= "Q" ? "24" : null;
  return day ? `${nextMonth(month)}-${day}` : lastDay(nextMonth(month));
}
/** BIR 1601-C: the 10th of the month after; December's by January 15. eFPS filers file up to 5 days later by industry group. */
export const bir1601cDue = (month: string) => (month.endsWith("-12") ? `${nextMonth(month)}-15` : `${nextMonth(month)}-10`);

// ---- Readiness -----------------------------------------------------------------------------

export type FilingKind = "sss-r3" | "philhealth-rf1" | "pagibig-mcrf" | "bir-1601c" | "bir-alphalist" | "bir-2316" | "bank-file" | "dole-13th";

const EMPLOYER_NEEDS: Record<FilingKind, (keyof EmployerRegistration)[]> = {
  "sss-r3": ["registered_name", "sss_employer_no"],
  "philhealth-rf1": ["registered_name", "philhealth_employer_no", "address"],
  "pagibig-mcrf": ["registered_name", "pagibig_employer_no", "address"],
  "bir-1601c": ["registered_name", "tin", "rdo_code", "address", "signatory_name"],
  "bir-alphalist": ["registered_name", "tin", "branch_code", "rdo_code"],
  "bir-2316": ["registered_name", "tin", "address", "zip_code", "signatory_name"],
  "bank-file": ["registered_name", "payroll_bank", "payroll_account_no"],
  "dole-13th": ["registered_name", "address", "line_of_business", "signatory_name", "signatory_title", "contact_phone"],
};
const EMPLOYEE_NEEDS: Record<FilingKind, (keyof EmployeeStatutory)[]> = {
  "sss-r3": ["sss_no"], "philhealth-rf1": ["philhealth_no"], "pagibig-mcrf": ["pagibig_mid"], "bir-1601c": [],
  "bir-alphalist": ["tin"], "bir-2316": ["tin"], "bank-file": ["bank_code", "bank_account_no"], "dole-13th": [],
};
export const FIELD_LABEL: Record<string, string> = {
  registered_name: "registered name", tin: "TIN", branch_code: "branch code", rdo_code: "RDO code", address: "registered address", zip_code: "ZIP code",
  sss_employer_no: "SSS employer number", philhealth_employer_no: "PhilHealth employer number (PEN)", pagibig_employer_no: "Pag-IBIG employer ID",
  payroll_bank: "payroll bank", payroll_account_no: "company account number", signatory_name: "authorized signatory",
  signatory_title: "signatory's title", line_of_business: "line of business", contact_phone: "contact phone",
  sss_no: "SSS number", philhealth_no: "PhilHealth number", pagibig_mid: "Pag-IBIG MID", bank_code: "bank", bank_account_no: "account number",
};

export interface Readiness { employer: string[]; people: { employee: Employee; missing: string[] }[] }

/** What's missing before a file can be filed: company registrations, and each person's numbers. */
export function readiness(db: Database, kind: FilingKind, people: Employee[]): Readiness {
  const reg = registrationOf(db);
  const employer = EMPLOYER_NEEDS[kind].filter((k) => !String(reg[k] ?? "").trim()).map((k) => FIELD_LABEL[k]);
  const peopleOut = people.map((e) => {
    const ids = statutoryOf(db, e.id);
    return { employee: e, missing: EMPLOYEE_NEEDS[kind].filter((k) => !ids[k]).map((k) => FIELD_LABEL[k]) };
  }).filter((x) => x.missing.length);
  return { employer, people: peopleOut };
}

// ---- Text helpers --------------------------------------------------------------------------

export interface FileOut { filename: string; contentType: string; body: string | Uint8Array }

/** Upper case, accents removed, only what the agencies' files accept. */
export const plain = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ñ/gi, "N").toUpperCase().replace(/[^A-Z0-9 .,'-]/g, "").trim();
const padR = (s: string, n: number) => plain(s).slice(0, n).padEnd(n, " ");
const padN = (v: number, n: number) => v.toFixed(2).padStart(n, " ").slice(-n);
const csvField = (v: string | number) => {
  let s = typeof v === "number" ? v.toFixed(2) : v;
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: (string | number)[][]) => `${rows.map((r) => r.map(csvField).join(",")).join("\r\n")}\r\n`;
const mmddyyyy = (iso: string) => `${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(0, 4)}`;
const slashDate = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
const middleInitial = (ids: EmployeeStatutory) => plain(ids.middle_name).slice(0, 1);

// ---- SSS R-3 -------------------------------------------------------------------------------

/**
 * The SSS contribution collection list (R-3) as a fixed-width text file for the month. Layout in docs/filings.md:
 * a header (00), one detail (20) per member with the quarter's three month columns, and a trailer (99) with totals.
 */
export function sssR3(db: Database, month: string, nowIso: string, include?: (e: Employee) => boolean): FileOut {
  const reg = registrationOf(db);
  const rows = remittance(db, month, nowIso, include).filter((r) => r.sssEe + r.sssEr > 0);
  const col = (Number(month.slice(5, 7)) - 1) % 3; // which month of the quarter
  const three = (v: number, w: number) => [0, 1, 2].map((i) => padN(i === col ? v : 0, w)).join("");
  const lines = [`00${padR(reg.registered_name, 30)}${month.slice(5, 7)}${month.slice(0, 4)}${digits(reg.sss_employer_no).padEnd(10, "0").slice(0, 10)}`];
  for (const r of rows) {
    const remark = r.separated ? `2${mmddyyyy(r.separated)}` : r.hired ? `1${mmddyyyy(r.hired)}` : `N${"".padEnd(8, " ")}`;
    lines.push(`20${padR(r.employee.last_name, 15)}${padR(r.employee.first_name, 15)}${middleInitial(r.ids) || " "}${digits(r.ids.sss_no).padEnd(10, "0").slice(0, 10)}${three(r2(r.sssEe + r.sssEr), 7)}${three(r.ec, 5)}${remark}`);
  }
  const ss = r2(rows.reduce((n, r) => n + r.sssEe + r.sssEr, 0));
  const ec = r2(rows.reduce((n, r) => n + r.ec, 0));
  lines.push(`99${three(ss, 12)}${three(ec, 10)}${String(rows.length).padStart(6, "0")}`);
  return { filename: `R3_${digits(reg.sss_employer_no) || "employer"}_${month.replace("-", "")}.txt`, contentType: "text/plain; charset=us-ascii", body: `${lines.join("\r\n")}\r\n` };
}

/**
 * The month's SSS contributions per member, with regular SS and the Mandatory Provident Fund (MPF) apart, for checking
 * against the payment reference (PRN) and the member's SSS record. The R-3 itself carries them together.
 */
export function sssBreakdownCsv(db: Database, month: string, nowIso: string, include?: (e: Employee) => boolean): FileOut {
  const reg = registrationOf(db);
  const rows = remittance(db, month, nowIso, include).filter((r) => r.sssEe + r.sssEr > 0);
  const line = (r: RemitRow) => {
    const ssEe = r2(r.sssEe - r.mpfEe), ssEr = r2(r.sssEr - r.mpfEr);
    return [digits(r.ids.sss_no), r.employee.last_name, r.employee.first_name, r.msc, ssEe, ssEr, r.mpfEe, r.mpfEr, r.ec, r2(r.sssEe + r.sssEr + r.ec)];
  };
  const body = rows.map(line);
  const sum = (i: number) => r2(body.reduce((n, x) => n + Number(x[i]), 0));
  return {
    filename: `SSS_breakdown_${digits(reg.sss_employer_no) || "employer"}_${month.replace("-", "")}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: csv([
      ["SSS number", "Last name", "First name", "Salary credit", "Regular SS employee", "Regular SS employer", "MPF employee", "MPF employer", "EC", "Total"],
      ...body,
      ["Total", "", "", "", sum(4), sum(5), sum(6), sum(7), sum(8), sum(9)],
    ]),
  };
}

// ---- PhilHealth RF-1 -------------------------------------------------------------------------

/** The employer remittance report (RF-1) for upload to EPRS: the employer block, one row per member, then the count. */
export function philhealthRf1(db: Database, month: string, nowIso: string, include?: (e: Employee) => boolean): FileOut {
  const reg = registrationOf(db);
  const rows = remittance(db, month, nowIso, include).filter((r) => r.phEe + r.phEr > 0);
  const body = csv([
    ["PEN", digits(reg.philhealth_employer_no)], ["EMPLOYER NAME", plain(reg.registered_name)], ["ADDRESS", plain(reg.address)], ["APPLICABLE PERIOD", `${month.slice(5, 7)}${month.slice(0, 4)}`],
    ["PIN", "SURNAME", "SUFFIX", "GIVEN NAME", "MIDDLE NAME", "DATE OF BIRTH", "SEX", "MONTHLY BASIC SALARY", "PERSONAL SHARE", "EMPLOYER SHARE", "STATUS", "EFFECTIVE DATE"],
    ...rows.map((r) => [
      digits(r.ids.philhealth_no), plain(r.employee.last_name), "", plain(r.employee.first_name), plain(r.ids.middle_name), r.employee.birth_date ? mmddyyyy(r.employee.birth_date) : "", r.ids.sex ?? "",
      r.monthlySalary, r.phEe, r.phEr, r.separated ? "S" : r.hired ? "NH" : "A", r.separated ? mmddyyyy(r.separated) : r.hired ? mmddyyyy(r.hired) : "",
    ]),
    ["TOTAL", "", "", "", "", "", "", "", r2(rows.reduce((n, r) => n + r.phEe, 0)), r2(rows.reduce((n, r) => n + r.phEr, 0)), String(rows.length), ""],
  ]);
  return { filename: `RF1_${digits(reg.philhealth_employer_no) || "employer"}_${month.replace("-", "")}.csv`, contentType: "text/csv; charset=utf-8", body };
}

// ---- Pag-IBIG MCRF ---------------------------------------------------------------------------

/** The membership contribution remittance form (MCRF) for upload to eSRS, one row per member. Voluntary savings are their own column. */
export function pagibigMcrf(db: Database, month: string, nowIso: string, include?: (e: Employee) => boolean): FileOut {
  const reg = registrationOf(db);
  const rows = remittance(db, month, nowIso, include).filter((r) => r.pagEe + r.pagEr + r.pagVoluntary > 0);
  const period = month.replace("-", "");
  const body = csv([
    ["EMPLOYER ID", digits(reg.pagibig_employer_no)], ["EMPLOYER NAME", plain(reg.registered_name)], ["ADDRESS", plain(reg.address)], ["PERIOD COVERED", period],
    ["PAG-IBIG MID NO", "EMPLOYEE ID", "LAST NAME", "FIRST NAME", "NAME EXTENSION", "MIDDLE NAME", "PERIOD COVERED", "MONTHLY COMPENSATION", "EE SHARE", "ER SHARE", "EE VOLUNTARY", "REMARKS"],
    ...rows.map((r) => [
      digits(r.ids.pagibig_mid), r.employee.employee_number, plain(r.employee.last_name), plain(r.employee.first_name), "", plain(r.ids.middle_name), period,
      r.monthlySalary, r.pagEe, r.pagEr, r.pagVoluntary, r.separated ? `SEPARATED ${mmddyyyy(r.separated)}` : r.hired ? `NEW ${mmddyyyy(r.hired)}` : "",
    ]),
    ["TOTAL", "", "", "", "", "", "", "", r2(rows.reduce((n, r) => n + r.pagEe, 0)), r2(rows.reduce((n, r) => n + r.pagEr, 0)), r2(rows.reduce((n, r) => n + r.pagVoluntary, 0)), String(rows.length)],
  ]);
  return { filename: `MCRF_${digits(reg.pagibig_employer_no) || "employer"}_${period}.csv`, contentType: "text/csv; charset=utf-8", body };
}

// ---- BIR 1601-C --------------------------------------------------------------------------------

export interface Figures1601C {
  month: string; due: string; people: number;
  total: number; // item 14: total amount of compensation
  mwePay: number; // 15-16: statutory minimum wage, and holiday, overtime, night and hazard pay of MWEs
  benefits: number; // 17-18: 13th month and other benefits within the limit, de minimis, reimbursements
  contributions: number; // 19: SSS, PhilHealth and Pag-IBIG employee shares and union dues
  nonTaxable: number; // 21
  taxable: number; // 22
  taxWithheld: number; // 25
}

export function figures1601C(db: Database, month: string, nowIso: string, include: (e: Employee) => boolean = () => true): Figures1601C {
  const periods = periodsOfMonth(db, month);
  const slips = db.employees.filter(include).flatMap((e) => periods.map((p) => slipFor(db, e, p, nowIso)).filter((s): s is Payslip => !!s));
  const s = (f: (x: Payslip) => number) => r2(slips.reduce((n, x) => n + f(x), 0));
  // Employee shares the company pays are taxable compensation too (lib/payroll.ts), though not in gross pay.
  const erPaid = (x: Payslip) => x.employer.filter((l) => l.key.endsWith("-ee-by-er")).reduce((n, l) => n + l.amount, 0);
  const total = s((x) => x.gross + erPaid(x)), taxable = s((x) => x.taxable), benefits = s((x) => x.nonTaxable);
  const nonTaxable = r2(Math.max(0, total - taxable));
  const contributions = s((x) => (x.mwe ? 0 : x.contributions.filter((l) => l.key !== "pagibig-voluntary").reduce((n, l) => n + l.amount, 0)));
  return {
    month, due: bir1601cDue(month), people: new Set(slips.map((x) => x.employee.id)).size,
    total, benefits, contributions, mwePay: r2(Math.max(0, nonTaxable - benefits - contributions)), nonTaxable, taxable, taxWithheld: s((x) => x.tax),
  };
}

const monthLabel = (ym: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));

function pdfHeader(doc: PdfDoc, title: string, sub: string, reg: EmployerRegistration) {
  doc.text({ x: 48, y: 56, text: title, size: 15, bold: true });
  doc.text({ x: doc.width - 48, y: 56, text: reg.registered_name, size: 10, bold: true, align: "right" });
  doc.text({ x: doc.width - 48, y: 70, text: `TIN ${formatTin(reg.tin)}${reg.branch_code ? ` ${reg.branch_code}` : ""}${reg.rdo_code ? ` · RDO ${reg.rdo_code}` : ""}`, size: 8.5, align: "right" });
  doc.text({ x: 48, y: 90, text: sub, size: 9 });
  doc.line(48, 100, doc.width - 48, 100, 0.75, 0.3);
  return 122;
}

function rowsBlock(doc: PdfDoc, y: number, rows: [string, string, number, boolean?][]) {
  for (const [item, label, v, strong] of rows) {
    if (strong) doc.rect(48, y - 11, doc.width - 96, 16, 0.94);
    doc.text({ x: 52, y, text: item, size: 8.5 });
    doc.text({ x: 84, y, text: label, size: 9, bold: !!strong });
    doc.text({ x: doc.width - 52, y, text: amt(v), size: 9, bold: !!strong, align: "right" });
    y += 18;
  }
  return y;
}

/** A 1601-C worksheet: the return's compensation items with this month's figures, to copy into eFPS or eBIRForms. */
export function bir1601cPdf(db: Database, month: string, nowIso: string): FileOut {
  const reg = registrationOf(db);
  const f = figures1601C(db, month, nowIso);
  const doc = new PdfDoc(`BIR 1601-C worksheet ${month}`);
  let y = pdfHeader(doc, "BIR Form 1601-C worksheet", `Monthly remittance return of income taxes withheld on compensation · ${monthLabel(month)} · due ${formatDate(f.due)}`, reg);
  y = rowsBlock(doc, y, [
    ["14", "Total amount of compensation", f.total, true],
    ["15-16", "Statutory minimum wage of MWEs, with their holiday, overtime, night and hazard pay", f.mwePay],
    ["17-18", "13th month and other benefits within the limit, de minimis benefits, reimbursements", f.benefits],
    ["19", "SSS, PhilHealth, Pag-IBIG employee shares and union dues (non-MWE)", f.contributions],
    ["21", "Total non-taxable compensation", f.nonTaxable, true],
    ["22", "Taxable compensation", f.taxable, true],
    ["25", "Total taxes withheld", f.taxWithheld, true],
  ]);
  y += 10;
  y = doc.paragraph(48, y, doc.width - 96, `${f.people} employees. Figures come from the payslips of ${monthLabel(month)}, both cutoffs. Penalties and adjustments from earlier months (items 26 to 29) aren't included. Copy these items into the return in eFPS or eBIRForms; this worksheet is not the return.`);
  doc.text({ x: 48, y: y + 30, text: reg.signatory_name || "Authorized signatory", size: 9, bold: true });
  doc.text({ x: 48, y: y + 43, text: reg.signatory_title, size: 8.5 });
  return { filename: `1601C_${reg.tin || "employer"}_${month.replace("-", "")}.pdf`, contentType: "application/pdf", body: doc.bytes() };
}

// ---- BIR 1604-C alphalist -------------------------------------------------------------------------

/**
 * The alphalist DAT file for BIR Form 1604-C: Schedule 1 (employees other than MWEs) or Schedule 2 (minimum wage
 * earners). Header H1604C, one D line per employee, a C control line with the totals. Layout in docs/filings.md.
 */
export function alphalistDat(db: Database, year: number, schedule: 1 | 2, nowIso: string, include: (e: Employee) => boolean = () => true): FileOut {
  const reg = registrationOf(db);
  const tin = digits(reg.tin).padEnd(9, "0").slice(0, 9);
  const branch = (reg.branch_code || "0000").padStart(4, "0");
  const period = `12/31/${year}`;
  const list = db.employees.filter(include).map((e) => annualSummary(db, e, year, nowIso)).filter((a): a is AnnualSummary => !!a && a.mwe === (schedule === 2))
    .sort((a, b) => a.employee.last_name.localeCompare(b.employee.last_name) || a.employee.first_name.localeCompare(b.employee.first_name));
  const q = (s: string) => `"${plain(s).replace(/"/g, "")}"`;
  const n = (v: number) => v.toFixed(2);
  const lines = [`H1604C,${tin},${branch},${period},${digits(reg.rdo_code)}`];
  const t = { gross: 0, nonTax: 0, mandatory: 0, taxable: 0, due: 0, withheld: 0, adj: 0 };
  list.forEach((a, i) => {
    const ids = statutoryOf(db, a.employee.id);
    const from = a.employee.start_date > `${year}-01-01` ? a.employee.start_date : `${year}-01-01`;
    const to = a.employee.end_date && a.employee.end_date < `${year}-12-31` ? a.employee.end_date : `${year}-12-31`;
    lines.push([
      `D${schedule}`, "1604C", tin, branch, period, i + 1, digits(ids.tin).padEnd(9, "0").slice(0, 9), "0000",
      q(a.employee.last_name), q(a.employee.first_name), q(ids.middle_name ?? ""), slashDate(from), slashDate(to),
      n(a.gross), n(a.nonTaxable), n(a.mandatory), n(a.taxable), n(a.taxDue), n(a.taxWithheld - a.decemberAdjustment), n(a.decemberAdjustment), n(a.taxWithheld),
      a.substitutedFiling ? "Y" : "N",
    ].join(","));
    t.gross += a.gross; t.nonTax += a.nonTaxable; t.mandatory += a.mandatory; t.taxable += a.taxable; t.due += a.taxDue; t.withheld += a.taxWithheld; t.adj += a.decemberAdjustment;
  });
  lines.push([`C${schedule}`, "1604C", tin, branch, period, n(t.gross), n(t.nonTax), n(t.mandatory), n(t.taxable), n(t.due), n(t.withheld - t.adj), n(t.adj), n(t.withheld)].join(","));
  return { filename: `${tin}${branch}1231${year}1604C${schedule === 2 ? "S2" : "S1"}.DAT`, contentType: "text/plain; charset=us-ascii", body: `${lines.join("\r\n")}\r\n` };
}

// ---- BIR 2316 ------------------------------------------------------------------------------------

/** The certificate of compensation payment and tax withheld, one page per employee, with the BIR form's parts and items. */
export function bir2316Pdf(db: Database, year: number, nowIso: string, employeeIds?: string[]): FileOut | null {
  const reg = registrationOf(db);
  const people = db.employees.filter((e) => !employeeIds || employeeIds.includes(e.id));
  const list = people.map((e) => annualSummary(db, e, year, nowIso)).filter((a): a is AnnualSummary => !!a);
  if (!list.length) return null;
  const doc = new PdfDoc(`BIR 2316 ${year}`);
  list.forEach((a, i) => {
    if (i) doc.addPage();
    const ids = statutoryOf(db, a.employee.id);
    let y = pdfHeader(doc, "BIR Form 2316", `Certificate of compensation payment and tax withheld · calendar year ${year}${a.estimated ? " · ESTIMATE until December is paid" : ""}`, reg);
    doc.text({ x: 48, y, text: "Part I  Employee", size: 10, bold: true }); y += 16;
    const field = (label: string, value: string, x: number) => { doc.text({ x, y, text: label, size: 7.5 }); doc.text({ x, y: y + 11, text: value || "-", size: 9.5, bold: true }); };
    field("Name (last, first, middle)", `${plain(a.employee.last_name)}, ${plain(a.employee.first_name)} ${plain(ids.middle_name)}`.trim(), 48);
    field("TIN", formatTin(ids.tin), 360); y += 28;
    field("Birth date", a.employee.birth_date ? formatDate(a.employee.birth_date) : "", 48);
    field("Period", `${formatDate(a.employee.start_date > `${year}-01-01` ? a.employee.start_date : `${year}-01-01`)} to ${formatDate(a.employee.end_date && a.employee.end_date < `${year}-12-31` ? a.employee.end_date : `${year}-12-31`)}`, 200);
    field("Minimum wage earner", a.mwe ? "Yes" : "No", 420); y += 34;
    doc.text({ x: 48, y, text: "Part II  Employer", size: 10, bold: true }); y += 16;
    field("Registered name", plain(reg.registered_name), 48); field("TIN", `${formatTin(reg.tin)} ${reg.branch_code}`, 360); y += 28;
    field("Registered address", `${plain(reg.address)} ${reg.zip_code}`.trim(), 48); y += 34;
    doc.text({ x: 48, y, text: "Part IV-A  Summary", size: 10, bold: true }); y += 18;
    y = rowsBlock(doc, y, [
      ["19", "Gross compensation income from present employer", a.gross, true],
      ["20", "Less: total non-taxable or exempt compensation", r2(Math.max(0, a.gross - a.taxable))],
      ["21", "Taxable compensation income from present employer", a.taxable, true],
      ["23", "Gross taxable compensation income", a.taxable],
      ["24", "Tax due", a.taxDue, true],
      ["25A", "Tax withheld, present employer", a.taxWithheld],
      ["26", "Total amount of taxes withheld as adjusted", a.taxWithheld, true],
    ]);
    y += 4;
    doc.text({ x: 48, y, text: "Part IV-B  Details of non-taxable compensation", size: 10, bold: true }); y += 18;
    y = rowsBlock(doc, y, [
      ["36-37", "13th month and other benefits, de minimis benefits, reimbursements", a.nonTaxable],
      ["38", "SSS, PhilHealth, Pag-IBIG contributions and union dues (employee share)", a.mandatory],
      ["29-35", "Statutory minimum wage of MWEs and their holiday, overtime, night and hazard pay", r2(Math.max(0, a.gross - a.nonTaxable - a.mandatory - a.taxable))],
    ]);
    y += 8;
    y = doc.paragraph(48, y, doc.width - 96, a.substitutedFiling
      ? "The employee qualifies for substituted filing (RR 11-2018): one employer for the whole year and tax correctly withheld. Signed by both, this certificate serves as the annual income tax return in place of BIR Form 1700."
      : "The employee doesn't qualify for substituted filing on this record (joined during the year, left, or has another employer). They may need to file BIR Form 1700.", 8.5);
    y += 24;
    doc.line(48, y, 260, y); doc.line(335, y, doc.width - 48, y);
    doc.text({ x: 48, y: y + 12, text: `${reg.signatory_name || "Authorized signatory"}${reg.signatory_title ? `, ${reg.signatory_title}` : ""}`, size: 8.5 });
    doc.text({ x: 335, y: y + 12, text: `${plain(a.employee.first_name)} ${plain(a.employee.last_name)}, employee`, size: 8.5 });
    doc.text({ x: 48, y: doc.height - 40, text: "Figures from PinoyHRIS payroll. Give the employee a signed copy by January 31; file the duplicates with the BIR by February 28.", size: 7.5 });
  });
  const one = list.length === 1 ? `_${list[0].employee.employee_number}` : "";
  return { filename: `2316_${year}${one}.pdf`, contentType: "application/pdf", body: doc.bytes() };
}

// ---- Bank credit file --------------------------------------------------------------------------------

export interface BankLine { employee: Employee; ids: EmployeeStatutory; net: number }

/** Net pay per person for a period, for the bank's payroll credit upload. People without an account are left out (see readiness). */
export function bankLines(db: Database, period: PayrollPeriod, nowIso: string, include: (e: Employee) => boolean = () => true): { lines: BankLine[]; missing: BankLine[] } {
  const all = db.employees.filter(include).map((e) => ({ e, s: slipFor(db, e, period, nowIso) })).filter((x) => x.s && x.s.net > 0)
    .map(({ e, s }) => ({ employee: e, ids: statutoryOf(db, e.id), net: r2(s!.net) }))
    .sort((a, b) => a.employee.last_name.localeCompare(b.employee.last_name));
  return { lines: all.filter((l) => l.ids.bank_account_no), missing: all.filter((l) => !l.ids.bank_account_no) };
}

/** The payroll credit file: the company account and credit date, one line per account, and a total row with the count and amount. */
export function bankFile(db: Database, period: PayrollPeriod, nowIso: string): FileOut {
  const reg = registrationOf(db);
  const { lines } = bankLines(db, period, nowIso);
  const total = r2(lines.reduce((n, l) => n + l.net, 0));
  const body = csv([
    ["COMPANY", plain(reg.registered_name)], ["FUNDING ACCOUNT", digits(reg.payroll_account_no)], ["BANK", reg.payroll_bank], ["CREDIT DATE", mmddyyyy(period.pay_date)],
    ["ACCOUNT NUMBER", "ACCOUNT NAME", "AMOUNT", "BANK", "EMPLOYEE ID", "REFERENCE"],
    ...lines.map((l) => [digits(l.ids.bank_account_no), plain(l.ids.bank_account_name || `${l.employee.last_name}, ${l.employee.first_name}`), l.net, l.ids.bank_code ?? "", l.employee.employee_number, `PAY ${period.start_date.replace(/-/g, "")}`]),
    ["TOTAL", String(lines.length), total, "", "", ""],
  ]);
  return { filename: `bankfile_${reg.payroll_bank || "bank"}_${period.pay_date.replace(/-/g, "")}.csv`, contentType: "text/csv; charset=utf-8", body };
}

// ---- Payslip PDF -----------------------------------------------------------------------------------------

/** The payslip as a PDF: earnings, deductions, contributions, tax and net pay, with the employer's shares for reference. */
export function payslipPdf(db: Database, s: Payslip): FileOut {
  const reg = registrationOf(db);
  const doc = new PdfDoc(`Payslip ${s.period.start_date} ${displayName(s.employee)}`);
  let y = pdfHeader(doc, "Payslip", `${formatDate(s.period.start_date)} to ${formatDate(s.period.end_date)} · paid ${formatDate(s.period.pay_date)}${s.period.status === "open" ? " · ESTIMATE, payroll not finalized" : ""}`, reg);
  const ids = statutoryOf(db, s.employee.id);
  doc.text({ x: 48, y, text: `${s.employee.first_name} ${s.employee.last_name}`, size: 12, bold: true });
  doc.text({ x: doc.width - 48, y, text: `Employee no. ${s.employee.employee_number}`, size: 9, align: "right" }); y += 14;
  doc.text({ x: 48, y, text: s.employee.job_title, size: 9 });
  doc.text({ x: doc.width - 48, y, text: [ids.tin ? `TIN ${formatTin(ids.tin)}` : null, ids.sss_no ? `SSS ${formatSss(ids.sss_no)}` : null].filter(Boolean).join("   "), size: 8.5, align: "right" }); y += 24;

  const section = (title: string, lines: { label: string; detail?: string; amount: number }[], sign = 1) => {
    if (!lines.length) return;
    doc.text({ x: 48, y, text: title, size: 10, bold: true }); y += 6;
    doc.line(48, y, doc.width - 48, y); y += 13;
    for (const l of lines) {
      if (y > doc.height - 90) { doc.addPage(); y = 60; }
      doc.text({ x: 52, y, text: l.label, size: 9 });
      if (l.detail) doc.text({ x: 250, y, text: l.detail.length > 60 ? `${l.detail.slice(0, 58)}...` : l.detail, size: 7.5 });
      doc.text({ x: doc.width - 52, y, text: amt(sign * l.amount), size: 9, align: "right" });
      y += 14;
    }
    y += 8;
  };
  section("Earnings", [...s.earnings, ...s.additions]);
  section("Time not worked", s.deductions, -1);
  doc.rect(48, y - 11, doc.width - 96, 16, 0.94);
  doc.text({ x: 52, y, text: "Gross pay", size: 9.5, bold: true }); doc.text({ x: doc.width - 52, y, text: amt(s.gross), size: 9.5, bold: true, align: "right" }); y += 24;
  section("Contributions", s.contributions, -1);
  section("Withholding tax", [{ label: "Withholding tax", amount: s.tax }], -1);
  section("Other deductions", s.otherDeductions, -1);
  doc.rect(48, y - 13, doc.width - 96, 20, 0.88);
  doc.text({ x: 52, y, text: "Net pay", size: 12, bold: true }); doc.text({ x: doc.width - 52, y, text: `PHP ${amt(s.net)}`, size: 12, bold: true, align: "right" }); y += 30;
  if (s.employer.length) section("Paid by the company (not deducted)", s.employer);
  if (s.deferred.length) section("Carried to the next cutoff", s.deferred);
  doc.text({ x: 48, y: doc.height - 40, text: `Generated by PinoyHRIS payroll. Questions about this payslip go to HR.${s.mwe ? " Minimum wage earner: exempt from tax on the minimum wage and its premiums." : ""}`, size: 7.5 });
  return { filename: `payslip_${s.employee.employee_number}_${s.period.start_date}.pdf`, contentType: "application/pdf", body: doc.bytes() };
}

// ---- The list the filings page shows -------------------------------------------------------------------

export interface FilingInfo { kind: FilingKind; agency: string; title: string; what: string; due: string | null; per: "month" | "year" | "period" }

export function monthlyFilings(db: Database, month: string): FilingInfo[] {
  const reg = registrationOf(db);
  return [
    { kind: "sss-r3", agency: "SSS", title: "R-3 contribution collection list", what: "Text file for the SSS contribution upload, with SS (MPF included) and EC per member. The SS and MPF file splits them, for checking against the PRN.", due: sssDue(month), per: "month" },
    { kind: "philhealth-rf1", agency: "PhilHealth", title: "RF-1 remittance report", what: "CSV for the PhilHealth EPRS upload, with personal and employer shares.", due: philhealthDue(month, reg.philhealth_employer_no), per: "month" },
    { kind: "pagibig-mcrf", agency: "Pag-IBIG", title: "MCRF contribution remittance", what: "CSV for the Pag-IBIG eSRS upload, with employee, employer and voluntary shares.", due: pagibigDue(month, reg.registered_name), per: "month" },
    { kind: "bir-1601c", agency: "BIR", title: "1601-C worksheet", what: "PDF with the return's items for tax withheld on compensation, to copy into eFPS or eBIRForms.", due: bir1601cDue(month), per: "month" },
  ];
}

export function annualFilings(year: number): FilingInfo[] {
  return [
    { kind: "bir-alphalist", agency: "BIR", title: "1604-C alphalist (DAT)", what: "Schedule 1 (employees) and Schedule 2 (minimum wage earners), for the BIR's validation module and eSubmission.", due: `${year + 1}-01-31`, per: "year" },
    { kind: "dole-13th", agency: "DOLE", title: "13th month pay compliance report", what: "Establishment details, employment, who received 13th month pay and how much, for the DOLE online report (reports.dole.gov.ph).", due: `${year + 1}-01-15`, per: "year" },
    { kind: "bir-2316", agency: "BIR", title: "2316 certificates (PDF)", what: "One page per employee, for signing. Give employees theirs by January 31, file duplicates by February 28.", due: `${year + 1}-01-31`, per: "year" },
  ];
}

export const nextDue = (dates: string[], today: string) => dates.filter((d) => d >= today).sort()[0] ?? null;

// ---- DOLE 13th month pay compliance report ---------------------------------------------------

export interface ThirteenthRow {
  employee: Employee;
  rankAndFile: boolean; // PD 851 covers rank-and-file; managers are paid only by company policy
  amount: number;
  paidIn: "December payroll" | "Final pay" | "Not paid";
}
export interface ThirteenthReport {
  year: number;
  due: string;
  establishment: { name: string; address: string; line_of_business: string; contact: string; position: string; phone: string };
  totalEmployment: number; // everyone on the Philippine payroll at any time in the year
  rankAndFile: number;
  recipients: number;
  total: number;
  rows: ThirteenthRow[];
  /** Rank-and-file who worked at least a month and got nothing: the report shouldn't be filed with these. */
  missing: ThirteenthRow[];
}

/**
 * The 13th month pay compliance report (PD 851 IRR Sec. 7; DOLE Labor Advisory No. 21, s. 2026): establishment,
 * total employment, the workers who received it, the amount each received and the total, and who answers for it.
 * Amounts come from the payslips (the December payroll) and, for people who left during the year, final pay.
 */
export function thirteenthReport(db: Database, year: number, nowIso: string): ThirteenthReport {
  const reg = registrationOf(db);
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const periods = db.payroll_periods.filter((p) => p.start_date >= from && p.start_date <= to);
  const dec = `${year}-12-01`;
  if (!periods.some((p) => p.start_date === dec)) periods.push({ ...periodFor(dec), status: "open", finalized_at: null, finalized_by: null });
  const rows: ThirteenthRow[] = db.employees.flatMap((e) => {
    const comp = db.compensation.find((c) => c.employee_id === e.id && c.on_ph_payroll);
    if (!comp || e.start_date > to || (e.end_date && e.end_date < from)) return [];
    const viaPayroll = periods.reduce((n, p) => n + (slipFor(db, e, p, nowIso)?.additions.filter((l) => l.key === "13th").reduce((m, l) => m + l.amount, 0) ?? 0), 0);
    const left = e.end_date && e.end_date <= to && e.end_date < dec;
    const viaFinal = left && e.separation_reason ? finalPay(db, e, e.end_date!, e.separation_reason, nowIso).lines.filter((l) => l.key === "13th").reduce((n, l) => n + l.amount, 0) : 0;
    const amount = r2(viaPayroll + viaFinal);
    return [{ employee: e, rankAndFile: !comp.is_managerial, amount, paidIn: viaPayroll > 0 ? "December payroll" as const : viaFinal > 0 ? "Final pay" as const : "Not paid" as const }];
  }).sort((a, b) => a.employee.last_name.localeCompare(b.employee.last_name) || a.employee.first_name.localeCompare(b.employee.first_name));
  const workedAMonth = (e: Employee) => {
    const a = e.start_date > from ? e.start_date : from, b = e.end_date && e.end_date < to ? e.end_date : to;
    return (Date.parse(b) - Date.parse(a)) / 86400000 + 1 >= 30;
  };
  const paid = rows.filter((r) => r.amount > 0);
  return {
    year, due: `${year + 1}-01-15`,
    establishment: { name: reg.registered_name, address: reg.address, line_of_business: reg.line_of_business, contact: reg.signatory_name, position: reg.signatory_title, phone: reg.contact_phone },
    totalEmployment: rows.length,
    rankAndFile: rows.filter((r) => r.rankAndFile).length,
    recipients: paid.length,
    total: r2(paid.reduce((n, r) => n + r.amount, 0)),
    rows,
    missing: rows.filter((r) => r.rankAndFile && r.amount === 0 && workedAMonth(r.employee)),
  };
}

/** The report as a CSV: the establishment block, the totals, then one row per employee. */
export function thirteenthCsv(db: Database, year: number, nowIso: string): FileOut {
  const r = thirteenthReport(db, year, nowIso);
  const e = r.establishment;
  const rows: (string | number)[][] = [
    ["13th Month Pay Compliance Report", String(year)],
    ["Name of establishment", e.name], ["Address", e.address], ["Main product or line of business", e.line_of_business],
    ["Total employment", String(r.totalEmployment)], ["Rank-and-file employees", String(r.rankAndFile)],
    ["Number of workers who received 13th month pay", String(r.recipients)], ["Total amount of 13th month pay granted", r.total],
    ["Person providing the information", e.contact], ["Position", e.position], ["Telephone", e.phone],
    [],
    ["Employee number", "Last name", "First name", "Rank and file", "13th month pay", "Paid in"],
    ...r.rows.map((x) => [x.employee.employee_number, x.employee.last_name, x.employee.first_name, x.rankAndFile ? "Yes" : "No", x.amount, x.paidIn]),
  ];
  return { filename: `DOLE_13th_month_${year}.csv`, contentType: "text/csv; charset=utf-8", body: csv(rows) };
}
