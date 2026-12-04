// Importing people and their pay from a CSV (docs/imports.md). For going live with an existing workforce, and for
// bulk updates after. One row per person, matched to an existing record by work email or employee number.
// planImport checks every row and says what would happen; changesetFor turns a plan into rows to save.
// Both run in the browser (preview) and on the server (the real import), so they always agree.

import type { Compensation, Database, Department, Employee, EmployeeStatutory, EmploymentEvent, EmploymentStatusPH, EmploymentType, PayBasis } from "./types";
import { cleanStatutory, EMPTY_STATUTORY, BANKS } from "./filings";
import { probationEndFor } from "./employment";
import { WEEKDAY_NAMES, normalizeRestDays, validateRestDays } from "./schedule";
import { belowMinimumWage, DEFAULT_SETTINGS } from "./payroll";

export const IMPORT_LIMITS = { rows: 3000, bytes: 900 * 1024 }; // under the API body cap of 1 MB

/** Columns, in template order. Header names are matched case-insensitively, with spaces or dashes for underscores. */
export const IMPORT_COLUMNS = [
  { key: "employee_number", hint: "Your own number. Empty: one is given." },
  { key: "first_name", hint: "Required for someone new." },
  { key: "middle_name", hint: "For the government files." },
  { key: "last_name", hint: "Required for someone new." },
  { key: "preferred_name", hint: "" },
  { key: "work_email", hint: "Required. How rows are matched to people already here." },
  { key: "phone", hint: "" },
  { key: "birth_date", hint: "YYYY-MM-DD or MM/DD/YYYY." },
  { key: "sex", hint: "M or F, as on the PhilHealth record." },
  { key: "job_title", hint: "Required for someone new." },
  { key: "department", hint: "By name. New names become new departments." },
  { key: "branch", hint: "By name. Must exist already." },
  { key: "client", hint: "Client account, by code or name." },
  { key: "manager_email", hint: "Their manager's work email, here or in the file." },
  { key: "start_date", hint: "Required for someone new." },
  { key: "employment_type", hint: "full_time, part_time, contractor or intern." },
  { key: "employment_status", hint: "probationary, regular, project, seasonal, casual or fixed_term." },
  { key: "regularized_on", hint: "For regular employees, if known." },
  { key: "contract_end_date", hint: "For project, seasonal and fixed-term." },
  { key: "shift_code", hint: "A shift code, like PH-D0900." },
  { key: "rest_days", hint: "Like Sat Sun, or Fri Sat. Empty: Saturday and Sunday." },
  { key: "pay_basis", hint: "monthly or hourly." },
  { key: "rate", hint: "PHP per month, or per hour." },
  { key: "managerial", hint: "yes or no (no overtime or holiday premium, Art. 82)." },
  { key: "on_ph_payroll", hint: "yes or no. Default yes." },
  { key: "pay_effective_from", hint: "When this rate started. Default: the start date." },
  { key: "tin", hint: "" },
  { key: "sss_no", hint: "" },
  { key: "philhealth_no", hint: "" },
  { key: "pagibig_mid", hint: "" },
  { key: "bank", hint: "Bank code, like BDO or BPI." },
  { key: "bank_account_no", hint: "" },
  { key: "bank_account_name", hint: "If different from their name." },
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number]["key"];

export const IMPORT_TEMPLATE = [
  IMPORT_COLUMNS.map((c) => c.key).join(","),
  "1001,Maria,Santos,Reyes,,maria.reyes@example.ph,+63 917 555 0101,1990-04-12,F,Customer Service Representative,Client Operations,Manila,,ana.cruz@example.ph,2024-03-04,full_time,regular,2024-09-01,,PH-D2200,Sat Sun,monthly,22000,no,yes,2025-01-01,123456789,3412345678,121234567890,121212345678,BDO,001234567890,",
].join("\n");

// ---- CSV ----------------------------------------------------------------------------------------

