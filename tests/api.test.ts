// /api/v1 against the in-memory store. Run with `npm test`.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import { generateApiKey } from "@/lib/server/auth";
import type { ApiScope } from "@/lib/server/repo/types";
import { ORG_ID, SEED_NOW } from "@/lib/mock-data";
import { putMemoryObject, TIME_PHOTOS_BUCKET } from "@/lib/server/storage";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
/** Stands in for a phone uploading its time photo: the photo goes where the server said. */
function photo(employeeId: string, id = "tp-1", bytes = JPEG) {
  const path = `${ORG_ID}/${employeeId}/${id}`;
  putMemoryObject(TIME_PHOTOS_BUCKET, path, bytes);
  return path;
}

let repo = resetMemoryRepo();
beforeEach(() => { repo = resetMemoryRepo(); });

async function call(method: string, path: string, opts: { as?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.as) headers.authorization = `Bearer dev:${opts.as}`;
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), () => SEED_NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

function apiKey(scopes: ApiScope[]) {
  const { key, row } = generateApiKey(ORG_ID, "Test device", scopes, SEED_NOW);
  repo.addApiKey(row);
  return key;
}

test("no token: 401 in the error envelope, with a request id", async () => {
  const r = await call("GET", "/me");
  assert.equal(r.status, 401);
  assert.equal(r.body.error.code, "unauthenticated");
  assert.ok(r.headers.get("x-request-id"));
});

test("unknown route is 404; wrong method is 405 with Allow", async () => {
  assert.equal((await call("GET", "/nope", { as: "e04" })).status, 404);
  const r = await call("PATCH", "/me", { as: "e04" });
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "GET");
});

test("/me returns the employee and role", async () => {
  const r = await call("GET", "/me", { as: "e10" });
  assert.equal(r.status, 200);
  assert.equal(r.body.role, "hr");
  assert.equal(r.body.can_manage, true);
});

test("development tokens can be turned off", async () => {
  process.env.PINOYHRIS_DEV_TOKENS = "0";
  try { assert.equal((await call("GET", "/me", { as: "e04" })).status, 401); }
  finally { delete process.env.PINOYHRIS_DEV_TOKENS; }
});

test("the directory hides private fields from other employees", async () => {
  const asEmployee = await call("GET", "/employees/e13", { as: "e16" });
  assert.equal(asEmployee.status, 200);
  assert.equal(asEmployee.body.birth_date, undefined);
  assert.equal(asEmployee.body.employment_status_ph, undefined);
  const asHr = await call("GET", "/employees/e13", { as: "e10" });
  assert.equal(asHr.body.employment_status_ph, "regular");
  assert.ok(Array.isArray(asHr.body.alerts));
});

test("lists paginate with a cursor", async () => {
  const p1 = await call("GET", "/employees?limit=10", { as: "e04" });
  assert.equal(p1.body.data.length, 10);
  const p2 = await call("GET", `/employees?limit=10&cursor=${p1.body.next_cursor}`, { as: "e04" });
  assert.equal(p2.body.data.length, 10);
  assert.ok(p2.body.data[0].id > p1.body.data[9].id);
  assert.equal((await call("GET", "/employees?limit=500", { as: "e04" })).status, 422);
});

test("pay is private: self, admin and HR only; not managers", async () => {
  assert.equal((await call("GET", "/payslips", { as: "e13" })).status, 200);
  assert.equal((await call("GET", "/payslips?employee_id=e19", { as: "e08" })).status, 403, "e08 manages e19 but can't see pay");
  const hr = await call("GET", "/payslips?employee_id=e19", { as: "e10" });
  assert.equal(hr.status, 200);
  assert.ok(hr.body.data[0].net > 0);
  assert.equal((await call("GET", "/payroll-periods", { as: "e13" })).status, 403);
});

test("leave: checks the balance, then the manager decides; nobody decides their own", async () => {
  const bad = await call("POST", "/leave-requests", { as: "e19", body: { leave_type_id: "lt-vl", start_date: "2026-12-03", end_date: "2026-12-01", reason: "Trip" } });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, "validation_failed");
  assert.ok(bad.body.error.details.end);

  const day = "2026-12-03"; // a Thursday, not a holiday
  const filed = await call("POST", "/leave-requests", { as: "e19", body: { leave_type_id: "lt-vl", start_date: day, end_date: day, reason: "Family errand" } });
  assert.equal(filed.status, 201);
  assert.equal(filed.body.status, "pending");
  assert.equal(filed.body.days, 1);

  assert.equal((await call("POST", `/leave-requests/${filed.body.id}/decision`, { as: "e19", body: { approve: true } })).status, 403);
  assert.equal((await call("POST", `/leave-requests/${filed.body.id}/decision`, { as: "e16", body: { approve: true } })).status, 403, "not their manager");
  const reject = await call("POST", `/leave-requests/${filed.body.id}/decision`, { as: "e08", body: { approve: false } });
  assert.equal(reject.status, 422, "rejecting needs a reason");
  const ok = await call("POST", `/leave-requests/${filed.body.id}/decision`, { as: "e08", body: { approve: true } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.decided_by, "e08");
  assert.equal((await call("POST", `/leave-requests/${filed.body.id}/decision`, { as: "e10", body: { approve: false, note: "Changed my mind" } })).status, 409);

  const queue = await call("GET", "/leave-requests?scope=to_decide&status=pending", { as: "e10" });
  assert.ok(queue.body.data.every((r: { employee_id: string }) => r.employee_id !== "e10"));
});

