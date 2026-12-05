// The demo company plan (docs/demo-company.md). Loading it into Postgres is checked by hand against the migrations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { seed } from "@/lib/mock-data";
import { buildDemoPlan, DEMO_NAME } from "@/lib/demo";
import { DEMO_PEOPLE } from "@/lib/demo-people";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const plan = buildDemoPlan(seed, { domain: "demo.example.com", newId: randomUUID });
const rows = (table: string) => plan.steps.filter((s) => s.table === table && s.op === "insert").flatMap((s) => s.rows);

test("the demo company is a password company with a new id", () => {
  assert.match(String(plan.organization.id), uuid);
  assert.equal(plan.organization.name, DEMO_NAME);
  assert.equal(plan.organization.sso_provider, "password");
  assert.equal(plan.organization.sso_required, false);
  assert.equal(rows("sso_domains").length, 0);
});

test("every row belongs to the demo company and has a new id", () => {
  for (const step of plan.steps) {
    for (const r of step.rows) {
      assert.equal(r.organization_id, plan.organization.id, step.table);
      if (step.table === "payslips" || step.table === "shift_assignments") assert.match(String(r.id), /^[0-9a-f-]{36}:/, step.table);
      else if (r.id !== undefined) assert.match(String(r.id), uuid, step.table);
    }
  }
});

test("nothing still points at the sample company's ids or emails", () => {
  const json = JSON.stringify(plan);
  assert.doesNotMatch(json, /"e\d\d"|org-halden|"dep-[a-z]+"|"lv-\d+"|"cp-[a-z]+"|@halden\.co/);
});

test("every row of the sample company is loaded", () => {
  assert.equal(rows("employees").length, seed.employees.length);
  assert.equal(rows("time_records").length, seed.time_records.length);
  assert.equal(rows("time_correction_requests").length, seed.correction_requests.length);
  assert.equal(rows("payslips").length, seed.payslips.length);
});

test("references that point forward are filled in after every insert", () => {
  const firstUpdate = plan.steps.findIndex((s) => s.op === "update");
  assert.ok(plan.steps.slice(firstUpdate).every((s) => s.op === "update"));
  const managers = plan.steps.find((s) => s.op === "update" && s.column === "manager_id")!;
  assert.equal(managers.rows.length, seed.employees.filter((e) => e.manager_id).length);
  assert.ok(rows("employees").every((e) => e.manager_id === null && e.user_id === null));
});

test("corrected time records come after the corrections they point at", () => {
  const order = plan.steps.map((s) => s.table);
  const correction = order.indexOf("time_correction_requests");
  const recordSteps = plan.steps.flatMap((s, i) => (s.table === "time_records" ? [i] : []));
  assert.ok(recordSteps[0] < correction && correction < recordSteps[1]);
  assert.ok(plan.steps[recordSteps[0]].rows.every((r) => r.correction_request_id == null));
  assert.ok(plan.steps[recordSteps[1]].rows.every((r) => r.correction_request_id != null));
});

test("each demo person can sign in with an email on the demo domain", () => {
  assert.equal(plan.people.length, DEMO_PEOPLE.length);
  const employees = rows("employees");
  for (const p of plan.people) {
    assert.match(p.email, /@demo\.example\.com$/);
    assert.equal(employees.find((e) => e.id === p.employeeId)?.work_email, p.email);
  }
});

test("a bad domain is refused", () => {
  assert.throws(() => buildDemoPlan(seed, { domain: "not a domain", newId: randomUUID }));
});