/** RFC 4180: quoted fields, doubled quotes, commas and line breaks inside quotes. A leading byte order mark is dropped. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

const headerKey = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/^email$/, "work_email");

/** YYYY-MM-DD, or MM/DD/YYYY as Excel writes it in the Philippines. */
export function parseDate(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (us) m = [s, us[3], us[1].padStart(2, "0"), us[2].padStart(2, "0")] as RegExpMatchArray;
  }
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
const parseBool = (v: string): boolean | null => (/^(y|yes|true|1)$/i.test(v.trim()) ? true : /^(n|no|false|0)$/i.test(v.trim()) ? false : null);
const parseMoney = (v: string): number | null => {
  const n = Number(v.replace(/PHP|₱|,|\s/gi, ""));
  return Number.isFinite(n) ? n : null;
};
/** "Sat Sun", "Fri;Sat", "Friday, Saturday" to weekday numbers. */
export function parseRestDays(v: string): number[] | null {
  const parts = v.split(/[\s,;/]+/).filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    const i = WEEKDAY_NAMES.findIndex((n) => n.toLowerCase().startsWith(p.toLowerCase().slice(0, 3)) && p.length >= 2);
    if (i < 0) return null;
    out.push(i);
  }
  return out;
}

// ---- Planning -------------------------------------------------------------------------------------

export type ImportAction = "create" | "update" | "unchanged";
export interface ImportRow {
  line: number;
  email: string;
  name: string;
  action: ImportAction;
  employeeId: string | null; // the existing person, for updates
  errors: string[];
  warnings: string[];
  /** Plain-language list of what changes, for the preview. */
  changes: string[];
  values: Partial<Record<ImportColumn, string>>;
}
export interface ImportPlan {
  fileErrors: string[];
  ignoredColumns: string[];
  rows: ImportRow[];
  newDepartments: string[];
}

const EMP_TYPES: EmploymentType[] = ["full_time", "part_time", "contractor", "intern"];
const EMP_STATUS: EmploymentStatusPH[] = ["probationary", "regular", "project", "seasonal", "casual", "fixed_term"];
const norm = (s: string) => s.trim().toLowerCase();

