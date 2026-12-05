// A demo company built from the sample company (docs/demo-company.md): the same people, time, pay, leave and
// cases as the prototype, with new ids, work emails on the demo domain, and email sign-in instead of Google.
// scripts/demo-company.ts sends the plan to load_demo_company (migration 0032) in one call.

import type { Database } from "./types";
import { DEMO_PEOPLE, demoEmail } from "./demo-people";
import { ORG_ID, TEMPLATE_ID } from "./mock-data";

type Row = Record<string, unknown>;
export type DemoStep =
  | { table: string; op: "insert"; rows: Row[] }
  | { table: string; op: "update"; column: string; rows: Row[] };

export interface DemoPlan {
  organization: Row;
  steps: DemoStep[];
  /** The people who can sign in: their new employee id and work email. */
  people: { employeeId: string; email: string; label: string; sub: string }[];
}

export interface DemoOptions {
  domain: string;
  name?: string;
  newId: () => string;
}

export const DEMO_NAME = "Halden (demo)";

/** Insert order, so every reference points at a row that's already there. App name, then SQL name when it differs. */
const ORDER: [keyof Database, string?][] = [
  ["locations"], ["clients"], ["shift_codes"], ["shift_patterns"], ["departments"], ["employees"],
  ["employment_events"], ["document_types"], ["employee_documents"],
  ["onboarding_template_tasks"], ["onboarding_cases"], ["onboarding_tasks"],
  ["holidays"], ["leave_types"], ["pay_item_types"], ["offense_types"], ["competencies"], ["review_cycles"], ["claim_types"], ["hmo_plans"],
  ["compensation"], ["employee_payroll_settings"], ["employee_statutory"], ["payroll_openings"], ["pay_items"], ["payroll_periods"], ["payslips"],
  ["time_records"], ["correction_requests", "time_correction_requests"], ["time_records"], ["overtime_requests"], ["extra_time_reviews"],
  // Shifts before leave: approving leave over a shift is allowed, but the database refuses a new shift on a leave day.
  ["shift_assignments"], ["leave_requests"], ["leave_adjustments"], ["maternity_claims"], ["loans"], ["loan_payments"],
  ["disciplinary_cases"], ["goals"], ["performance_reviews"],
  ["job_openings"], ["candidates"], ["applications"], ["interviews"],
  ["hmo_enrollments"], ["dependents"], ["claims"],
  ["resignations"], ["offboarding_cases"], ["assets"], ["clearance_items"], ["coe_requests"],
  ["announcements"], ["announcement_receipts"], ["notifications"], ["invoices"], ["audit_log"],
];

/** References that point forward or at their own table: loaded empty, then filled in once every row is there. */
const LATER: { table: keyof Database; sql?: string; column: string }[] = [
  { table: "employees", column: "manager_id" },
  { table: "departments", column: "head_id" },
];

/** One row per company. */
const SETTINGS: (keyof Database)[] = ["payroll_settings", "schedule_settings", "approval_settings", "loan_settings", "employer_registration", "timekeeping_settings"];

/**
 * The prototype shows a few states the database refuses, to show how the app flags them, and takes a few
 * shortcuts the database doesn't. The demo company changes them to the nearest state the database takes.
 */
function fitDatabase(table: keyof Database, row: Row): Row {
  const r = { ...row };
  // A project employee with no end date: the database requires one (contract_needs_end, migration 0004).
  if (table === "employees" && r.id === "e32") r.contract_end_date = "2027-06-30";
  if (table === "employee_documents") {
    // Nobody verifies their own 201 file document (employee_documents_not_own_review): the admin does it for HR.
    if (r.reviewed_by && r.reviewed_by === r.employee_id) r.reviewed_by = r.employee_id === "e04" ? "e10" : "e04";
    // Document files sit at <company>/<employee>/<document id> (employee_documents_storage_path_shape).
    if (r.storage_path) r.storage_path = `${ORG_ID}/${r.employee_id}/${r.id}`;
  }
  // The prototype's time photos are placeholders, not files: the demo shows them as already removed.
  if (table === "time_records" && typeof r.photo_path === "string" && r.photo_path.startsWith("mock:")) {
    r.photo_path = null;
    r.photo_purged_at = r.recorded_at;
  }
  return r;
}

/** The sample company's email domain, replaced everywhere by the demo domain. */
const SAMPLE_DOMAIN = /@halden\.co\b/g;

