// The 201 file: requirement status, expiry, review, privacy, notifications and the API (docs/documents.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, TODAY } from "@/lib/mock-data";
import { buildDocument, documentAlerts, documentNotifications, fileOf, requirementFor, reviewed, validateDocument, validateReview } from "@/lib/documents";
import { addDays } from "@/lib/format";
import type { Database } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import { DOCUMENTS_BUCKET, putMemoryObject } from "@/lib/server/storage";

const NOW = `${TODAY}T10:00:00+08:00`;
const emp = (id: string, db: Database = seed) => db.employees.find((e) => e.id === id)!;
const type = (id: string) => seed.document_types.find((t) => t.id === id)!;
const req = (eid: string, tid: string, db: Database = seed) => requirementFor(db, emp(eid, db), db.document_types.find((t) => t.id === tid)!, TODAY);
const hr = emp("e10");

test("each state shows up in the sample company", () => {
  assert.equal(req("e16", "dt-gov-id").state, "submitted");
  assert.equal(req("e22", "dt-nbi").state, "expired");
  assert.equal(req("e19", "dt-medical").state, "expiring");
  assert.equal(req("e29", "dt-psa").state, "rejected");
  assert.equal(req("e21", "dt-pagibig").state, "overdue");
  assert.equal(req("e19", "dt-sss").state, "verified");
});

test("Philippine-only documents aren't required from people abroad", () => {
  const abroad = fileOf(seed, emp("e28"), TODAY); // Sydney
  assert.ok(!abroad.requirements.some((r) => r.type.id === "dt-nbi"));
  assert.ok(fileOf(seed, emp("e19"), TODAY).requirements.some((r) => r.type.id === "dt-nbi"));
});

test("a validity period counts from the issue date; a date on the document wins", () => {
  const d = buildDocument(seed, emp("e19"), hr, { type_id: "dt-nbi", name: "nbi.pdf", size_bytes: 1000, issued_on: "2026-01-10" }, "x1", "o", NOW);
  const db: Database = { ...seed, employee_documents: [...seed.employee_documents, d] };
  assert.equal(req("e19", "dt-nbi", db).expires, "2027-01-10");
  const d2 = { ...d, id: "x2", uploaded_at: `${TODAY}T11:00:00Z`, expires_on: "2026-12-01" };
  assert.equal(req("e19", "dt-nbi", { ...db, employee_documents: [...db.employee_documents, d2] }).state, "expiring");
});

test("a missing document is only overdue after its due date", () => {
  const d: Database = { ...seed, employees: seed.employees.map((e) => (e.id === "e21" ? { ...e, start_date: addDays(TODAY, -10) } : e)) };
  assert.equal(req("e21", "dt-pagibig", d).state, "missing", "due 30 days after start");
  assert.equal(req("e21", "dt-pagibig").state, "overdue");
});

test("employees upload their own, for types that allow it, and it waits for review", () => {
  const me = emp("e16");
  assert.deepEqual(validateDocument(seed, me, me, { type_id: "dt-nbi", name: "nbi.pdf", size_bytes: 1000, issued_on: TODAY }), {});
  assert.ok(validateDocument(seed, me, me, { type_id: "dt-contract", name: "c.pdf", size_bytes: 1000 }).type_id, "HR adds the contract");
  assert.ok(validateDocument(seed, emp("e19"), me, { type_id: "dt-nbi", name: "nbi.pdf", size_bytes: 1000 }).body, "not someone else's");
  assert.ok(validateDocument(seed, me, me, { type_id: "dt-nbi", name: "nbi.pdf", size_bytes: 1000 }).issued_on, "an expiring type needs a date");
  assert.ok(validateDocument(seed, me, me, { type_id: null, name: "big.pdf", size_bytes: 20 * 1024 * 1024 }).name);
  assert.equal(buildDocument(seed, me, me, { type_id: "dt-nbi", name: "n.pdf", size_bytes: 1, issued_on: TODAY }, "x", "o", NOW).status, "submitted");
  assert.equal(buildDocument(seed, me, hr, { type_id: "dt-nbi", name: "n.pdf", size_bytes: 1, issued_on: TODAY }, "x", "o", NOW).status, "verified");
  assert.equal(buildDocument(seed, hr, hr, { type_id: "dt-nbi", name: "n.pdf", size_bytes: 1, issued_on: TODAY }, "x", "o", NOW).status, "submitted", "HR's own upload waits too");
});

