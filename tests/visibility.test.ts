// What a signed-in person's browser receives (lib/visibility.ts, docs/web-sign-in.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { seed, TODAY } from "@/lib/mock-data";
import { visibleTo } from "@/lib/visibility";

const NOW = `${TODAY}T02:00:00.000Z`;
const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const as = (id: string) => visibleTo(seed, emp(id), NOW);
const PAY = ["compensation", "payslips", "pay_items", "employee_payroll_settings", "payroll_openings", "loans", "loan_payments", "hmo_enrollments", "dependents", "coe_requests"] as const;

test("an employee gets their own pay and records, and only directory fields for everyone else", () => {
  const v = as("e16");
  for (const t of PAY) assert.ok((v[t] as { employee_id: string }[]).every((r) => r.employee_id === "e16"), t);
  assert.ok(v.compensation.length > 0, "their own pay is there");
  assert.ok(v.employee_documents.every((d) => d.employee_id === "e16"));
  assert.ok(v.notifications.every((n) => n.recipient_id === "e16"));
  assert.ok(v.time_records.every((r) => r.employee_id === "e16"));
  const other = v.employees.find((e) => e.id === "e10")!;
  assert.equal(other.birth_date, null);
  assert.equal(other.employment_status_ph, null);
  assert.equal(other.first_name, emp("e10").first_name, "the directory still works");
  assert.equal(v.employees.find((e) => e.id === "e16")!.birth_date, emp("e16").birth_date);
  assert.equal(v.audit_log.length, 0);
  assert.equal(v.invoices.length, 0);
  assert.equal(v.organization.tin, null);
  const noel = visibleTo(seed, emp("e48"), NOW).disciplinary_cases.filter((c) => c.employee_id === "e48");
  assert.ok(noel.length > 0 && noel.every((c) => c.reported_by === "" && c.witnesses === null), "the person doesn't see who reported them");
});

test("a manager sees their team's time and requests, never their pay or 201 files", () => {
  const v = as("e06");
  const team = new Set(seed.employees.filter((e) => e.manager_id === "e06").map((e) => e.id));
  assert.ok(team.size > 0);
  assert.ok(v.time_records.some((r) => team.has(r.employee_id)));
  for (const t of PAY) assert.ok((v[t] as { employee_id: string }[]).every((r) => r.employee_id === "e06"), t);
  assert.ok(v.employee_documents.every((d) => d.employee_id === "e06"));
  assert.ok(v.disciplinary_cases.every((c) => (c.employee_id === "e06" ? !!c.nte_issued_at : c.reported_by === "e06")));
  assert.ok(v.disciplinary_cases.filter((c) => c.employee_id !== "e06").every((c) => c.nte_text === null && c.explanation === null && c.decision_reasons === null), "a reporter sees the state, not the case");
});

test("operations sees the whole schedule and approved leave, without the reason", () => {
  const v = as("e40");
  assert.equal(v.shift_assignments.length, seed.shift_assignments.length);
  const others = v.leave_requests.filter((r) => r.employee_id !== "e40" && !seed.employees.some((e) => e.id === r.employee_id && e.manager_id === "e40"));
  assert.ok(others.every((r) => r.status === "approved"));
  for (const t of PAY) assert.ok((v[t] as { employee_id: string }[]).every((r) => r.employee_id === "e40"), t);
});

test("admin and HR get the company; only admin gets billing and the audit log", () => {
  const hr = as("e10");
  assert.equal(hr.compensation.length, seed.compensation.length);
  assert.equal(hr.employee_documents.length, seed.employee_documents.length);
  assert.equal(hr.audit_log.length, 0);
  const admin = as("e04");
  assert.equal(admin.audit_log.length, seed.audit_log.length);
  assert.equal(admin.invoices.length, seed.invoices.length);
});

test("open roles show without pay to people outside hiring", () => {
  const v = as("e16");
  assert.ok(v.job_openings.length > 0);
  assert.ok(v.job_openings.every((o) => o.status === "open" && o.salary_min === null && o.salary_max === null));
  assert.ok(v.applications.every((a) => seed.candidates.find((c) => c.id === a.candidate_id)?.referred_by === "e16"));
});
