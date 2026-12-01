// The 201 file: required documents, their status, expiry and alerts (docs/documents.md).

import type { AppNotification, Database, DocumentCategory, DocumentType, Employee, EmployeeDocument } from "./types";
import { addDays, formatDate } from "./format";

export const CATEGORY_LABEL: Record<DocumentCategory, string> = {
  contract: "Contract", identity: "Identity", government: "Government number", clearance: "Clearance", medical: "Medical",
  education: "Education", employment: "Employment history", tax: "Tax", policy: "Policy", other: "Other",
};
export const REQUIRED_LABEL: Record<DocumentType["required"], string> = { all: "Everyone", ph: "Philippine staff", optional: "Optional" };

const T = (id: string, name: string, category: DocumentCategory, required: DocumentType["required"], due_days: number, extra: Partial<DocumentType> = {}): DocumentType => ({
  id, organization_id: "", name, category, description: null, required, due_days, validity_months: null, sensitive: false,
  employee_can_upload: true, sets_probation_standards: false, active: true, ...extra,
});

/** The usual Philippine list. A new organization starts with these; HR changes them. */
export const DEFAULT_DOCUMENT_TYPES: DocumentType[] = [
  T("dt-contract", "Employment contract", "contract", "all", 0, { employee_can_upload: false }),
  T("dt-probation", "Probation standards, signed", "contract", "ph", 0, { employee_can_upload: false, sets_probation_standards: true, description: "The standards for becoming regular, signed on day one (Labor Code Art. 296)." }),
  T("dt-conduct", "Code of conduct acknowledgement", "policy", "all", 7),
  T("dt-gov-id", "Government ID", "identity", "all", 0, { sensitive: true, description: "Passport, driver's license, UMID or PhilSys ID. Enter its expiry date." }),
  T("dt-psa", "PSA birth certificate", "identity", "ph", 30, { sensitive: true }),
  T("dt-sss", "SSS number (E-1 or ID)", "government", "ph", 0, { sensitive: true }),
  T("dt-tin", "TIN (BIR 1902 or ID)", "government", "ph", 0, { sensitive: true }),
  T("dt-philhealth", "PhilHealth number (MDR)", "government", "ph", 30, { sensitive: true }),
  T("dt-pagibig", "Pag-IBIG MID number", "government", "ph", 30, { sensitive: true }),
  T("dt-nbi", "NBI clearance", "clearance", "ph", 0, { validity_months: 12, sensitive: true }),
  T("dt-medical", "Pre-employment medical", "medical", "ph", 0, { validity_months: 12, sensitive: true, description: "Results stay private: only the person, admin and HR." }),
  T("dt-diploma", "Diploma or transcript", "education", "optional", 0),
  T("dt-2316-prev", "BIR 2316 from previous employer", "tax", "optional", 30, { sensitive: true, description: "Needed for year-end tax if they worked elsewhere this year." }),
  T("dt-coe-prev", "Certificate of employment, previous employer", "employment", "optional", 0),
];

export const EXPIRY_WARNING_DAYS = 30;
const addMonths = (iso: string, m: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
};

export const isPh = (db: Database, e: Employee) => !!db.locations.find((l) => l.id === e.location_id)?.ph_region;
export const appliesTo = (db: Database, t: DocumentType, e: Employee) => t.active && (t.required === "all" || (t.required === "ph" && isPh(db, e)));

/** The expiry date: the one on the document, or its issue date plus the type's validity. */
export function expiryOf(doc: EmployeeDocument, type: DocumentType | undefined): string | null {
  if (doc.expires_on) return doc.expires_on;
  if (type?.validity_months && doc.issued_on) return addMonths(doc.issued_on, type.validity_months);
  return null;
}

export type RequirementState = "verified" | "submitted" | "rejected" | "missing" | "overdue" | "expiring" | "expired";
export const STATE_LABEL: Record<RequirementState, string> = {
  verified: "Verified", submitted: "Waiting for review", rejected: "Returned", missing: "Missing", overdue: "Overdue", expiring: "Expiring", expired: "Expired",
};

export interface Requirement {
  type: DocumentType;
  state: RequirementState;
  doc: EmployeeDocument | null; // the current one
  history: EmployeeDocument[]; // older versions and returned uploads, newest first
  due: string;
  expires: string | null;
  required: boolean;
}