test("review: never your own; returning needs a note; signed probation standards record the date", () => {
  const doc = seed.employee_documents.find((d) => d.id === "doc-e16-4b")!;
  assert.ok(validateReview(doc, "e16", { verify: true }).body);
  assert.ok(validateReview(doc, "e10", { verify: false }).note);
  assert.deepEqual(validateReview(doc, "e10", { verify: true }), {});
  const e = emp("e34"); // starts Dec 1, no standards on file yet
  assert.equal(e.standards_given_on, null);
  const up = { ...buildDocument(seed, e, e, { type_id: "dt-probation", name: "standards.pdf", size_bytes: 10, issued_on: TODAY }, "p1", "o", NOW) };
  const db: Database = { ...seed, document_types: seed.document_types.map((t) => (t.id === "dt-probation" ? { ...t, employee_can_upload: true } : t)), employee_documents: [...seed.employee_documents, up] };
  const r = reviewed(db, up, "e10", { verify: true }, NOW);
  assert.deepEqual(r.employeePatch, { standards_given_on: TODAY });
  assert.equal(reviewed(db, up, "e10", { verify: false, note: "Unsigned" }, NOW).employeePatch, null);
});

test("alerts and notifications: the person for their expiring document, HR once a week", () => {
  const alerts = documentAlerts(seed, TODAY);
  assert.ok(alerts.some((a) => a.employee.id === "e22" && a.requirement.state === "expired"));
  // The seed already sent today's; running again sends nothing new.
  assert.equal(documentNotifications(seed, TODAY, NOW, (p) => p, "o").length, 0);
  const fresh: Database = { ...seed, notifications: [] };
  const sent = documentNotifications(fresh, TODAY, NOW, (p) => `${p}-${Math.random()}`, "o");
  assert.ok(sent.some((n) => n.recipient_id === "e22" && n.kind === "document_expired"));
  assert.ok(sent.some((n) => n.recipient_id === "e19" && n.kind === "document_expiring"));
  const summaries = sent.filter((n) => n.kind === "documents_summary");
  assert.ok(summaries.length >= 2 && summaries.every((n) => ["admin", "hr"].includes(emp(n.recipient_id).role)));
  assert.equal(type("dt-medical").sensitive, true);
});

// ---- API ----------------------------------------------------------------------------

beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown) {
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers: { authorization: `Bearer dev:${as}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), () => NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: a 201 file is private to the person, admin and HR; managers don't see it", async () => {
  const mine = await call("GET", "/employees/e16/documents", "e16");
  assert.equal(mine.status, 200);
  assert.ok(mine.body.requirements.some((r: { type_id: string; state: string }) => r.type_id === "dt-gov-id" && r.state === "submitted"));
  assert.equal((await call("GET", "/employees/e16/documents", "e06")).status, 403, "e06 manages e16");
  assert.equal((await call("GET", "/employees/e16/documents", "e19")).status, 403);
  assert.equal((await call("GET", "/employees/e16/documents", "e10")).status, 200);
});

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, ...new Array(200).fill(0x20)]);
/** Ask for an upload URL, then put bytes there as a browser would. */
async function upload(owner: string, as: string, name: string, bytes: Uint8Array = PDF) {
  const u = await call("POST", `/employees/${owner}/documents/uploads`, as, { name, size_bytes: bytes.byteLength });
  assert.equal(u.status, 201);
  putMemoryObject(DOCUMENTS_BUCKET, `${seed.organization.id}/${owner}/${u.body.upload_id}`, bytes);
  return u.body.upload_id as string;
}

test("API: upload, review, and the employee is told when it's returned", async () => {
  const up = await call("POST", "/employees/e19/documents", "e19", { upload_id: await upload("e19", "e19", "medical 2026.pdf"), type_id: "dt-medical", name: "medical 2026.pdf", issued_on: TODAY });
  assert.equal(up.status, 201);
  assert.equal(up.body.status, "submitted");
  assert.equal(up.body.size_bytes, PDF.byteLength, "the stored size, not the claimed one");
  assert.equal(up.body.storage_path, `${seed.organization.id}/e19/${up.body.id}`, "the server's path, without the file name");
  assert.equal((await call("POST", `/documents/${up.body.id}/review`, "e19", { verify: true })).status, 403);
  assert.equal((await call("POST", `/documents/${up.body.id}/review`, "e10", { verify: false })).status, 422);
  const back = await call("POST", `/documents/${up.body.id}/review`, "e10", { verify: false, note: "Page 2 is missing" });
  assert.equal(back.body.status, "rejected");
  const ntf = await call("GET", "/notifications", "e19");
  assert.ok(ntf.body.data.some((n: { kind: string; body: string }) => n.kind === "document_returned" && n.body === "Page 2 is missing"));
  const again = await call("POST", "/employees/e19/documents", "e19", { upload_id: await upload("e19", "e19", "medical 2026 full.pdf"), type_id: "dt-medical", name: "medical 2026 full.pdf", issued_on: TODAY });
  const ok = await call("POST", `/documents/${again.body.id}/review`, "e10", { verify: true });
  assert.equal(ok.body.status, "verified");
  const file = await call("GET", "/employees/e19/documents", "e19");
  assert.equal(file.body.requirements.find((r: { type_id: string }) => r.type_id === "dt-medical").state, "verified");
  assert.equal((await call("POST", "/employees/e19/documents", "e19", { upload_id: await upload("e19", "e19", "c.pdf"), type_id: "dt-contract", name: "c.pdf" })).status, 422);
});

test("API: the server owns file paths and checks what was really uploaded", async () => {
  assert.equal((await call("POST", "/employees/e19/documents", "e19", { upload_id: "doc-x", name: "a.pdf", storage_path: "other-org/e1/secret.pdf" })).status, 422, "no client paths");
  assert.equal((await call("POST", "/employees/e19/documents", "e19", { upload_id: "doc-never-uploaded", name: "a.pdf" })).status, 422, "nothing at the path");
  assert.equal((await call("POST", "/employees/e19/documents", "e19", { upload_id: "../e16/doc-e16-1", name: "a.pdf" })).status, 422, "no traversal");
  const exe = await upload("e19", "e19", "id.pdf", new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]));
  assert.equal((await call("POST", "/employees/e19/documents", "e19", { upload_id: exe, name: "id.pdf" })).status, 422, "an executable renamed to .pdf");
  assert.equal((await call("POST", "/employees/e19/documents/uploads", "e19", { name: "script.html", size_bytes: 10 })).status, 422);
  assert.equal((await call("POST", "/employees/e19/documents/uploads", "e19", { name: "big.pdf", size_bytes: 11 * 1024 * 1024 })).status, 422);
  assert.equal((await call("POST", "/employees/e16/documents/uploads", "e19", { name: "a.pdf", size_bytes: 10 })).status, 403, "someone else's file");
  // An upload made for one person can't be added to another's file.
  const mine = await upload("e19", "e19", "a.pdf");
  assert.equal((await call("POST", "/employees/e16/documents", "e10", { upload_id: mine, name: "a.pdf" })).status, 422);
});

test("API: downloads are short links for the person, admin and HR only", async () => {
  const d = await call("GET", "/documents/doc-e16-1/download", "e16");
  assert.equal(d.status, 200);
  assert.equal(d.body.expires_in, 60);
  assert.equal((await call("GET", "/documents/doc-e16-1/download", "e10")).status, 200);
  assert.equal((await call("GET", "/documents/doc-e16-1/download", "e06")).status, 404, "their manager");
  assert.equal((await call("GET", "/documents/doc-e16-1/download", "e19")).status, 404);
});

test("API: alerts and the daily job; document types are HR's", async () => {
  const a = await call("GET", "/document-alerts?state=expired", "e10");
  assert.ok(a.body.data.some((x: { employee_id: string }) => x.employee_id === "e22"));
  assert.equal((await call("GET", "/document-alerts", "e16")).status, 403);
  const run = await call("POST", "/document-alerts/run", "e10");
  assert.equal(run.status, 200);
  assert.equal(run.body.sent, 0, "already sent this morning");
  assert.equal((await call("POST", "/document-types", "e16", { name: "x", category: "other", required: "all", due_days: 0 })).status, 403);
  const made = await call("POST", "/document-types", "e10", { name: "Barangay clearance", category: "clearance", required: "ph", due_days: 30, validity_months: 6, sensitive: true });
  assert.equal(made.status, 201);
  const after = await call("GET", "/employees/e19/documents", "e10");
  assert.ok(after.body.requirements.some((r: { type_id: string; state: string }) => r.type_id === made.body.id && r.state === "overdue"));
  assert.equal((await call("PATCH", `/document-types/${made.body.id}`, "e10", { due_days: 9999 })).status, 422);
});
