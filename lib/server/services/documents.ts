// The 201 file (docs/documents.md). Same rules as the web app: lib/documents.ts.
import "server-only";

import { z } from "zod";
import { DOCUMENTS_BUCKET, DOWNLOAD_URL_SECONDS, fileStore } from "../storage";
import {
  CONTENT_TYPE, MAX_FILE_BYTES, documentPath, downloadName, fileKindOf, sniffFileKind,
  buildDocument, canSeeFile, documentAlerts, documentNotifications, fileOf, probationPatch, returnedNotice, reviewed, validateDocument,
  validateReview, validateType, type Requirement,
} from "@/lib/documents";
import type { Database, DocumentCategory, DocumentType } from "@/lib/types";
import { type Ctx, isPrivileged, requirePrivileged, requireScope } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, parse, patchOf } from "../validate";

const today = (ctx: Ctx) => ctx.now.slice(0, 10);
const CATEGORIES = ["contract", "identity", "government", "clearance", "medical", "education", "employment", "tax", "policy", "other"] as [DocumentCategory, ...DocumentCategory[]];

function check(errors: Record<string, string>) {
  if (!Object.keys(errors).length) return;
  if (errors.body && Object.keys(errors).length === 1) throw conflict(errors.body);
  throw invalid(errors);
}

/** A person, or for an API key the org's admin view. */
const viewer = (ctx: Ctx) => (ctx.principal.kind === "user" ? ctx.principal.employee : { id: "api", role: "admin" as const });

/** An API key sees sensitive documents (government ids, medical, clearances) only with documents:sensitive (security audit M2). */
const hidesSensitive = (ctx: Ctx) => ctx.principal.kind === "key" && !ctx.principal.key.scopes.includes("documents:sensitive");
const sensitiveTypes = (db: Database) => new Set(db.document_types.filter((t) => t.sensitive).map((t) => t.id));

const reqOut = (r: Requirement) => ({
  type_id: r.type.id, type_name: r.type.name, required: r.required, state: r.state, due: r.due, expires: r.expires,
  document_id: r.doc?.id ?? null, history: r.history.map((d) => d.id),
});

export async function listTypes(ctx: Ctx) {
  requireScope(ctx, "documents:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  return { data: db.document_types };
}

export const TypeBody = z.object({
  name: z.string().min(1).max(120), category: z.enum(CATEGORIES), description: z.string().max(400).nullable().default(null),
  required: z.enum(["all", "ph", "optional"]), due_days: z.number().int(), validity_months: z.number().int().nullable().default(null),
  sensitive: z.boolean().default(false), employee_can_upload: z.boolean().default(true), sets_probation_standards: z.boolean().default(false), active: z.boolean().default(true),
}).strict();

export async function createType(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "documents:write");
  const input = parse(TypeBody, body);
  check(validateType(input));
  return ctx.repo.insert("document_types", { ...input, id: ctx.repo.newId("dt"), organization_id: ctx.orgId, name: input.name.trim() });
}

export async function updateType(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "documents:write");
  const patch = parse(patchOf(TypeBody), body) as Partial<DocumentType>;
  const db = await ctx.repo.snapshot(ctx.orgId);
  const row = db.document_types.find((t) => t.id === id);
  if (!row) throw notFound("Document type");
  check(validateType({ ...row, ...patch }));
  const [saved] = await ctx.repo.update("document_types", "id", id, patch);
  return saved;
}

export async function getFile(ctx: Ctx, employeeId: string) {
  requireScope(ctx, "documents:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const e = db.employees.find((x) => x.id === employeeId);
  if (!e) throw notFound("Employee");
  if (!canSeeFile(viewer(ctx), e.id)) throw forbidden("A 201 file is private: the person, admin and HR.");
  const f = fileOf(db, e, today(ctx));
  const hidden = hidesSensitive(ctx) ? sensitiveTypes(db) : new Set<string>();
  const shown = (typeId: string | null) => !typeId || !hidden.has(typeId);
  return {
    employee_id: e.id, complete: f.complete, done: f.done, total: f.total, counts: f.counts,
    // A key without documents:sensitive still sees whether a sensitive requirement is met, not the document itself.
    requirements: f.requirements.map((r) => (shown(r.type.id) ? reqOut(r) : { ...reqOut(r), document_id: null, history: [] })),
    documents: db.employee_documents.filter((d) => d.employee_id === e.id && shown(d.type_id)).sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at)),
  };
}

// Uploading is two calls (docs/security-audit.md, H5): ask for an upload URL, send the file there, then add the
// document. The server makes the path and checks the stored file itself: its real size, and its type from its bytes.

export const UploadBody = z.object({ name: z.string().min(1).max(200), size_bytes: z.number().int().min(1).max(MAX_FILE_BYTES) }).strict();