test("leave not yet earned is refused with the reason", async () => {
  const r = await call("POST", "/leave-requests", { as: "e37", body: { leave_type_id: "lt-vl", start_date: "2026-12-02", end_date: "2026-12-02", reason: "Errand" } });
  assert.equal(r.status, 422);
  assert.match(r.body.error.message, /6 months/);
});

test("approving a correction adds a correction record and keeps the original", async () => {
  const before = (await repo.snapshot(ORG_ID)).time_records.length;
  const r = await call("POST", "/correction-requests/cr-2/decision", { as: "e10", body: { approve: true } });
  assert.equal(r.status, 200);
  const db = await repo.snapshot(ORG_ID);
  assert.equal(db.time_records.length, before + 1);
  assert.equal(db.time_records.at(-1)!.source, "correction");
  assert.equal(db.time_records.at(-1)!.correction_request_id, "cr-2");
});

test("only the filer withdraws, and only while pending", async () => {
  assert.equal((await call("POST", "/overtime-requests/ot-3/cancel", { as: "e10" })).status, 403);
  assert.equal((await call("POST", "/overtime-requests/ot-3/cancel", { as: "e16" })).status, 200);
  assert.equal((await call("POST", "/overtime-requests/ot-3/cancel", { as: "e16" })).status, 409);
});

test("overtime from managerial staff is refused (Art. 82)", async () => {
  const r = await call("POST", "/overtime-requests", { as: "e10", body: { work_date: "2026-11-20", start_at: "2026-11-20T18:00:00+08:00", end_at: "2026-11-20T20:00:00+08:00", reason: "Year-end planning session" } });
  assert.equal(r.status, 409);
});

test("time records: people get server time; devices need the scope and can send the punch time", async () => {
  const body = { kind: "clock_in", photo_path: photo("e34"), latitude: 14.55, longitude: 121.02, accuracy_m: 8 };
  const withTime = await call("POST", "/time-records", { as: "e34", body: { ...body, recorded_at: SEED_NOW } });
  assert.equal(withTime.status, 422);
  const noPhoto = await call("POST", "/time-records", { as: "e34", body: { ...body, photo_path: "" } });
  assert.equal(noPhoto.status, 422);

  const readOnly = apiKey(["employees:read"]);
  assert.equal((await call("POST", "/time-records", { token: readOnly, body: { ...body, employee_id: "e34" } })).status, 403);
  const device = apiKey(["time:write"]);
  const at = new Date(Date.parse(SEED_NOW) - 3600000).toISOString();
  const r = await call("POST", "/time-records", { token: device, body: { ...body, employee_id: "e34", recorded_at: at } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.recorded_at, at);
  assert.match(r.body.device, /^api-key:hk_live_/);
});

test("time photos: the server picks the path; a record needs a real photo in the person's own folder", async () => {
  const up = await call("POST", "/time-records/photos", { as: "e34", body: {} });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.ok(up.body.photo_path.startsWith(`${ORG_ID}/e34/`));
  assert.ok(up.body.upload_url);
  assert.equal((await call("POST", "/time-records/photos", { as: "e34", body: { employee_id: "e16" } })).status, 403, "only your own folder");
  assert.equal((await call("POST", "/time-records/photos", { token: apiKey(["time:write"]), body: {} })).status, 422, "devices name the person");

  const base = { kind: "clock_in", latitude: 14.55, longitude: 121.02, accuracy_m: 8 };
  const send = (photo_path: string) => call("POST", "/time-records", { as: "e34", body: { ...base, photo_path } });
  assert.equal((await send(up.body.photo_path)).status, 422, "nothing uploaded yet");
  assert.equal((await send("https://evil.example/pixel.gif")).status, 422, "an outside URL");
  assert.equal((await send(photo("e16"))).status, 422, "someone else's photo");
  assert.equal((await send(`${ORG_ID}/e34/../e16/tp-1`)).status, 422);
  assert.equal((await send(photo("e34", "tp-html", new TextEncoder().encode("<html><script>")))).status, 422, "not an image");
  putMemoryObject(TIME_PHOTOS_BUCKET, up.body.photo_path, JPEG);
  const ok = await send(up.body.photo_path);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.photo_path, up.body.photo_path);
  assert.equal((await call("GET", `/time-records/${ok.body.id}/photo`, { as: "e34" })).status, 200);
  assert.equal((await call("GET", `/time-records/${ok.body.id}/photo`, { as: "e16" })).status, 404, "a coworker can't see it");
});

test("Idempotency-Key: a retry returns the first response and does the work once", async () => {
  const device = apiKey(["time:write"]);
  const body = { kind: "clock_in", photo_path: photo("e34"), latitude: 14.55, longitude: 121.02, accuracy_m: 8, employee_id: "e34", recorded_at: new Date(Date.parse(SEED_NOW) - 600000).toISOString() };
  const headers = { "idempotency-key": "punch-123" };
  const a = await call("POST", "/time-records", { token: device, body, headers });
  const b = await call("POST", "/time-records", { token: device, body, headers });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(b.body.id, a.body.id);
  assert.equal(b.headers.get("idempotent-replayed"), "true");
  const c = await call("POST", "/time-records", { token: device, body });
  assert.equal(c.status, 200, "without the key, the same punch is recognized and not saved twice");
  assert.equal(c.body.id, a.body.id);
  assert.equal(c.body.duplicate, true);
});

