// CSV import of employees and pay (docs/imports.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, SEED_NOW, TODAY } from "@/lib/mock-data";
import { applyChangeset, changesetFor, IMPORT_TEMPLATE, importSummary, parseCsv, parseDate, parseRestDays, planImport } from "@/lib/import";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";

const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const H = "work_email,first_name,last_name,job_title,department,branch,start_date,manager_email,pay_basis,rate";
const csv = (...rows: string[]) => [H, ...rows].join("\n");
let n = 0;
const newId = (p: string) => `${p}-t${++n}`;
const NEW = "jun.reyes@halden.co,Jun,Reyes,Customer Service Representative,Operations,Manila,2026-12-07,,monthly,21000";

test("CSV parsing: quotes, commas and line breaks inside cells, CRLF, BOM", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\n"two\nlines",z\n'), [["a", "b"], ["x, y", 'say "hi"'], ["two\nlines", "z"]]);
  assert.equal(parseDate("2026-02-03"), "2026-02-03");
  assert.equal(parseDate("2/3/2026"), "2026-02-03");
  assert.equal(parseDate("2026-02-30"), null);
  assert.deepEqual(parseRestDays("Fri Sat"), [5, 6]);
});

test("the template parses, and its sample row is checked like any other", () => {
  const plan = planImport(seed, IMPORT_TEMPLATE, TODAY);
  assert.deepEqual(plan.fileErrors, []);
  assert.equal(plan.rows.length, 1);
});

test("a new person: created with their pay, a hired event, and a new number", () => {
  const plan = planImport(seed, csv(NEW), TODAY);
  const [r] = plan.rows;
  assert.deepEqual(r.errors, []);
  assert.equal(r.action, "create");
  const cs = changesetFor(seed, plan, { orgId: seed.organization.id, newId, today: TODAY });
  assert.equal(cs.employeesNew.length, 1);
  const e = cs.employeesNew[0];
  assert.equal(e.status, "onboarding", "starts after today");
  assert.equal(e.location_id, "loc-mnl");
  assert.match(e.employee_number, /^HLD-\d{4}$/);
  assert.ok(!seed.employees.some((x) => x.employee_number === e.employee_number));
  assert.equal(cs.compNew[0].rate, 21000);
  assert.equal(cs.events[0].kind, "hired");
  const db = applyChangeset(seed, cs);
  assert.equal(db.employees.length, seed.employees.length + 1);
});

test("required fields for someone new, and bad values, are row errors", () => {
  const plan = planImport(seed, csv(
    "ana@halden.co,Ana,,,Operations,Manila,2026-12-07,,,",
    "not-an-email,Ana,Cruz,CSR,Operations,Manila,2026-12-07,,,",
    "bea@halden.co,Bea,Cruz,CSR,Operations,Atlantis,2026-12-07,,,",
    "cy@halden.co,Cy,Cruz,CSR,Operations,Manila,31/31/2026,,monthly,25",
  ), TODAY);
  assert.ok(plan.rows[0].errors.some((x) => x.includes("last_name")));
  assert.ok(plan.rows[0].errors.some((x) => x.includes("job_title")));
  assert.ok(plan.rows[1].errors.some((x) => x.includes("work_email")));
  assert.ok(plan.rows[2].errors.some((x) => x.includes("Atlantis")));
  assert.ok(plan.rows[3].errors.some((x) => x.includes("isn't a date")));
  assert.ok(plan.rows[3].errors.some((x) => x.includes("monthly rate under")));
  assert.equal(importSummary(plan).skipped, 4);
});