/** Checks a file against the company's data. Nothing is saved. */
export function planImport(db: Database, text: string, today: string): ImportPlan {
  const plan: ImportPlan = { fileErrors: [], ignoredColumns: [], rows: [], newDepartments: [] };
  if (text.length > IMPORT_LIMITS.bytes) { plan.fileErrors.push("The file is over 900 KB. Split it into smaller files."); return plan; }
  const grid = parseCsv(text);
  if (grid.length < 2) { plan.fileErrors.push("The file has no rows under the header."); return plan; }
  if (grid.length - 1 > IMPORT_LIMITS.rows) { plan.fileErrors.push(`The file has ${grid.length - 1} rows. Import up to ${IMPORT_LIMITS.rows} at a time.`); return plan; }
  const header = grid[0].map(headerKey);
  const known = new Set<string>(IMPORT_COLUMNS.map((c) => c.key));
  plan.ignoredColumns = grid[0].filter((_, i) => !known.has(header[i]) && grid[0][i].trim());
  if (!header.includes("work_email")) { plan.fileErrors.push("The file needs a work_email column: it's how rows are matched to people."); return plan; }
  const dupHeader = header.find((h, i) => known.has(h) && header.indexOf(h) !== i);
  if (dupHeader) { plan.fileErrors.push(`The ${dupHeader} column appears twice.`); return plan; }

  const byEmail = new Map(db.employees.map((e) => [norm(e.work_email), e]));
  const byNumber = new Map(db.employees.map((e) => [norm(e.employee_number), e]));
  const fileEmails = new Map<string, number>();
  const fileNumbers = new Map<string, number>();
  const newDepts = new Map<string, string>();

  for (let r = 1; r < grid.length; r++) {
    const cells = grid[r];
    const values: Partial<Record<ImportColumn, string>> = {};
    header.forEach((h, i) => { if (known.has(h)) values[h as ImportColumn] = (cells[i] ?? "").trim(); });
    const v = (k: ImportColumn) => values[k] ?? "";
    const has = (k: ImportColumn) => v(k) !== "";
    const errors: string[] = [], warnings: string[] = [], changes: string[] = [];
    const email = norm(v("work_email"));
    const line = r + 1;

    let existing: Employee | undefined;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("work_email is missing or isn't an email.");
    else {
      existing = byEmail.get(email);
      if (fileEmails.has(email)) errors.push(`${email} is also on line ${fileEmails.get(email)}.`);
      fileEmails.set(email, line);
    }
    if (has("employee_number")) {
      const num = norm(v("employee_number"));
      const other = byNumber.get(num);
      if (other && other.id !== existing?.id) errors.push(`Employee number ${v("employee_number")} belongs to ${other.first_name} ${other.last_name}.`);
      if (fileNumbers.has(num)) errors.push(`Employee number ${v("employee_number")} is also on line ${fileNumbers.get(num)}.`);
      fileNumbers.set(num, line);
    }
    if (existing?.status === "offboarded") errors.push("This person has left. Former employees aren't changed by an import.");
    const creating = !existing;
    if (creating) for (const k of ["first_name", "last_name", "job_title", "department", "branch", "start_date"] as const) if (!has(k)) errors.push(`${k} is required for someone new.`);

    // Each field: parse, check, and note the change.
    const field = (k: ImportColumn, label: string, oldVal: unknown, newVal: unknown) => {
      if (!has(k)) return;
      if (!creating && String(oldVal ?? "") !== String(newVal ?? "")) changes.push(`${label} from ${oldVal ?? "none"} to ${newVal}`);
    };
    for (const k of ["first_name", "last_name", "preferred_name", "phone", "job_title"] as const) field(k, k.replace("_", " "), existing?.[k], v(k));
    for (const k of ["birth_date", "start_date", "regularized_on", "contract_end_date"] as const) {
      if (!has(k)) continue;
      const d = parseDate(v(k));
      if (!d) errors.push(`${k} "${v(k)}" isn't a date. Use YYYY-MM-DD or MM/DD/YYYY.`);
      else if (k === "start_date" && existing && d !== existing.start_date) warnings.push("start_date differs from the record and isn't changed by an import. Edit it on their profile if it's wrong.");
      else if (k !== "start_date") field(k, k.replace(/_/g, " "), existing?.[k], d);
    }
    if (has("department")) {
      const dept = db.departments.find((d) => norm(d.name) === norm(v("department")));
      if (!dept) { newDepts.set(norm(v("department")), v("department")); warnings.push(`New department: ${v("department")}.`); }
      if (existing && dept?.id !== existing.department_id) changes.push(`department to ${v("department")}`);
    }
    if (has("branch")) {
      const loc = db.locations.find((l) => norm(l.name) === norm(v("branch")));
      if (!loc) errors.push(`No branch called ${v("branch")}. Add it on Organization first.`);
      else if (existing && loc.id !== existing.location_id) changes.push(`branch to ${loc.name}`);
    }
    if (has("client")) {
      const cl = db.clients.find((c) => !c.archived_at && (norm(c.code) === norm(v("client")) || norm(c.name) === norm(v("client"))));
      if (!cl) errors.push(`No client ${v("client")}.`);
      else if (existing && existing.client_id !== cl.id) changes.push(`client to ${cl.name}`);
    }
    if (has("employment_type")) {
      if (!EMP_TYPES.includes(v("employment_type") as EmploymentType)) errors.push(`employment_type must be ${EMP_TYPES.join(", ")}.`);
      else field("employment_type", "employment type", existing?.employment_type, v("employment_type"));
    }
    if (has("employment_status")) {
      if (!EMP_STATUS.includes(v("employment_status") as EmploymentStatusPH)) errors.push(`employment_status must be ${EMP_STATUS.join(", ")}.`);
      else {
        field("employment_status", "employment status", existing?.employment_status_ph, v("employment_status"));
        if (["project", "seasonal", "fixed_term"].includes(v("employment_status")) && !has("contract_end_date") && !existing?.contract_end_date) errors.push("Project, seasonal and fixed-term employment needs a contract_end_date.");
      }
    }
    if (has("shift_code")) {
      const sc = db.shift_codes.find((s) => !s.archived_at && norm(s.code) === norm(v("shift_code")));
      if (!sc) errors.push(`No active shift code ${v("shift_code")}.`);
      else if (existing && existing.shift_code_id !== sc.id) changes.push(`shift to ${sc.code}`);
    }
    if (has("rest_days")) {
      const days = parseRestDays(v("rest_days"));
      const why = days === null ? "rest_days lists days like Sat Sun." : validateRestDays(days);
      if (why) errors.push(why);
      else if (JSON.stringify(normalizeRestDays(days)) !== JSON.stringify(existing?.rest_days ?? null)) { if (!creating) changes.push(`rest days to ${v("rest_days")}`); };
    }
    if (has("sex") && !/^[MF]$/i.test(v("sex"))) errors.push("sex is M or F.");
    if (has("bank") && !BANKS.some((b) => b.code === v("bank").toUpperCase())) errors.push(`Unknown bank ${v("bank")}. Use a code like ${BANKS.slice(0, 3).map((b) => b.code).join(", ")}.`);

    // Government numbers and bank: the same checks as the profile.
    const stat = statutoryInput(values);
    if (Object.keys(stat).length) {
      const { errors: se } = cleanStatutory(stat);
      errors.push(...Object.values(se));
      if (!Object.keys(se).length && !creating) changes.push("government numbers and bank");
    }

    // Pay.
    const comp = existing ? db.compensation.find((c) => c.employee_id === existing!.id) : undefined;
    if (has("rate") || has("pay_basis")) {
      const basis = (v("pay_basis") || comp?.pay_basis || "") as PayBasis;
      const rate = has("rate") ? parseMoney(v("rate")) : comp?.rate ?? null;
      if (basis !== "monthly" && basis !== "hourly") errors.push("pay_basis is monthly or hourly.");
      if (rate === null || rate <= 0) errors.push("rate is a positive amount.");
      else if (basis === "hourly" && rate > 10_000) errors.push("An hourly rate over ₱10,000 looks like a monthly rate. Check pay_basis.");
      else if (basis === "monthly" && rate < 1000) errors.push("A monthly rate under ₱1,000 looks like a daily or hourly rate. Check pay_basis.");
      if (!errors.length && rate) {
        if (!comp || comp.rate !== rate || comp.pay_basis !== basis) changes.push(`pay to ₱${rate.toLocaleString("en-PH")} ${basis === "monthly" ? "a month" : "an hour"}`);
        const shift = db.shift_codes.find((s) => s.id === (db.shift_codes.find((x) => norm(x.code) === norm(v("shift_code")))?.id ?? existing?.shift_code_id));
        const probe: Compensation = { id: "", employee_id: "", pay_basis: basis, rate, is_managerial: false, on_ph_payroll: true, effective_from: today };
        if (belowMinimumWage(probe, shift, { ...DEFAULT_SETTINGS, ...db.payroll_settings })) warnings.push("This rate is below the minimum wage setting. Payroll will flag it and won't finalize until it's fixed.");
      }
    } else if (creating && (has("managerial") || has("on_ph_payroll"))) errors.push("Give pay_basis and rate too.");
    for (const k of ["managerial", "on_ph_payroll"] as const) {
      if (!has(k)) continue;
      const b = parseBool(v(k));
      if (b === null) errors.push(`${k} is yes or no.`);
      else if (comp && b !== (k === "managerial" ? comp.is_managerial : comp.on_ph_payroll)) changes.push(`${k.replace(/_/g, " ")} to ${b ? "yes" : "no"}`);
    }
    if (has("pay_effective_from") && !parseDate(v("pay_effective_from"))) errors.push("pay_effective_from isn't a date.");
    if (creating && !has("rate")) warnings.push("No pay given: they won't be on payroll until pay is set.");

    const name = `${v("first_name") || existing?.first_name || ""} ${v("last_name") || existing?.last_name || ""}`.trim() || email;
    plan.rows.push({ line, email, name, action: creating ? "create" : changes.length ? "update" : "unchanged", employeeId: existing?.id ?? null, errors, warnings, changes, values });
  }

  // Managers: someone already here, or someone in the file. Never themselves, and no loops.
  const fileRow = new Map(plan.rows.map((x) => [x.email, x]));
  for (const row of plan.rows) {
    const m = norm(row.values.manager_email ?? "");
    if (!m) continue;
    if (m === row.email) { row.errors.push("Someone can't be their own manager."); continue; }
    const here = byEmail.get(m);
    if (!here && !fileRow.has(m)) row.errors.push(`Manager ${m} isn't here or in the file.`);
    else if (here?.status === "offboarded") row.errors.push(`Manager ${m} has left.`);
    else {
      const current = row.employeeId ? db.employees.find((e) => e.id === row.employeeId)?.manager_id : null;
      if (!here || here.id !== current) {
        row.changes.push(`manager to ${m}`);
        if (row.action === "unchanged") row.action = "update";
      }
    }
  }
  // A manager loop (A reports to B reports to A) across the file and the records already here.
  const managerOf = (email: string): string | null => {
    const fr = fileRow.get(email);
    if (fr?.values.manager_email) return norm(fr.values.manager_email);
    const e = byEmail.get(email);
    const mgr = e?.manager_id ? db.employees.find((x) => x.id === e.manager_id) : undefined;
    return mgr ? norm(mgr.work_email) : null;
  };
  for (const row of plan.rows) {
    const seen = new Set([row.email]);
    for (let m = managerOf(row.email), i = 0; m && i < 200; m = managerOf(m), i++) {
      if (seen.has(m)) { row.errors.push("This manager chain loops back to the same person."); break; }
      seen.add(m);
    }
  }
  // A row that depends on a manager row with errors can't go in either.
  for (let changed = true; changed;) {
    changed = false;
    for (const row of plan.rows) {
      const mr = fileRow.get(norm(row.values.manager_email ?? ""));
      if (!row.errors.length && mr && mr !== row && mr.errors.length && !byEmail.has(mr.email)) {
        row.errors.push(`Their manager on line ${mr.line} has problems, so this row waits for that one.`);
        changed = true;
      }
    }
  }
  for (const row of plan.rows) if (row.errors.length) row.changes = [];
  const used = new Set(plan.rows.filter((x) => !x.errors.length && x.values.department).map((x) => norm(x.values.department!)));
  plan.newDepartments = [...newDepts.entries()].filter(([k]) => used.has(k)).map(([, name]) => name);
  return plan;
}