const newestFirst = (a: EmployeeDocument, b: EmployeeDocument) => b.uploaded_at.localeCompare(a.uploaded_at);

export function requirementFor(db: Database, e: Employee, type: DocumentType, today: string): Requirement {
  const docs = db.employee_documents.filter((d) => d.employee_id === e.id && d.type_id === type.id).sort(newestFirst);
  const current = docs.find((d) => d.status !== "rejected") ?? null;
  const due = addDays(e.start_date, type.due_days);
  const expires = current ? expiryOf(current, type) : null;
  let state: RequirementState;
  if (!current) state = docs[0]?.status === "rejected" ? "rejected" : today > due ? "overdue" : "missing";
  else if (expires && expires < today) state = "expired";
  else if (current.status === "submitted") state = "submitted";
  else if (expires && expires <= addDays(today, EXPIRY_WARNING_DAYS)) state = "expiring";
  else state = "verified";
  return { type, state, doc: current, history: docs.filter((d) => d !== current), due, expires, required: appliesTo(db, type, e) };
}

/** Requirements for one person: the required types, plus optional types they have a document for. */
export function fileOf(db: Database, e: Employee, today: string) {
  const reqs = (db.document_types ?? []).filter((t) => t.active)
    .map((t) => requirementFor(db, e, t, today))
    .filter((r) => r.required || r.doc || r.history.length);
  const required = reqs.filter((r) => r.required);
  const done = required.filter((r) => r.state === "verified" || r.state === "expiring").length;
  const typed = new Set(reqs.map((r) => r.type.id));
  const other = db.employee_documents.filter((d) => d.employee_id === e.id && (!d.type_id || !typed.has(d.type_id))).sort(newestFirst);
  return {
    requirements: reqs, other, done, total: required.length,
    complete: required.length > 0 && done === required.length,
    counts: {
      overdue: required.filter((r) => r.state === "overdue" || r.state === "rejected").length,
      expiring: reqs.filter((r) => r.state === "expiring").length,
      expired: reqs.filter((r) => r.state === "expired").length,
      submitted: reqs.filter((r) => r.state === "submitted").length,
    },
  };
}

/** People with a 201 file to keep: everyone not yet offboarded. */
export const filePeople = (db: Database) => db.employees.filter((e) => e.status !== "offboarded");

export interface DocumentAlert { employee: Employee; requirement: Requirement }
/** Everything that needs HR: overdue or returned, expiring, expired, and uploads waiting for review. */
export function documentAlerts(db: Database, today: string): DocumentAlert[] {
  const out: DocumentAlert[] = [];
  for (const e of filePeople(db)) {
    for (const r of fileOf(db, e, today).requirements) {
      if (r.state === "verified" || r.state === "missing" || (!r.required && (r.state === "overdue" || r.state === "rejected"))) continue;
      out.push({ employee: e, requirement: r });
    }
  }
  return out;
}

/** Who may see a 201 file: the person, admin and HR. Managers don't (Data Privacy Act). */
export const canSeeFile = (viewer: Pick<Employee, "id" | "role">, ownerId: string) => viewer.role === "admin" || viewer.role === "hr" || viewer.id === ownerId;

// ---- Files ---------------------------------------------------------------------------
// docs/security-audit.md, H5: the server makes every storage path, and a file's type comes from its first bytes.

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export type FileKind = "pdf" | "jpeg" | "png";
export const CONTENT_TYPE: Record<FileKind, string> = { pdf: "application/pdf", jpeg: "image/jpeg", png: "image/png" };

/** Where a document's file lives. The person's file name is never part of it. */
export const documentPath = (orgId: string, employeeId: string, documentId: string) => `${orgId}/${employeeId}/${documentId}`;

/** The kind a file name claims, from its extension. */
export function fileKindOf(name: string): FileKind | null {
  const ext = name.trim().toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return ext === "pdf" ? "pdf" : ext === "jpg" || ext === "jpeg" ? "jpeg" : ext === "png" ? "png" : null;
}