test("existing people are matched by work email; empty cells keep what's on file", () => {
  const p = emp("e43");
  const plan = planImport(seed, ["work_email,job_title,department,rate,pay_basis", `${p.work_email.toUpperCase()},Senior Customer Service Representative,,,`].join("\n"), TODAY);
  const [r] = plan.rows;
  assert.deepEqual(r.errors, []);
  assert.equal(r.action, "update");
  assert.equal(r.employeeId, "e43");
  const cs = changesetFor(seed, plan, { orgId: seed.organization.id, newId, today: TODAY });
  assert.deepEqual(cs.employeesUpdate, [{ id: "e43", patch: { job_title: "Senior Customer Service Representative" } }]);
  assert.equal(cs.events[0].kind, "title_change");
  assert.equal(cs.compUpdate.length, 0);
});

test("the same values again are no change, and nothing is saved", () => {
  const p = emp("e43");
  const plan = planImport(seed, ["work_email,first_name,job_title", `${p.work_email},${p.first_name},${p.job_title}`].join("\n"), TODAY);
  assert.equal(plan.rows[0].action, "unchanged");
  const cs = changesetFor(seed, plan, { orgId: seed.organization.id, newId, today: TODAY });
  assert.equal(cs.employeesUpdate.length + cs.events.length + cs.compUpdate.length, 0);
});

test("a pay change updates the person's compensation", () => {
  const p = emp("e43");
  const plan = planImport(seed, ["work_email,pay_basis,rate", `${p.work_email},monthly,"26,500.00"`].join("\n"), TODAY);
  assert.deepEqual(plan.rows[0].errors, []);
  const cs = changesetFor(seed, plan, { orgId: seed.organization.id, newId, today: TODAY });
  assert.equal(cs.compUpdate[0].patch.rate, 26500);
});

test("duplicates: the same email or employee number twice, or someone else's number", () => {
  const plan = planImport(seed, ["work_email,employee_number,first_name,last_name,job_title,department,branch,start_date",
    "a1@halden.co,,A,One,CSR,Operations,Manila,2026-12-07",
    "a1@halden.co,,A,Two,CSR,Operations,Manila,2026-12-07",
    `a3@halden.co,${emp("e04").employee_number},A,Three,CSR,Operations,Manila,2026-12-07`].join("\n"), TODAY);
  assert.deepEqual(plan.rows[0].errors, []);
  assert.ok(plan.rows[1].errors.some((x) => x.includes("also on line 2")));
  assert.ok(plan.rows[2].errors.some((x) => x.includes("belongs to Marisol")));
});

test("managers: someone here or in the file, never a loop, and a bad manager row holds its reports", () => {
  const plan = planImport(seed, csv(
    "lead@halden.co,Lea,Lim,Team Lead,Operations,Manila,2026-12-07,,monthly,40000",
    "rep@halden.co,Rey,Lim,CSR,Operations,Manila,2026-12-07,lead@halden.co,monthly,21000",
    "x@halden.co,Xia,Lim,CSR,Operations,Manila,2026-12-07,y@halden.co,monthly,21000",
    "y@halden.co,Yul,Lim,CSR,Operations,Manila,2026-12-07,x@halden.co,monthly,21000",
    "bad@halden.co,Bo,Lim,CSR,Operations,Nowhere,2026-12-07,,monthly,21000",
    "kid@halden.co,Kim,Lim,CSR,Operations,Manila,2026-12-07,bad@halden.co,monthly,21000",
    "ghost@halden.co,Gus,Lim,CSR,Operations,Manila,2026-12-07,nobody@halden.co,monthly,21000",
  ), TODAY);
  const by = (e: string) => plan.rows.find((r) => r.email === e)!;
  assert.deepEqual(by("rep@halden.co").errors, []);
  assert.ok(by("x@halden.co").errors.some((x) => x.includes("loops")));
  assert.ok(by("kid@halden.co").errors.some((x) => x.includes("waits for that one")));
  assert.ok(by("ghost@halden.co").errors.some((x) => x.includes("isn't here or in the file")));
  const cs = changesetFor(seed, plan, { orgId: seed.organization.id, newId, today: TODAY });
  const lead = cs.employeesNew.find((e) => e.work_email === "lead@halden.co")!;
  assert.equal(cs.employeesNew.find((e) => e.work_email === "rep@halden.co")!.manager_id, lead.id);
});