function statutoryInput(values: Partial<Record<ImportColumn, string>>) {
  const out: Record<string, string | null> = {};
  const map: [ImportColumn, keyof EmployeeStatutory][] = [["tin", "tin"], ["sss_no", "sss_no"], ["philhealth_no", "philhealth_no"], ["pagibig_mid", "pagibig_mid"], ["bank_account_no", "bank_account_no"], ["bank_account_name", "bank_account_name"], ["middle_name", "middle_name"]];
  for (const [col, key] of map) if (values[col]) out[key] = values[col]!;
  if (values.bank) out.bank_code = values.bank.toUpperCase();
  if (values.sex) out.sex = values.sex.toUpperCase();
  return out as Partial<Omit<EmployeeStatutory, "employee_id">>;
}

export const importSummary = (p: ImportPlan) => ({
  create: p.rows.filter((r) => !r.errors.length && r.action === "create").length,
  update: p.rows.filter((r) => !r.errors.length && r.action === "update").length,
  unchanged: p.rows.filter((r) => !r.errors.length && r.action === "unchanged").length,
  skipped: p.rows.filter((r) => r.errors.length).length,
});

// ---- Saving --------------------------------------------------------------------------------------

export interface Changeset {
  departments: Department[];
  employeesNew: Employee[];
  employeesUpdate: { id: string; patch: Partial<Employee> }[];
  events: EmploymentEvent[];
  compNew: Compensation[];
  compUpdate: { id: string; patch: Partial<Compensation> }[];
  statutoryNew: EmployeeStatutory[];
  statutoryUpdate: { employee_id: string; patch: Partial<EmployeeStatutory> }[];
}