/** The kind a file really is, from its first bytes. */
export function sniffFileKind(head: Uint8Array): FileKind | null {
  const starts = (sig: number[]) => sig.every((b, i) => head[i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"; // %PDF-
  if (starts([0xff, 0xd8, 0xff])) return "jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  return null;
}

/** A display name safe to send in a Content-Disposition header. */
export const downloadName = (name: string) => name.replace(/[^\w .()-]+/g, "_").slice(0, 120) || "document";

// ---- Writes -------------------------------------------------------------------------

export interface NewDocumentInput { type_id: string | null; name: string; size_bytes: number; issued_on?: string | null; expires_on?: string | null; reference_no?: string | null; category?: DocumentCategory }

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function validateDocument(db: Database, owner: Employee, uploader: Pick<Employee, "id" | "role">, input: Partial<NewDocumentInput>): Record<string, string> {
  const e: Record<string, string> = {};
  const hr = uploader.role === "admin" || uploader.role === "hr";
  const type = input.type_id ? db.document_types.find((t) => t.id === input.type_id) : undefined;
  if (input.type_id && !type) e.type_id = "Choose a document type.";
  if (!hr) {
    if (uploader.id !== owner.id) return { body: "You can only add documents to your own file." };
    if (type && !type.employee_can_upload) e.type_id = "HR adds this one. Ask them for a copy.";
  }
  if (!input.name?.trim()) e.name = "Choose a file.";
  else if (!fileKindOf(input.name)) e.name = "Use a PDF, JPG or PNG file.";
  if (!Number.isFinite(input.size_bytes) || (input.size_bytes ?? 0) <= 0) e.name = "Choose a file.";
  else if ((input.size_bytes ?? 0) > 10 * 1024 * 1024) e.name = "Files can be up to 10 MB.";
  if (input.issued_on && !ISO.test(input.issued_on)) e.issued_on = "Use a date like 2026-11-27.";
  if (input.expires_on && !ISO.test(input.expires_on)) e.expires_on = "Use a date like 2026-11-27.";
  if (input.issued_on && input.expires_on && input.expires_on < input.issued_on) e.expires_on = "It can't expire before it was issued.";
  if (type?.validity_months && !input.issued_on && !input.expires_on) e.issued_on = `Enter the issue date. It's valid for ${type.validity_months} months.`;
  return e;
}

export function buildDocument(db: Database, owner: Employee, uploader: Pick<Employee, "id" | "role">, input: NewDocumentInput, id: string, orgId: string, nowIso: string): EmployeeDocument {
  const type = input.type_id ? db.document_types.find((t) => t.id === input.type_id) : undefined;
  // HR's uploads to someone else's file count as checked; anyone's own upload waits for review.
  const hr = (uploader.role === "admin" || uploader.role === "hr") && uploader.id !== owner.id;
  return {
    id, employee_id: owner.id, type_id: type?.id ?? null, name: input.name.trim(), category: type?.category ?? input.category ?? "other",
    storage_path: documentPath(orgId, owner.id, id), size_bytes: input.size_bytes, uploaded_at: nowIso,
    uploaded_by: uploader.id, status: hr ? "verified" : "submitted", issued_on: input.issued_on || null, expires_on: input.expires_on || null,
    reference_no: input.reference_no?.trim() || null, reviewed_by: hr ? uploader.id : null, reviewed_at: hr ? nowIso : null, review_note: null,
  };
}

export interface ReviewInput { verify: boolean; note?: string | null; issued_on?: string | null; expires_on?: string | null }
export function validateReview(doc: EmployeeDocument, reviewerId: string, input: ReviewInput): Record<string, string> {
  if (doc.employee_id === reviewerId) return { body: "Someone else in admin or HR checks your own documents." };
  if (doc.status !== "submitted") return { body: "This document has already been reviewed." };
  const e: Record<string, string> = {};
  if (!input.verify && !input.note?.trim()) e.note = "Tell them what to fix, so they can upload it again.";
  if (input.expires_on && !ISO.test(input.expires_on)) e.expires_on = "Use a date like 2026-11-27.";
  if (input.issued_on && !ISO.test(input.issued_on)) e.issued_on = "Use a date like 2026-11-27.";
  return e;
}

/** The reviewed document, and the employee change it implies (signed probation standards fill standards_given_on). */
export function reviewed(db: Database, doc: EmployeeDocument, reviewerId: string, input: ReviewInput, nowIso: string): { doc: EmployeeDocument; employeePatch: Partial<Employee> | null } {
  const next: EmployeeDocument = {
    ...doc, status: input.verify ? "verified" : "rejected", reviewed_by: reviewerId, reviewed_at: nowIso, review_note: input.note?.trim() || null,
    issued_on: input.issued_on !== undefined ? input.issued_on || null : doc.issued_on, expires_on: input.expires_on !== undefined ? input.expires_on || null : doc.expires_on,
  };
  return { doc: next, employeePatch: input.verify ? probationPatch(db, next) : null };
}

/** When HR adds or verifies the signed probation standards, record the date they were given, if not yet set. */
export function probationPatch(db: Database, doc: EmployeeDocument): Partial<Employee> | null {
  const type = db.document_types.find((t) => t.id === doc.type_id);
  const e = db.employees.find((x) => x.id === doc.employee_id);
  if (!type?.sets_probation_standards || doc.status !== "verified" || !e || e.standards_given_on) return null;
  return { standards_given_on: doc.issued_on ?? e.start_date };
}

export function validateType(input: Partial<DocumentType>): Record<string, string> {
  const e: Record<string, string> = {};
  if (!input.name?.trim()) e.name = "Name the document.";
  if (input.due_days !== undefined && (!Number.isInteger(input.due_days) || input.due_days < -90 || input.due_days > 365)) e.due_days = "Use -90 to 365 days from the start date.";
  if (input.validity_months != null && (!Number.isInteger(input.validity_months) || input.validity_months < 1 || input.validity_months > 120)) e.validity_months = "Use 1 to 120 months, or leave it empty.";
  return e;
}

// ---- Notifications ------------------------------------------------------------------

/**
 * Expiry notifications that are due today and not sent yet: the person for each document expiring within
 * 30 days or expired, and one weekly summary for each admin and HR person.
 */
export function documentNotifications(db: Database, today: string, nowIso: string, newId: (p: string) => string, orgId: string): AppNotification[] {
  const out: AppNotification[] = [];
  const sent = (recipient: string, kind: AppNotification["kind"], link: string) => db.notifications.some((n) => n.recipient_id === recipient && n.kind === kind && n.link === link);
  const alerts = documentAlerts(db, today);
  for (const { employee: e, requirement: r } of alerts) {
    if (r.state !== "expiring" && r.state !== "expired") continue;
    const kind = r.state === "expired" ? "document_expired" as const : "document_expiring" as const;
    const link = `/my-documents?doc=${r.doc!.id}`;
    if (sent(e.id, kind, link)) continue;
    out.push({
      id: newId("ntf"), organization_id: orgId, recipient_id: e.id, kind, link, employee_id: e.id, created_at: nowIso, read_at: null,
      title: r.state === "expired" ? `Your ${r.type.name} has expired` : `Your ${r.type.name} expires ${formatDate(r.expires!)}`,
      body: "Upload the renewed one under My documents so your 201 file stays complete.",
    });
  }
  const overdue = alerts.filter((a) => a.requirement.state === "overdue" || a.requirement.state === "rejected").length;
  const expiring = alerts.filter((a) => a.requirement.state === "expiring").length;
  const expired = alerts.filter((a) => a.requirement.state === "expired").length;
  if (overdue + expiring + expired) {
    const weekAgo = addDays(today, -6);
    for (const hr of db.employees.filter((x) => (x.role === "admin" || x.role === "hr") && x.status !== "offboarded")) {
      if (db.notifications.some((n) => n.recipient_id === hr.id && n.kind === "documents_summary" && n.created_at.slice(0, 10) >= weekAgo)) continue;
      const bits = [overdue && `${overdue} overdue`, expiring && `${expiring} expiring within ${EXPIRY_WARNING_DAYS} days`, expired && `${expired} expired`].filter(Boolean).join(", ");
      out.push({
        id: newId("ntf"), organization_id: orgId, recipient_id: hr.id, kind: "documents_summary", link: "/documents?view=attention", employee_id: null, created_at: nowIso, read_at: null,
        title: "201 files need attention", body: `${bits[0].toUpperCase()}${bits.slice(1)}.`,
      });
    }
  }
  return out;
}

export function returnedNotice(db: Database, doc: EmployeeDocument, nowIso: string, id: string, orgId: string): AppNotification {
  const type = db.document_types.find((t) => t.id === doc.type_id);
  return {
    id, organization_id: orgId, recipient_id: doc.employee_id, kind: "document_returned", link: `/my-documents?doc=${doc.id}`, employee_id: doc.employee_id,
    created_at: nowIso, read_at: null, title: `${type?.name ?? doc.name} was returned`, body: doc.review_note ?? "HR asked you to upload it again.",
  };
}