test("API keys: revoked keys fail; keys can't decide requests or finalize payroll", async () => {
  const key = apiKey(["requests:write", "payroll:write", "payroll:read"]);
  assert.equal((await call("POST", "/overtime-requests/ot-3/decision", { token: key, body: { approve: true } })).status, 403);
  const periods = await call("GET", "/payroll-periods", { token: key });
  assert.equal(periods.status, 200);
  assert.equal((await call("POST", `/payroll-periods/${periods.body.data[0].id}/finalize`, { token: key })).status, 403);
  assert.equal((await call("GET", "/me", { token: "hk_live_not-a-real-key" })).status, 401);
});

test("finalizing the open period before its cutoff is a conflict", async () => {
  const periods = await call("GET", "/payroll-periods", { as: "e04" });
  const open = periods.body.data.find((p: { status: string }) => p.status === "open");
  const r = await call("POST", `/payroll-periods/${open.id}/finalize`, { as: "e04" });
  assert.equal(r.status, 409);
});

test("hiring in Manila starts probation; duplicate emails are refused", async () => {
  const body = { first_name: "Lia", last_name: "Torres", work_email: "lia.torres@halden.co", job_title: "Analyst", department_id: "dep-finance", location_id: "loc-mnl", manager_id: "e24", start_date: "2026-12-07" };
  const r = await call("POST", "/employees", { as: "e10", body });
  assert.equal(r.status, 201);
  assert.equal(r.body.employment_status_ph, "probationary");
  assert.equal(r.body.probation_end_date, "2027-06-04");
  assert.equal((await call("POST", "/employees", { as: "e10", body })).status, 422);
  assert.equal((await call("POST", "/employees", { as: "e13", body: { ...body, work_email: "x@halden.co" } })).status, 403);
  const tooLong = await call("PATCH", `/employees/${r.body.id}`, { as: "e10", body: { probation_end_date: "2027-07-01" } });
  assert.equal(tooLong.status, 422);
  assert.match(tooLong.body.error.message, /Art\. 296/);
});

test("final pay preview and separation", async () => {
  const preview = await call("GET", "/employees/e16/final-pay?last_day=2026-12-15&reason=redundancy&notice_date=2026-11-10", { as: "e10" });
  assert.equal(preview.status, 200);
  assert.ok(preview.body.lines.some((l: { key: string }) => l.key === "separation"));
  assert.equal(preview.body.dueBy, "2027-01-14");
  assert.equal((await call("GET", "/employees/e16/final-pay?last_day=2026-12-15&reason=redundancy", { as: "e08" })).status, 403);
  const sep = await call("POST", "/employees/e16/separation", { as: "e10", body: { last_day: "2026-12-15", reason: "redundancy", notice_date: "2026-11-10" } });
  assert.equal(sep.status, 200);
  assert.equal(sep.body.final_pay_due_by, "2027-01-14");
  assert.equal((await call("POST", "/employees/e16/separation", { as: "e10", body: { last_day: "2026-12-20", reason: "redundancy" } })).status, 409);
});

test("leave balances: self and manager yes, a colleague no", async () => {
  const self = await call("GET", "/employees/e19/leave-balances", { as: "e19" });
  assert.equal(self.status, 200);
  assert.ok(self.body.data.some((b: { leave_type_id: string }) => b.leave_type_id === "lt-vl"));
  assert.equal((await call("GET", "/employees/e19/leave-balances", { as: "e08" })).status, 200);
  assert.equal((await call("GET", "/employees/e19/leave-balances", { as: "e16" })).status, 403);
});

test("year-end figures for admin and HR", async () => {
  const r = await call("GET", "/year-end/2026", { as: "e04" });
  assert.equal(r.status, 200);
  assert.ok(r.body.data.length > 5);
  assert.ok(r.body.deadlines.some((d: { form: string }) => d.form === "BIR Form 2316"));
});

test("the OpenAPI spec is public and covers every route", async () => {
  const r = await call("GET", "/openapi.json");
  assert.equal(r.status, 200);
  assert.equal(r.body.openapi, "3.1.0");
  assert.ok(r.body.paths["/leave-requests/{id}/decision"].post.requestBody);
  assert.ok(r.body.paths["/employees"].get.parameters.some((p: { name: string }) => p.name === "q"));
});

// ---- Organization and schedule ---------------------------------------------------

const SEED_TODAY = (await resetMemoryRepo().snapshot(ORG_ID)).leave_requests.find((r) => r.id === "lv-10")!.start_date;

