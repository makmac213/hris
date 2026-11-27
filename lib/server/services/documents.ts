// The 201 file (docs/documents.md). Same rules as the web app: lib/documents.ts.

import { z } from "zod";
import {
  buildDocument, canSeeFile, documentAlerts, documentNotifications, fileOf, probationPatch, returnedNotice, reviewed, validateDocument,
  validateReview, validateType, type Requirement,
} from "@/lib/documents";
import type { DocumentCategory, DocumentType } from "@/lib/types";
import { type Ctx, isPrivileged, requirePrivileged, requireScope } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, parse } from "../validate";

const today = (ctx: Ctx) => ctx.now.slice(0, 10);
const CATEGORIES = ["contract", "identity", "government", "clearance", "medical", "education", "employment", "tax", "policy", "other"] as [DocumentCategory, ...DocumentCategory[]];

function check(errors: Record<string, string>) {
  if (!Object.keys(errors).length) return;
  if (errors.body && Object.keys(errors).length === 1) throw conflict(errors.body);
  throw invalid(errors);
}

/** A person, or for an API key the org's admin view. */
const viewer = (ctx: Ctx) => (ctx.principal.kind === "user" ? ctx.principal.employee : { id: "api", role: "admin" as const });

const reqOut = (r: Requirement) => ({
  type_id: r.type.id, type_name: r.type.name, required: r.required, state: r.state, due: r.due, expires: r.expires,
  document_id: r.doc?.id ?? null, history: r.history.map((d) => d.id),
});

export async function listTypes(ctx: Ctx) {
  requireScope(ctx, "employees:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  return { data: db.document_types };
}

export const TypeBody = z.object({
  name: z.string().min(1).max(120), category: z.enum(CATEGORIES), description: z.string().max(400).nullable().default(null),
  required: z.enum(["all", "ph", "optional"]), due_days: z.number().int(), validity_months: z.number().int().nullable().default(null),
  sensitive: z.boolean().default(false), employee_can_upload: z.boolean().default(true), sets_probation_standards: z.boolean().default(false), active: z.boolean().default(true),
}).strict();

export async function createType(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const input = parse(TypeBody, body);
  check(validateType(input));
  return ctx.repo.insert("document_types", { ...input, id: ctx.repo.newId("dt"), organization_id: ctx.orgId, name: input.name.trim() });
}

export async function updateType(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const patch = parse(TypeBody.partial(), body) as Partial<DocumentType>;
  const db = await ctx.repo.snapshot(ctx.orgId);
  const row = db.document_types.find((t) => t.id === id);
  if (!row) throw notFound("Document type");
  check(validateType({ ...row, ...patch }));
  const [saved] = await ctx.repo.update("document_types", "id", id, patch);
  return saved;
}

export async function getFile(ctx: Ctx, employeeId: string) {
  requireScope(ctx, "employees:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const e = db.employees.find((x) => x.id === employeeId);
  if (!e) throw notFound("Employee");
  if (!canSeeFile(viewer(ctx), e.id)) throw forbidden("A 201 file is private: the person, admin and HR.");
  const f = fileOf(db, e, today(ctx));
  return {
    employee_id: e.id, complete: f.complete, done: f.done, total: f.total, counts: f.counts,
    requirements: f.requirements.map(reqOut),
    documents: db.employee_documents.filter((d) => d.employee_id === e.id).sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at)),
  };
}

export const NewDocument = z.object({
  type_id: z.string().nullable().default(null), name: z.string().max(200), size_bytes: z.number().int(), storage_path: z.string().max(500).optional(),
  issued_on: isoDate.nullable().optional(), expires_on: isoDate.nullable().optional(), reference_no: z.string().max(80).nullable().optional(), category: z.enum(CATEGORIES).optional(),
}).strict();

export async function addDocument(ctx: Ctx, employeeId: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const input = parse(NewDocument, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const owner = db.employees.find((x) => x.id === employeeId);
  if (!owner) throw notFound("Employee");
  const who = viewer(ctx);
  if (!canSeeFile(who, owner.id)) throw forbidden("You can only add documents to your own file.");
  check(validateDocument(db, owner, who, input));
  const doc = await ctx.repo.insert("employee_documents", buildDocument(db, owner, who, input, ctx.repo.newId("doc"), ctx.orgId, ctx.now));
  const patch = probationPatch({ ...db, employee_documents: [...db.employee_documents, doc] }, doc);
  if (patch) await ctx.repo.update("employees", "id", owner.id, patch);
  return doc;
}

export const Review = z.object({ verify: z.boolean(), note: z.string().max(500).nullable().optional(), issued_on: isoDate.nullable().optional(), expires_on: isoDate.nullable().optional() }).strict();

export async function review(ctx: Ctx, id: string, body: unknown) {
  requirePrivileged(ctx, "employees:write");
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
  requirePrivileged(ctx, "employees:read");
  const q = parse(AlertsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  return {
    data: documentAlerts(db, today(ctx)).filter((a) => !q.state || a.requirement.state === q.state)
      .map((a) => ({ employee_id: a.employee.id, ...reqOut(a.requirement) })),
  };
}

/** For a daily job: sends the expiry notifications that are due and haven't gone out. */
export async function runAlerts(ctx: Ctx) {
  requireScope(ctx, "employees:write");
  if (!isPrivileged(ctx)) throw forbidden("Only admin and HR can do this.");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const sent = documentNotifications(db, today(ctx), ctx.now, (p) => ctx.repo.newId(p), ctx.orgId);
  for (const n of sent) await ctx.repo.insert("notifications", n);
  return { sent: sent.length, by_kind: sent.reduce<Record<string, number>>((m, n) => ({ ...m, [n.kind]: (m[n.kind] ?? 0) + 1 }), {}) };
}