export async function startUpload(ctx: Ctx, employeeId: string, body: unknown) {
  requireScope(ctx, "documents:write");
  const input = parse(UploadBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const owner = db.employees.find((x) => x.id === employeeId);
  if (!owner) throw notFound("Employee");
  if (!canSeeFile(viewer(ctx), owner.id)) throw forbidden("You can only add documents to your own file.");
  const kind = fileKindOf(input.name);
  if (!kind) throw invalid({ name: "Use a PDF, JPG or PNG file." });
  const uploadId = ctx.repo.newId("doc");
  const path = documentPath(ctx.orgId, owner.id, uploadId);
  const { url, token } = await fileStore().uploadUrl(DOCUMENTS_BUCKET, path);
  return { upload_id: uploadId, path, upload_url: url, upload_token: token, content_type: CONTENT_TYPE[kind], max_bytes: MAX_FILE_BYTES };
}

export const NewDocument = z.object({
  upload_id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/, "Upload the file first."), type_id: z.string().nullable().default(null), name: z.string().max(200),
  issued_on: isoDate.nullable().optional(), expires_on: isoDate.nullable().optional(), reference_no: z.string().max(80).nullable().optional(), category: z.enum(CATEGORIES).optional(),
}).strict();

export async function addDocument(ctx: Ctx, employeeId: string, body: unknown) {
  requireScope(ctx, "documents:write");
  const { upload_id, ...input } = parse(NewDocument, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const owner = db.employees.find((x) => x.id === employeeId);
  if (!owner) throw notFound("Employee");
  const who = viewer(ctx);
  if (!canSeeFile(who, owner.id)) throw forbidden("You can only add documents to your own file.");
  if (db.employee_documents.some((d) => d.id === upload_id)) throw conflict("This upload is already a document.");
  const stored = await fileStore().inspect(DOCUMENTS_BUCKET, documentPath(ctx.orgId, owner.id, upload_id));
  if (!stored) throw invalid({ upload_id: "Upload the file first." });
  const claimed = fileKindOf(input.name);
  const real = sniffFileKind(stored.head);
  if (!real || (claimed && claimed !== real)) throw invalid({ name: "This file isn't a real PDF, JPG or PNG." });
  const full = { ...input, size_bytes: stored.size };
  check(validateDocument(db, owner, who, full));
  const doc = await ctx.repo.insert("employee_documents", buildDocument(db, owner, who, full, upload_id, ctx.orgId, ctx.now));
  const patch = probationPatch({ ...db, employee_documents: [...db.employee_documents, doc] }, doc);
  if (patch) await ctx.repo.update("employees", "id", owner.id, patch);
  return doc;
}

/** A link to the file that works for a minute, after the same check as the 201 file. Managers never get one. */
export async function download(ctx: Ctx, id: string) {
  requireScope(ctx, "documents:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const doc = db.employee_documents.find((d) => d.id === id);
  if (!doc || !canSeeFile(viewer(ctx), doc.employee_id)) throw notFound("Document");
  if (hidesSensitive(ctx) && doc.type_id && sensitiveTypes(db).has(doc.type_id)) throw notFound("Document");
  const url = await fileStore().downloadUrl(DOCUMENTS_BUCKET, doc.storage_path, downloadName(doc.name));
  return { url, expires_in: DOWNLOAD_URL_SECONDS };
}

export const Review = z.object({ verify: z.boolean(), note: z.string().max(500).nullable().optional(), issued_on: isoDate.nullable().optional(), expires_on: isoDate.nullable().optional() }).strict();

export async function review(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "documents:write");
  if (ctx.principal.kind !== "user") throw forbidden("A person reviews documents, not an API key.");
  const input = parse(Review, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const doc = db.employee_documents.find((d) => d.id === id);
  if (!doc) throw notFound("Document");
  if (doc.employee_id === ctx.principal.employee.id) throw forbidden("Someone else in admin or HR checks your own documents.");
  check(validateReview(doc, ctx.principal.employee.id, input));
  const r = reviewed(db, doc, ctx.principal.employee.id, input, ctx.now);
  const [saved] = await ctx.repo.update("employee_documents", "id", id, r.doc);
  if (r.employeePatch) await ctx.repo.update("employees", "id", doc.employee_id, r.employeePatch);
  if (!input.verify) await ctx.repo.insert("notifications", returnedNotice(db, r.doc, ctx.now, ctx.repo.newId("ntf"), ctx.orgId));
  return saved;
}

export const AlertsQuery = z.object({ state: z.enum(["overdue", "rejected", "submitted", "expiring", "expired"]).optional() });
export async function alerts(ctx: Ctx, query: unknown) {
  requirePrivileged(ctx, "documents:read");
  const q = parse(AlertsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  return {
    data: documentAlerts(db, today(ctx)).filter((a) => !q.state || a.requirement.state === q.state)
      .map((a) => ({ employee_id: a.employee.id, ...reqOut(a.requirement) })),
  };
}

/** For a daily job: sends the expiry notifications that are due and haven't gone out. */
export async function runAlerts(ctx: Ctx) {
  requireScope(ctx, "documents:write");
  if (!isPrivileged(ctx)) throw forbidden("Only admin and HR can do this.");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const sent = documentNotifications(db, today(ctx), ctx.now, (p) => ctx.repo.newId(p), ctx.orgId);
  for (const n of sent) await ctx.repo.insert("notifications", n);
  return { sent: sent.length, by_kind: sent.reduce<Record<string, number>>((m, n) => ({ ...m, [n.kind]: (m[n.kind] ?? 0) + 1 }), {}) };
}