test("schedule: operations sees everyone and the gap; managers their team; others only themselves", async () => {
  const q = `/schedule?from=${SEED_TODAY}&to=${SEED_TODAY}`;
  const ops = await call("GET", `${q}&department_id=dep-ops`, { as: "e40" });
  assert.equal(ops.status, 200);
  const paul = ops.body.data.find((r: { employee: { id: string } }) => r.employee.id === "e43");
  assert.equal(paul.days[0].coverage_gap, true);
  assert.equal(paul.days[0].leave.status, "approved");
  const lead = await call("GET", q, { as: "e41" });
  assert.deepEqual(new Set(lead.body.data.map((r: { employee: { id: string } }) => r.employee.id)), new Set(["e41", "e42", "e43", "e47", "e53"]));
  const agent = await call("GET", q, { as: "e42" });
  assert.deepEqual(agent.body.data.map((r: { employee: { id: string } }) => r.employee.id), ["e42"]);
  assert.equal((await call("GET", `/schedule?from=${SEED_TODAY}&to=2099-01-01`, { as: "e40" })).status, 422);
});

test("schedule: only operations, admin and HR assign; approved leave is refused, pending leave is a warning", async () => {
  const db = await repo.snapshot(ORG_ID);
  const approved = db.leave_requests.find((r) => r.id === "lv-12")!;
  const pending = db.leave_requests.find((r) => r.id === "lv-11")!;
  const one = (employee_id: string, date: string) => ({ entries: [{ employee_id, date, shift_code_id: "sc-ph-d0700" }] });
  assert.equal((await call("PUT", "/schedule", { as: "e42", body: one("e44", pending.start_date) })).status, 403);
  assert.equal((await call("PUT", "/schedule", { as: "e41", body: one("e42", pending.start_date) })).status, 403, "team leads view, operations schedules");
  const refused = await call("PUT", "/schedule", { as: "e40", body: one("e46", approved.start_date) });
  assert.equal(refused.status, 422);
  assert.match(refused.body.error.details[`e46:${approved.start_date}`], /approved vacation leave/);
  const warned = await call("PUT", "/schedule", { as: "e40", body: one("e44", pending.start_date) });
  assert.equal(warned.status, 200);
  assert.match(warned.body.warnings[`e44:${pending.start_date}`], /notified/);
  const reset = await call("DELETE", "/schedule", { as: "e40", body: { entries: [{ employee_id: "e44", date: pending.start_date }] } });
  assert.equal(reset.body.reset, 1);
  const key = apiKey(["schedule:read", "schedule:write"]);
  assert.equal((await call("PUT", "/schedule", { token: key, body: one("e44", pending.start_date) })).status, 200, "a WFM tool with schedule:write");
});

test("approving leave on scheduled shifts notifies operations; they can read and clear it", async () => {
  const d = await call("POST", "/leave-requests/lv-11/decision", { as: "e04", body: { approve: true } });
  assert.equal(d.status, 200);
  assert.ok(d.body.notified.includes("e40") && d.body.notified.includes("e45"), "operations and the manager");
  const list = await call("GET", "/notifications?unread=true", { as: "e40" });
  const n = list.body.data.find((x: { employee_id: string; kind: string }) => x.employee_id === "e44" && x.kind === "leave_approved_on_shift");
  assert.ok(n);
  const gaps = await call("GET", "/schedule/gaps?department_id=dep-ops", { as: "e40" });
  assert.ok(gaps.body.data.some((g: { employee_id: string }) => g.employee_id === "e44"));
  assert.equal((await call("POST", "/notifications/read", { as: "e40", body: { ids: [n.id] } })).body.marked, 1);
  assert.equal((await call("GET", "/notifications", { token: apiKey(["schedule:read"]) })).status, 403);
});

test("organization: clients, members and archiving; departments with people can't be deleted", async () => {
  const c = await call("POST", "/clients", { as: "e10", body: { name: "Harbor Air", code: "hba", industry: "Airline" } });
  assert.equal(c.status, 201);
  assert.equal(c.body.code, "HBA");
  assert.equal((await call("POST", "/clients", { as: "e10", body: { name: "Other", code: "HBA" } })).status, 422);
  assert.equal((await call("POST", "/clients", { as: "e40", body: { name: "X", code: "XX" } })).status, 403);
  assert.equal((await call("POST", `/clients/${c.body.id}/members`, { as: "e10", body: { employee_ids: ["e42", "e43"] } })).body.moved, 2);
  assert.equal((await call("GET", "/employees/e42", { as: "e10" })).body.client_id, c.body.id);
  await call("PATCH", `/clients/${c.body.id}`, { as: "e10", body: { archived: true } });
  assert.equal((await call("GET", "/employees/e42", { as: "e10" })).body.client_id, null);
  assert.equal((await call("DELETE", "/departments/dep-ops", { as: "e10" })).status, 409);
  const dep = await call("POST", "/departments", { as: "e10", body: { name: "Quality Assurance" } });
  assert.equal((await call("DELETE", `/departments/${dep.body.id}`, { as: "e10" })).status, 200);
  const br = await call("POST", "/branches", { as: "e10", body: { name: "Davao", city: "Davao City", country_code: "PH" } });
  assert.equal(br.status, 422, "a Philippine branch needs a region");
  assert.equal((await call("POST", "/branches", { as: "e10", body: { name: "Davao", city: "Davao City", country_code: "PH", ph_region: "XI" } })).status, 201);
});

test("schedule settings: operations can widen the window within limits", async () => {
  assert.equal((await call("PATCH", "/schedule/settings", { as: "e40", body: { horizon_days: 90 } })).body.horizon_days, 90);
  assert.equal((await call("PATCH", "/schedule/settings", { as: "e40", body: { horizon_days: 400 } })).status, 422);
  assert.equal((await call("PATCH", "/schedule/settings", { as: "e16", body: { horizon_days: 30 } })).status, 403);
});