test("a new department name is added; branches must exist", () => {
  const plan = planImport(seed, csv("q@halden.co,Quin,Tan,Analyst,Quality Assurance,Manila,2026-12-07,,monthly,30000"), TODAY);
  assert.deepEqual(plan.newDepartments, ["Quality Assurance"]);
  const cs = changesetFor(seed, plan, { orgId: seed.organization.id, newId, today: TODAY });
  assert.equal(cs.departments.length, 1);
  assert.equal(cs.employeesNew[0].department_id, cs.departments[0].id);
});

test("someone who left isn't changed", () => {
  const gone = seed.employees.find((e) => e.status === "offboarded")!;
  const plan = planImport(seed, ["work_email,job_title", `${gone.work_email},Anything`].join("\n"), TODAY);
  assert.ok(plan.rows[0].errors.some((x) => x.includes("has left")));
});

test("file problems: no work_email column, a repeated column, too many rows", () => {
  assert.ok(planImport(seed, "first_name\nAna", TODAY).fileErrors[0].includes("work_email"));
  assert.ok(planImport(seed, "work_email,rate,rate\na@b.co,1,2", TODAY).fileErrors[0].includes("twice"));
  assert.ok(planImport(seed, ["work_email", ...Array.from({ length: 3001 }, (_, i) => `p${i}@x.co`)].join("\n"), TODAY).fileErrors[0].includes("3000"));
  assert.deepEqual(planImport(seed, "work_email,favourite_colour\na@b.co,blue", TODAY).ignoredColumns, ["favourite_colour"]);
});

// ---- API ------------------------------------------------------------------------------------

beforeEach(() => resetMemoryRepo());
async function call(method: string, path: string, as: string, body?: unknown) {
  const headers: Record<string, string> = { authorization: `Bearer dev:${as}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: HR previews by default, then imports; the new person and their pay are saved", async () => {
  const text = csv(NEW, "bad@halden.co,Bo,Lim,CSR,Operations,Nowhere,2026-12-07,,monthly,21000");
  const dry = await call("POST", "/imports/employees", "e10", { csv: text });
  assert.equal(dry.status, 200);
  assert.equal(dry.body.dry_run, true);
  assert.deepEqual(dry.body.summary, { create: 1, update: 0, unchanged: 0, skipped: 1 });
  const before = await call("GET", "/employees?q=jun.reyes", "e10");
  assert.equal(before.body.data.length, 0, "a preview saves nothing");

  const done = await call("POST", "/imports/employees", "e10", { csv: text, dry_run: false });
  assert.equal(done.status, 200);
  const list = await call("GET", "/employees?q=jun.reyes", "e10");
  assert.equal(list.body.data.length, 1);
  const again = await call("POST", "/imports/employees", "e10", { csv: csv(NEW) });
  assert.equal(again.body.summary.unchanged, 1, "importing the same file twice changes nothing");
});

test("API: only admin and HR can import, and a broken file is a 422", async () => {
  const no = await call("POST", "/imports/employees", "e41", { csv: csv(NEW) });
  assert.equal(no.status, 403);
  const bad = await call("POST", "/imports/employees", "e10", { csv: "first_name\nAna" });
  assert.equal(bad.status, 422);
  assert.ok(bad.body.error.details.csv.includes("work_email"));
});

test("a new manager alone is an update", () => {
  const p = emp("e43");
  const plan = planImport(seed, ["work_email,manager_email", `${p.work_email},${emp("e04").work_email}`].join("\n"), TODAY);
  assert.equal(plan.rows[0].action, "update");
  const cs = changesetFor(seed, plan, { orgId: seed.organization.id, newId, today: TODAY });
  assert.deepEqual(cs.employeesUpdate, [{ id: "e43", patch: { manager_id: "e04" } }]);
});