/**
 * The rows to save for the plan's good rows. People who are already here are not put through onboarding: an
 * import records an existing workforce. A start date in the future marks them as onboarding.
 */
export function changesetFor(db: Database, plan: ImportPlan, x: { orgId: string; newId: (p: string) => string; today: string; numberPrefix?: string }): Changeset {
  const cs: Changeset = { departments: [], employeesNew: [], employeesUpdate: [], events: [], compNew: [], compUpdate: [], statutoryNew: [], statutoryUpdate: [] };
  const good = plan.rows.filter((r) => !r.errors.length && r.action !== "unchanged");
  const deptId = new Map(db.departments.map((d) => [norm(d.name), d.id]));
  for (const name of plan.newDepartments) {
    const d: Department = { id: x.newId("dep"), organization_id: x.orgId, name: name.trim(), head_id: null };
    cs.departments.push(d);
    deptId.set(norm(name), d.id);
  }
  // Ids first, so managers in the same file can be linked.
  const idOf = new Map(db.employees.map((e) => [norm(e.work_email), e.id]));
  for (const r of good) if (r.action === "create") idOf.set(r.email, x.newId("e"));
  let n = db.employees.length;
  const prefix = x.numberPrefix ?? (db.employees[0]?.employee_number.match(/^[A-Z]+-/)?.[0] ?? "EMP-");

  for (const r of good) {
    const v = (k: ImportColumn) => r.values[k] ?? "";
    const has = (k: ImportColumn) => v(k) !== "";
    const id = idOf.get(r.email)!;
    const existing = db.employees.find((e) => e.id === r.employeeId);
    const loc = has("branch") ? db.locations.find((l) => norm(l.name) === norm(v("branch"))) : undefined;
    const patch: Partial<Employee> = {};
    for (const k of ["first_name", "last_name", "preferred_name", "phone", "job_title"] as const) if (has(k)) patch[k] = v(k);
    for (const k of ["birth_date", "regularized_on", "contract_end_date"] as const) if (has(k)) patch[k] = parseDate(v(k));
    if (has("department")) patch.department_id = deptId.get(norm(v("department")))!;
    if (loc) patch.location_id = loc.id;
    if (has("client")) patch.client_id = db.clients.find((c) => norm(c.code) === norm(v("client")) || norm(c.name) === norm(v("client")))!.id;
    if (has("manager_email")) patch.manager_id = idOf.get(norm(v("manager_email")))!;
    if (has("employment_type")) patch.employment_type = v("employment_type") as EmploymentType;
    if (has("employment_status")) patch.employment_status_ph = v("employment_status") as EmploymentStatusPH;
    if (has("shift_code")) patch.shift_code_id = db.shift_codes.find((s) => !s.archived_at && norm(s.code) === norm(v("shift_code")))!.id;
    if (has("rest_days")) patch.rest_days = normalizeRestDays(parseRestDays(v("rest_days")));
    if (has("employee_number")) patch.employee_number = v("employee_number");

    if (!existing) {
      const start = parseDate(v("start_date"))!;
      const ph = !!loc?.ph_region;
      const status = (patch.employment_status_ph ?? (ph ? "regular" : null)) as EmploymentStatusPH | null;
      n++;
      const e: Employee = {
        id, organization_id: x.orgId, employee_number: patch.employee_number ?? `${prefix}${String(n).padStart(4, "0")}`,
        first_name: v("first_name"), last_name: v("last_name"), preferred_name: patch.preferred_name ?? null, pronouns: null,
        work_email: r.email, phone: patch.phone ?? null, job_title: v("job_title"), department_id: patch.department_id!, location_id: loc!.id,
        client_id: patch.client_id ?? null, manager_id: patch.manager_id ?? null, employment_type: patch.employment_type ?? "full_time",
        status: start > x.today ? "onboarding" : "active", start_date: start, end_date: null, avatar_url: null, role: "employee",
        shift_code_id: patch.shift_code_id ?? db.shift_codes.find((s) => s.is_default)?.id ?? null, rest_days: patch.rest_days ?? null,
        employment_status_ph: status, probation_end_date: status === "probationary" ? probationEndFor(start) : null,
        standards_given_on: null, contract_end_date: patch.contract_end_date ?? null,
        regularized_on: status === "regular" ? patch.regularized_on ?? null : null, birth_date: patch.birth_date ?? null,
        separation_reason: null, separation_notice_date: null,
      };
      cs.employeesNew.push(e);
      cs.events.push({ id: x.newId("ev"), employee_id: id, effective_date: start, kind: "hired", job_title: e.job_title, department_id: e.department_id, note: "Imported" });
    } else if (Object.keys(patch).length) {
      cs.employeesUpdate.push({ id, patch });
      if ((patch.job_title && patch.job_title !== existing.job_title) || (patch.department_id && patch.department_id !== existing.department_id)) {
        cs.events.push({ id: x.newId("ev"), employee_id: id, effective_date: x.today, kind: patch.department_id && patch.department_id !== existing.department_id ? "transfer" : "title_change", job_title: patch.job_title ?? existing.job_title, department_id: patch.department_id ?? existing.department_id, note: "Imported" });
      }
    }

    if (has("rate") || has("pay_basis") || has("managerial") || has("on_ph_payroll")) {
      const comp = db.compensation.find((c) => c.employee_id === id);
      const cp: Partial<Compensation> = {};
      if (has("pay_basis")) cp.pay_basis = v("pay_basis") as PayBasis;
      if (has("rate")) cp.rate = parseMoney(v("rate"))!;
      if (has("managerial")) cp.is_managerial = parseBool(v("managerial"))!;
      if (has("on_ph_payroll")) cp.on_ph_payroll = parseBool(v("on_ph_payroll"))!;
      if (has("pay_effective_from")) cp.effective_from = parseDate(v("pay_effective_from"))!;
      if (comp) cs.compUpdate.push({ id: comp.id, patch: cp });
      else if (cp.rate) {
        cs.compNew.push({
          id: x.newId("comp"), employee_id: id, pay_basis: cp.pay_basis ?? "monthly", rate: cp.rate, is_managerial: cp.is_managerial ?? false,
          on_ph_payroll: cp.on_ph_payroll ?? true, effective_from: cp.effective_from ?? parseDate(v("start_date")) ?? existing?.start_date ?? x.today,
        });
      }
    }

    const stat = statutoryInput(r.values);
    if (Object.keys(stat).length) {
      const { value } = cleanStatutory(stat);
      if (db.employee_statutory.some((s) => s.employee_id === id)) cs.statutoryUpdate.push({ employee_id: id, patch: value });
      else cs.statutoryNew.push({ ...EMPTY_STATUTORY(id), ...value });
    }
  }
  return cs;
}

/** The changeset applied to a snapshot: what the browser shows right after an import. */
export function applyChangeset(db: Database, cs: Changeset): Database {
  const upd = new Map(cs.employeesUpdate.map((u) => [u.id, u.patch]));
  const cupd = new Map(cs.compUpdate.map((u) => [u.id, u.patch]));
  const supd = new Map(cs.statutoryUpdate.map((u) => [u.employee_id, u.patch]));
  return {
    ...db,
    departments: [...db.departments, ...cs.departments],
    employees: [...db.employees.map((e) => (upd.has(e.id) ? { ...e, ...upd.get(e.id) } : e)), ...cs.employeesNew],
    employment_events: [...db.employment_events, ...cs.events],
    compensation: [...db.compensation.map((c) => (cupd.has(c.id) ? { ...c, ...cupd.get(c.id) } : c)), ...cs.compNew],
    employee_statutory: [...db.employee_statutory.map((s) => (supd.has(s.employee_id) ? { ...s, ...supd.get(s.employee_id) } : s)), ...cs.statutoryNew],
  };
}