export function buildDemoPlan(sample: Database, opts: DemoOptions): DemoPlan {
  const domain = opts.domain.trim().toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw new Error(`"${opts.domain}" isn't an email domain.`);

  // Every id in the sample gets a new one. Payslips and shift assignments have ids made of other ids.
  const ids = new Map<string, string>();
  const give = (old: unknown) => { if (typeof old === "string" && old && !ids.has(old)) ids.set(old, opts.newId()); };
  give(sample.organization.id);
  give(TEMPLATE_ID);
  for (const [table] of ORDER) {
    if (table === "payslips" || table === "shift_assignments") continue;
    for (const r of sample[table] as unknown as Row[]) give(r.id);
  }

  const swapText = (s: string) => s.replace(SAMPLE_DOMAIN, `@${domain}`);
  // Links like /my-documents?doc=doc-e19-12 and storage paths like org/e01/doc-e01-1 carry ids inside them.
  const swapLink = (s: string) => s.replace(/[\w-]+/g, (tok) => ids.get(tok) ?? tok);
  const swap = (v: unknown, key = ""): unknown => {
    if (typeof v === "string") return ids.get(v) ?? (key === "link" || key.endsWith("_path") ? swapLink(v) : swapText(v));
    if (Array.isArray(v)) return v.map((x) => swap(x));
    // Ratings are keyed by competency and goal id.
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [ids.get(k) ?? k, swap(x, k)]));
    return v;
  };

  const orgId = ids.get(sample.organization.id)!;
  const own = (r: Row): Row => ({ ...(swap(r) as Row), organization_id: orgId });

  const organization: Row = {
    ...own(sample.organization as unknown as Row),
    id: orgId,
    name: opts.name ?? DEMO_NAME,
    status: "active",
    // Demo people sign in with a password: no single sign-on, and no domain that sends them to Google.
    sso_provider: "password", sso_required: false, saml_metadata_url: null, sso_idp_id: null,
  };
  delete organization.organization_id;

  const steps: DemoStep[] = [];
  for (const key of SETTINGS) steps.push({ table: key, op: "insert", rows: [own(sample[key] as unknown as Row)] });
  steps.push({ table: "onboarding_templates", op: "insert", rows: [{ id: ids.get(TEMPLATE_ID), organization_id: orgId, name: "Standard onboarding" }] });

  let timeRecordsDone = false;
  for (const [table, sql] of ORDER) {
    const later = LATER.filter((l) => l.table === table);
    let rows = (sample[table] as unknown as Row[]).map((r) => own(fitDatabase(table, r)));
    // A corrected time record and its correction point at each other: the punches first, then the
    // corrections, then the records the corrections made.
    if (table === "time_records") {
      rows = rows.filter((r) => (r.correction_request_id == null) !== timeRecordsDone);
      timeRecordsDone = true;
    }
    if (table === "payslips") rows = rows.map((r) => ({ ...r, id: `${r.period_id}:${r.employee_id}` }));
    if (table === "shift_assignments") rows = rows.map((r) => ({ ...r, id: `${r.employee_id}:${r.work_date}` }));
    if (table === "employees") rows = rows.map((r) => ({ ...r, user_id: null }));
    // Invoice numbers are unique across every company.
    if (table === "invoices") rows = rows.map((r) => ({ ...r, number: `DEMO-${String(r.number).replace(/^[A-Z]+-/, "")}` }));
    steps.push({ table: sql ?? table, op: "insert", rows: rows.map((r) => ({ ...r, ...Object.fromEntries(later.map((l) => [l.column, null])) })) });
    for (const l of later) {
      const fill = rows.filter((r) => r[l.column] != null).map((r) => ({ id: r.id, organization_id: orgId, [l.column]: r[l.column] }));
      if (fill.length) steps.push({ table: sql ?? table, op: "update", column: l.column, rows: fill });
    }
  }
  // Updates run after every insert, in case a later table is what they point at.
  steps.sort((a, b) => (a.op === b.op ? 0 : a.op === "insert" ? -1 : 1));

  const employees = (steps.find((s) => s.table === "employees")!).rows;
  const people = DEMO_PEOPLE.map((p) => {
    const employeeId = ids.get(p.id);
    const email = demoEmail(p, domain);
    const row = employees.find((e) => e.id === employeeId);
    if (!row || row.work_email !== email) throw new Error(`${p.label} isn't in the sample company as ${email}.`);
    return { employeeId: employeeId!, email, label: p.label, sub: p.sub };
  });

  return { organization, steps, people };
}