test("approvers: the direct supervisor, plus the roles the organization turns on", async () => {
  const day = "2026-12-03";
  const filed = await call("POST", "/leave-requests", { as: "e19", body: { leave_type_id: "lt-vl", start_date: day, end_date: day, reason: "Family errand" } });
  assert.equal(filed.status, 201);
  assert.ok(filed.body.approver_ids.includes("e08"), "their supervisor");
  assert.ok(filed.body.approver_ids.includes("e04") && filed.body.approver_ids.includes("e10"), "admin and HR by default");
  assert.ok(!filed.body.approver_ids.includes("e40"), "operations is off by default");

  const who = await call("GET", "/approvers?employee_id=e19", { as: "e19" });
  assert.equal(who.body.supervisor_id, "e08");
  assert.deepEqual(who.body.roles, ["admin", "hr"]);

  assert.equal((await call("POST", `/leave-requests/${filed.body.id}/decision`, { as: "e40", body: { approve: true } })).status, 403);
  assert.equal((await call("PATCH", "/approval-settings", { as: "e19", body: { approver_roles: ["operations"] } })).status, 403, "employees can't change who approves");
  assert.equal((await call("PATCH", "/approval-settings", { as: "e10", body: { approver_roles: ["admin"] } })).status, 422, "admin is always on, not a choice");
  const saved = await call("PATCH", "/approval-settings", { as: "e10", body: { approver_roles: ["operations"] } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.approver_roles, ["operations"]);

  assert.equal((await call("POST", `/leave-requests/${filed.body.id}/decision`, { as: "e22", body: { approve: true } })).status, 403, "HR is now off");
  const ok = await call("POST", `/leave-requests/${filed.body.id}/decision`, { as: "e40", body: { approve: true } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.decided_by, "e40");
});

test("punches: same punch from two devices once; forgot to time out yesterday is flagged and the person is told", async () => {
  const device = apiKey(["time:write"]);
  const body = { photo_path: photo("e34"), latitude: 14.55, longitude: 121.02, accuracy_m: 8, employee_id: "e34" };
  const ago = (h: number, plusSec = 0) => new Date(Date.parse(SEED_NOW) - h * 3600000 + plusSec * 1000).toISOString();
  const first = await call("POST", "/time-records", { token: device, body: { ...body, kind: "clock_in", recorded_at: ago(26) } });
  assert.equal(first.status, 201, JSON.stringify(first.body));

  const kiosk = await call("POST", "/time-records", { token: apiKey(["time:write"]), body: { ...body, kind: "clock_in", recorded_at: ago(26, 40) } });
  assert.equal(kiosk.status, 200, "a second device, 40 seconds later");
  assert.equal(kiosk.body.id, first.body.id);
  const soon = await call("POST", "/time-records", { token: device, body: { ...body, kind: "clock_out", recorded_at: ago(26, 30) } });
  assert.equal(soon.status, 409, "time out 30 seconds after time in");

  const next = await call("POST", "/time-records", { token: device, body: { ...body, kind: "clock_in", recorded_at: ago(1) } });
  assert.equal(next.status, 201);
  assert.notEqual(next.body.work_date, first.body.work_date);
  assert.equal(next.body.unclosed_work_date, first.body.work_date);
  const inbox = await call("GET", "/notifications", { as: "e34" });
  assert.ok(inbox.body.data.some((x: { kind: string; link: string }) => x.kind === "missing_time_out" && x.link.endsWith(first.body.work_date)));
});

test("payslips: employees get their issued payslips; the open period only on request, as an estimate", async () => {
  const mine = await call("GET", "/payslips", { as: "e19" });
  assert.equal(mine.status, 200);
  assert.ok(mine.body.data.length >= 1);
  assert.ok(mine.body.data.every((s: { employee_id: string; estimate: boolean }) => s.employee_id === "e19" && !s.estimate), "issued only, own only");

  const withEstimate = await call("GET", "/payslips?include_estimate=true", { as: "e19" });
  assert.equal(withEstimate.body.data.filter((s: { estimate: boolean }) => s.estimate).length, 1);

  const id = mine.body.data[0].id;
  const one = await call("GET", `/payslips/${encodeURIComponent(id)}`, { as: "e19" });
  assert.equal(one.status, 200);
  assert.equal(one.body.net, mine.body.data[0].net);
  assert.ok(Array.isArray(one.body.days));

  const theirs = id.replace(":e19", ":e16");
  assert.equal((await call("GET", `/payslips/${encodeURIComponent(theirs)}`, { as: "e19" })).status, 403, "not someone else's");
  assert.equal((await call("GET", `/payslips/${encodeURIComponent(theirs)}`, { as: "e08" })).status, 403, "not even their manager");
  assert.equal((await call("GET", `/payslips/${encodeURIComponent(theirs)}`, { as: "e10" })).status, 200, "HR can");
});

test("reports: role-based, filters as query parameters, CSV export", async () => {
  const list = await call("GET", "/reports", { as: "e01" });
  assert.equal(list.status, 200);
  assert.ok(list.body.data.some((r: { key: string }) => r.key === "executive"));
  assert.ok(!list.body.data.some((r: { key: string }) => r.key === "payroll-register"));
  assert.equal((await call("GET", "/reports/payroll-register", { as: "e01" })).status, 403);
  assert.equal((await call("GET", "/reports/nope", { as: "e04" })).status, 404);

  const hc = await call("GET", "/reports/headcount?group_by=branch", { as: "e10" });
  assert.equal(hc.status, 200);
  assert.equal(hc.body.columns[0].label, "Branch");

  const res = await handle(new Request("http://localhost/api/v1/reports/turnover?from=2026-01-01&to=2026-12-31&format=csv", { headers: { authorization: "Bearer dev:e04" } }), () => SEED_NOW);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/csv/);
  const text = await res.text();
  assert.match(text.split("\r\n")[0], /^Name,/);

  const key = apiKey(["employees:read"]);
  assert.equal((await call("GET", "/reports", { token: key })).status, 403, "needs reports:read");
  const reader = apiKey(["reports:read"]);
  assert.equal((await call("GET", "/reports/audit-trail", { token: reader })).status, 403, "keys never read the audit trail");
  assert.equal((await call("GET", "/reports/contributions", { token: reader })).status, 200);
});

test("audit: API writes are logged with who made them", async () => {
  const before = await call("GET", "/reports/audit-trail?q=approval", { as: "e04" });
  await call("PATCH", "/approval-settings", { as: "e10", body: { approver_roles: ["hr", "operations"] } });
  const after = await call("GET", "/reports/audit-trail?q=approval", { as: "e04" });
  assert.equal(after.body.rows.length, before.body.rows.length + 1);
  assert.equal(after.body.rows[0].actor, "Leah Santos");
  assert.match(after.body.rows[0].changes, /approver_roles/);
});

test("onboarding: HR and the manager run the checklist; the new hire ticks only their own tasks", async () => {
  const tick = (id: string, as: string, done = true) => call("POST", `/onboarding-tasks/${id}/done`, { as, body: { done } });
  assert.equal((await tick("ob-e36-t8", "e36")).status, 200, "security training is the new hire's");
  const theirs = await tick("ob-e36-t1", "e36");
  assert.equal(theirs.status, 403, "sending the contract is HR's");
  assert.equal((await tick("ob-e36-t1", "e16")).status, 404, "a coworker doesn't learn the task exists");
  const hr = await tick("ob-e36-t1", "e10");
  assert.equal(hr.status, 200);
  assert.ok(hr.body.completed_at);
  assert.equal((await tick("ob-e36-t1", "e11", false)).body.completed_at, null, "the manager can untick");

  assert.equal((await call("PATCH", "/onboarding-cases/ob-e36", { as: "e36", body: { buddy_id: "e16" } })).status, 403);
  assert.equal((await call("PATCH", "/onboarding-cases/ob-e36", { as: "e11", body: { buddy_id: "e36" } })).status, 422, "not their own buddy");
  const buddy = await call("PATCH", "/onboarding-cases/ob-e36", { as: "e11", body: { buddy_id: "e16" } });
  assert.equal(buddy.status, 200);
  assert.equal(buddy.body.buddy_id, "e16");
  assert.equal((await tick("ob-e36-t6", "e16")).status, 200, "the buddy ticks the buddy task");
  assert.equal((await tick("ob-e36-t9", "e16")).status, 404, "but not the manager's");
});

test("employees: status changes through PATCH but leaving goes through separation; regular sets the date", async () => {
  assert.equal((await call("PATCH", "/employees/e16", { as: "e10", body: { status: "on_leave" } })).body.status, "on_leave");
  assert.equal((await call("PATCH", "/employees/e16", { as: "e10", body: { status: "offboarded" } })).status, 422);
  const reg = await call("PATCH", "/employees/e34", { as: "e10", body: { employment_status_ph: "regular" } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.equal(reg.body.regularized_on, SEED_NOW.slice(0, 10));
});

test("payroll setup: admin and HR only; categories match direction; statutory types and leave keep their legal floor", async () => {
  assert.equal((await call("PATCH", "/payroll-settings", { as: "e16", body: { minimum_wage_daily: 1 } })).status, 403);
  const ps = await call("PATCH", "/payroll-settings", { as: "e10", body: { pay_unworked_special_days: true } });
  assert.equal(ps.status, 200);
  assert.equal(ps.body.pay_unworked_special_days, true);
  assert.equal((await call("PATCH", "/payroll-settings", { as: "e10", body: { workdays_per_year: 300 } })).status, 422);

  assert.equal((await call("PATCH", "/employees/e16/compensation", { as: "e16", body: { rate: 999999 } })).status, 403, "nobody sets their own pay");
  assert.equal((await call("PATCH", "/employees/e16/compensation", { as: "e10", body: { rate: 52000 } })).body.rate, 52000);
  const own = await call("PATCH", "/employees/e16/payroll-settings", { as: "e10", body: { employer_pays_sss: true, pagibig_voluntary: 200 } });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.equal(own.body.pagibig_voluntary, 200);

  const item = { employee_id: "e16", direction: "deduction", category: "rice", label: "Rice", amount: 100, schedule: "every_cutoff", start_date: "2026-12-01" };
  assert.equal((await call("POST", "/pay-items", { as: "e10", body: item })).status, 422, "rice isn't a deduction");
  const added = await call("POST", "/pay-items", { as: "e10", body: { ...item, direction: "earning", category: "de_minimis", de_minimis_kind: "rice" } });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal(added.body.created_by, "e10");
  assert.equal((await call("POST", `/pay-items/${added.body.id}/end`, { as: "e10", body: { end_date: "2026-12-31" } })).body.end_date, "2026-12-31");

  assert.equal((await call("PATCH", "/pay-item-types/pt-sssloan", { as: "e10", body: { category: "company_loan" } })).status, 409);
  assert.equal((await call("PATCH", "/pay-item-types/pt-sssloan", { as: "e10", body: { name: "SSS salary loan (monthly)" } })).status, 200);

  assert.equal((await call("PATCH", "/leave-types/lt-sil", { as: "e10", body: { days: 3 } })).status, 422, "below the legal minimum");
  assert.equal((await call("PATCH", "/leave-types/lt-sil", { as: "e10", body: { active: false } })).status, 422);
  const lt = await call("POST", "/leave-types", { as: "e10", body: { name: "Study leave", days: 3, accrual: "annual" } });
  assert.equal(lt.status, 201, JSON.stringify(lt.body));
  assert.equal(lt.body.statutory, false);

  const adj = { employee_id: "e16", leave_type_id: "lt-vl", year: 2026, days: 0.3, note: "Correction" };
  assert.equal((await call("POST", "/leave-adjustments", { as: "e10", body: adj })).status, 422, "halves only");
  assert.equal((await call("POST", "/leave-adjustments", { as: "e10", body: { ...adj, days: 1.5 } })).status, 201);
  assert.equal((await call("POST", "/leave-adjustments", { as: "e16", body: { ...adj, days: 10 } })).status, 403);
});

test("review cycles: admin and HR change the name and dates until the cycle is closed", async () => {
  const made = await call("POST", "/review-cycles", { as: "e10", body: { name: "2027 mid-year", period_start: "2027-01-01", period_end: "2027-06-30", self_due: "2027-07-10", manager_due: "2027-07-20" } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await call("PATCH", `/review-cycles/${made.body.id}`, { as: "e16", body: { name: "Mine" } })).status, 403);
  assert.equal((await call("PATCH", `/review-cycles/${made.body.id}`, { as: "e10", body: { period_end: "2026-12-01" } })).status, 422, "ends before it starts");
  const renamed = await call("PATCH", `/review-cycles/${made.body.id}`, { as: "e10", body: { name: " 2027 first half " } });
  assert.equal(renamed.body.name, "2027 first half");
  assert.equal((await call("POST", `/review-cycles/${made.body.id}/close`, { as: "e10" })).status, 200);
  assert.equal((await call("PATCH", `/review-cycles/${made.body.id}`, { as: "e10", body: { name: "Again" } })).status, 409);
});

test("shift codes: admin and HR add, default, archive and assign; codes stay unique", async () => {
  const code = { code: "N2200", name: "Night 22:00", kind: "whole_day", start_time: "22:00", end_time: "07:00", break_minutes: 60 };
  assert.equal((await call("POST", "/shift-codes", { as: "e16", body: { codes: [code] } })).status, 403);
  const made = await call("POST", "/shift-codes", { as: "e10", body: { codes: [code] } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await call("POST", "/shift-codes", { as: "e10", body: { codes: [{ ...code, code: "n2200" }] } })).status, 422, "codes are unique ignoring case");
  assert.equal((await call("POST", "/shift-codes", { as: "e10", body: { codes: [{ ...code, code: "X1", start_time: "25:00" }] } })).status, 422);
  const id = made.body.data[0].id;
  assert.equal((await call("POST", `/shift-codes/${id}/members`, { as: "e10", body: { employee_ids: ["e16"] } })).body.assigned, 1);
  assert.equal((await call("POST", `/shift-codes/${id}/default`, { as: "e10" })).body.is_default, true);
  const archived = await call("PATCH", `/shift-codes/${id}`, { as: "e10", body: { archived: true } });
  assert.ok(archived.body.archived_at);
  assert.equal(archived.body.is_default, false, "an archived code isn't the default");
  assert.equal((await call("POST", `/shift-codes/${id}/members`, { as: "e10", body: { employee_ids: ["e19"] } })).status, 409);
});

test("SSO domains: admin removes one, but not the last verified domain while single sign-on is on", async () => {
  assert.equal((await call("POST", "/organization/sso/domains", { as: "e04", body: { domain: "halden.ph" } })).status, 201);
  assert.equal((await call("DELETE", "/organization/sso/domains/halden.ph", { as: "e10" })).status, 403);
  assert.equal((await call("DELETE", "/organization/sso/domains/halden.ph", { as: "e04" })).status, 200);
  const sso = await call("GET", "/organization/sso", { as: "e04" });
  if (sso.body.provider !== "password") assert.equal((await call("DELETE", "/organization/sso/domains/halden.co", { as: "e04" })).status, 409);
});

test("admin and HR don't change their own loans, pay, leave or record (audit M1)", async () => {
  const loan = { employee_id: "e10", kind: "company_loan", principal: 20000, monthly_amortization: 2000, first_deduction_on: "2026-12-15" };
  const own = await call("POST", "/loans", { as: "e10", body: loan });
  assert.equal(own.status, 403);
  assert.match(own.body.error.message, /Someone else in admin or HR/);
  const made = await call("POST", "/loans", { as: "e22", body: loan });
  assert.equal(made.status, 201);
  assert.equal((await call("PATCH", `/loans/${made.body.id}`, { as: "e10", body: { status: "stopped", stop_reason: "x" } })).status, 403);
  assert.equal((await call("POST", `/loans/${made.body.id}/payments`, { as: "e10", body: { amount: 20000, paid_on: "2026-11-30", method: "adjustment" } })).status, 403);
  assert.equal((await call("PATCH", "/employees/e10/compensation", { as: "e10", body: { rate: 999999 } })).status, 403);
  assert.equal((await call("PATCH", "/employees/e10/payroll-settings", { as: "e10", body: { pagibig_voluntary: 100 } })).status, 403);
  assert.equal((await call("POST", "/pay-items", { as: "e10", body: { employee_id: "e10", direction: "earning", category: "taxable_allowance", label: "Bonus", amount: 5000, schedule: "every_cutoff", start_date: "2026-12-01" } })).status, 403);
  assert.equal((await call("POST", "/leave-adjustments", { as: "e10", body: { employee_id: "e10", leave_type_id: "lt-vl", year: 2026, days: 10, note: "extra days" } })).status, 403);
  assert.equal((await call("PATCH", "/employees/e10", { as: "e10", body: { job_title: "Chief People Officer" } })).status, 403);
  assert.equal((await call("POST", "/employees/e10/separation", { as: "e10", body: { last_day: "2026-12-31", reason: "resignation" } })).status, 403);
  // Their own phone and name are still theirs to change, and someone else in HR can change the rest.
  assert.equal((await call("PATCH", "/employees/e10", { as: "e10", body: { phone: "+63 917 000 0000" } })).status, 200);
  assert.equal((await call("PATCH", "/employees/e10", { as: "e22", body: { job_title: "Chief People Officer" } })).status, 200);
});

test("API keys need their own scope for 201 files, discipline, benefits and offboarding (audit M2)", async () => {
  const directory = apiKey(["employees:read"]);
  assert.equal((await call("GET", "/employees/e13", { token: directory })).status, 200);
  for (const path of ["/employees/e13/documents", "/cases", "/claims", "/dependents", "/offboarding"]) {
    const r = await call("GET", path, { token: directory });
    assert.equal(r.status, 403, path);
  }
  // documents:read shows the file without government ids and medical results; documents:sensitive adds them.
  const docs = apiKey(["documents:read"]);
  const file = await call("GET", "/employees/e13/documents", { token: docs });
  assert.equal(file.status, 200);
  const full = await call("GET", "/employees/e13/documents", { token: apiKey(["documents:read", "documents:sensitive"]) });
  const sensitive = full.body.documents.filter((d: { type_id: string }) => ["dt-gov-id", "dt-sss", "dt-tin", "dt-medical", "dt-nbi"].includes(d.type_id));
  assert.ok(sensitive.length > 0, "the seed has sensitive documents for e13");
  assert.ok(file.body.documents.length < full.body.documents.length);
  assert.ok(!file.body.documents.some((d: { id: string }) => sensitive.some((s: { id: string }) => s.id === d.id)));
  assert.equal((await call("GET", `/documents/${sensitive[0].id}/download`, { token: docs })).status, 404);
});

test("a PATCH leaves out what it doesn't change, even fields with a default (zod 4)", async () => {
  const before = (await call("GET", "/document-types", { as: "e10" })).body.data.find((t: { id: string }) => t.id === "dt-medical");
  assert.equal(before.sensitive, true);
  const r = await call("PATCH", "/document-types/dt-medical", { as: "e10", body: { description: "Results stay private." } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sensitive, true);
  assert.equal(r.body.employee_can_upload, before.employee_can_upload);
  assert.equal(r.body.active, before.active);
});

test("HR sees their own offboarding case as the person does, and can't handle it (audit L3)", async () => {
  const sep = await call("POST", "/employees/e22/separation", { as: "e10", body: { last_day: "2026-12-31", reason: "resignation" } });
  assert.equal(sep.status, 200, JSON.stringify(sep.body));
  const id = sep.body.offboarding_case_id;
  assert.equal((await call("POST", `/offboarding/${id}/exit-interview`, { as: "e10", body: { notes: "Leaving for a role abroad." } })).status, 200);
  const own = await call("GET", `/offboarding/${id}`, { as: "e22" });
  assert.equal(own.status, 200);
  assert.equal(own.body.exit_interview, null);
  const listed = (await call("GET", "/offboarding", { as: "e22" })).body.data.find((k: { id: string }) => k.id === id);
  assert.equal(listed.exit_interview, null);
  assert.equal((await call("POST", `/offboarding/${id}/exit-interview`, { as: "e22", body: { notes: "All good here." } })).status, 403);
  assert.equal((await call("GET", `/offboarding/${id}`, { as: "e10" })).body.exit_interview, "Leaving for a role abroad.");
});

test("sign-in discovery names the provider, not the company (audit L2)", async () => {
  const r = await call("POST", "/auth/discover", { body: { email: "someone@halden.co" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.organization, undefined);
});
