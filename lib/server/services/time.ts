import "server-only";
import { z } from "zod";
import type { Database, Employee, TimeRecord } from "@/lib/types";
import { workDateFor } from "@/lib/schedule";
import { checkPunch, missingOutNotice } from "@/lib/punch";
import { formatInstant } from "@/lib/time";
import { formatDate } from "@/lib/format";
import { type Ctx, canSee, isPrivileged, requirePrivileged, requireScope, selfId } from "../context";
import { ACCURACY_LIMITS, RADIUS_LIMITS, checkLocation, settingsOf } from "@/lib/geofence";
import { anyFlag, canReview, flagsOf, fromScore, initialFace } from "@/lib/face";
import { faceMatcher } from "../face";
import { ApiError, conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, isoInstant, listQuery, paginate, parse } from "../validate";
import { DOWNLOAD_URL_SECONDS, TIME_PHOTOS_BUCKET, fileStore } from "../storage";
import { PHOTO_RETENTION, photosToPurge } from "@/lib/privacy";

export { workDateFor };

export const ListTimeRecords = listQuery.extend({ employee_id: z.string().optional(), from: isoDate.optional(), to: isoDate.optional() });
export async function listTimeRecords(ctx: Ctx, query: unknown) {
  requireScope(ctx, "requests:read");
  const q = parse(ListTimeRecords, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const who = q.employee_id ?? selfId(ctx);
  if (who && !canSee(ctx, db, who, { manager: true })) throw forbidden();
  if (!who && !isPrivileged(ctx)) throw forbidden();
  const rows = db.time_records.filter((r) => (!who || r.employee_id === who) && (!q.from || r.work_date >= q.from) && (!q.to || r.work_date <= q.to));
  return paginate(rows, q);
}

// Time photos (docs/security-audit.md, L1). The browser or device asks for an upload URL, sends the photo to the
// private time-photos bucket, then records the time with the path it was given. The server checks that the path is
// in the person's own folder and that a real image is there, so a record can't point at an outside URL or someone
// else's photo.

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const timePhotoPath = (orgId: string, employeeId: string, id: string) => `${orgId}/${employeeId}/${id}`;
const PHOTO_ID = /^[A-Za-z0-9-]{1,64}$/;

/** jpeg, png or webp from the first bytes; anything else is not a photo. */
export function sniffPhoto(head: Uint8Array): "jpeg" | "png" | "webp" | null {
  const at = (sig: number[], from = 0) => sig.every((b, i) => head[from + i] === b);
  if (at([0xff, 0xd8, 0xff])) return "jpeg";
  if (at([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return "webp"; // RIFF....WEBP
  return null;
}

export const PhotoUploadBody = z.object({ employee_id: z.string().optional() }).strict();
export async function startPhotoUpload(ctx: Ctx, body: unknown) {
  requireScope(ctx, "time:write");
  const input = parse(PhotoUploadBody, body ?? {});
  const isKey = ctx.principal.kind === "key";
  if (!isKey && input.employee_id && input.employee_id !== selfId(ctx)) throw forbidden("People record their own time. Devices use an API key.");
  if (isKey && !input.employee_id) throw invalid({ employee_id: "Say whose time this is." });
  const db = await ctx.repo.snapshot(ctx.orgId);
  const emp = db.employees.find((e) => e.id === (input.employee_id ?? selfId(ctx)));
  if (!emp) throw notFound("Employee");
  const path = timePhotoPath(ctx.orgId, emp.id, ctx.repo.newId("tp"));
  const { url, token } = await fileStore().uploadUrl(TIME_PHOTOS_BUCKET, path);
  return { photo_path: path, upload_url: url, upload_token: token, max_bytes: MAX_PHOTO_BYTES };
}

async function checkPhoto(ctx: Ctx, employeeId: string, path: string) {
  const [org, emp, id, ...rest] = path.split("/");
  if (org !== ctx.orgId || emp !== employeeId || !id || !PHOTO_ID.test(id) || rest.length) throw invalid({ photo_path: "Upload the photo first, then send the path you were given." });
  const stored = await fileStore().inspect(TIME_PHOTOS_BUCKET, path);
  if (!stored) throw invalid({ photo_path: "Upload the photo first, then send the path you were given." });
  if (stored.size > MAX_PHOTO_BYTES) throw invalid({ photo_path: "The photo is over 2 MB." });
  if (!sniffPhoto(stored.head)) throw invalid({ photo_path: "This isn't a JPG, PNG or WebP photo." });
}

/** A link to a record's photo that works for a minute, for whoever may see the record. */
export async function photoUrl(ctx: Ctx, id: string) {
  requireScope(ctx, "requests:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const rec = db.time_records.find((r) => r.id === id);
  if (!rec || !canSee(ctx, db, rec.employee_id, { manager: true })) throw notFound("Time record");
  if (!rec.photo_path && rec.photo_purged_at) throw new ApiError("not_found", `This photo was deleted on ${formatDate(rec.photo_purged_at.slice(0, 10))}, after the company's retention period. The time and position stay on the record.`);
  if (!rec.photo_path || !rec.photo_path.startsWith(`${ctx.orgId}/${rec.employee_id}/`)) throw notFound("Photo");
  return { url: await fileStore().downloadUrl(TIME_PHOTOS_BUCKET, rec.photo_path, null), expires_in: DOWNLOAD_URL_SECONDS };
}

export const CreateTimeRecord = z.object({
  kind: z.enum(["clock_in", "clock_out"]),
  photo_path: z.string().min(1, "A photo is required.").max(200),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy_m: z.number().min(0),
  device: z.string().max(120).nullable().default(null),
  // Devices only (API key with time:write): the person, and the punch time from an offline queue.
  employee_id: z.string().optional(),
  recorded_at: isoInstant.optional(),
});
export async function createTimeRecord(ctx: Ctx, body: unknown) {
  requireScope(ctx, "time:write");
  const input = parse(CreateTimeRecord, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const isKey = ctx.principal.kind === "key";
  if (!isKey && (input.employee_id && input.employee_id !== selfId(ctx))) throw forbidden("People record their own time. Devices use an API key.");
  if (!isKey && input.recorded_at) throw invalid({ recorded_at: "The server sets the time. Only devices can send one." });
  if (isKey && !input.employee_id) throw invalid({ employee_id: "Say whose time this is." });
  const emp = db.employees.find((e) => e.id === (input.employee_id ?? selfId(ctx)));
  if (!emp) throw notFound("Employee");
  if (emp.status === "offboarded") throw conflict("This person no longer works here.");
  if (!emp.shift_code_id) throw conflict("No shift code assigned. HR assigns one before time can be recorded.");
  await checkPhoto(ctx, emp.id, input.photo_path);
  // Where it was recorded, against their office. Blocking is the company's choice; a weak fix is never blocked.
  const where = checkLocation(db, emp, input);
  if (where.blocked) throw invalid({ latitude: where.message! });
  const at = input.recorded_at ?? ctx.now;
  const tz = db.shift_codes.find((x) => x.id === emp.shift_code_id)?.timezone;
  // Postgres: record_punch() runs these checks under a per-person lock, so two devices can't both pass (migration 0009).
  const check = checkPunch(db, emp, input.kind, at, ctx.now, isKey, (iso) => formatInstant(iso, tz));
  if (!check.ok) {
    if ("duplicate" in check) return { ...check.duplicate, duplicate: true }; // double tap, retry or a second device: the first punch stands
    if (check.status === 422) throw invalid({ [check.field]: check.message });
    throw conflict(check.message);
  }
  const rec: TimeRecord = {
    id: ctx.repo.newId("tr"), organization_id: ctx.orgId, employee_id: emp.id, shift_code_id: check.shiftCodeId, kind: input.kind,
    recorded_at: at, work_date: check.workDate, source: "device", correction_request_id: null, photo_path: input.photo_path,
    latitude: input.latitude, longitude: input.longitude, accuracy_m: input.accuracy_m, device: input.device ?? (isKey ? `api-key:${ctx.principal.kind === "key" ? ctx.principal.key.prefix : ""}` : null),
    geofence: where.status, distance_m: where.distance_m, face: initialFace(db, emp), face_score: null,
    review: null, review_note: null, reviewed_by: null, reviewed_at: null,
  };
  // The face check never holds up the punch: a mismatch, or no answer, is flagged for a person to look at.
  if (rec.face === "review") {
    const score = await compareFace(emp.face_reference_path!, input.photo_path);
    if (score !== null) { rec.face = fromScore(score, settingsOf(db).face_threshold); rec.face_score = +score.toFixed(1); }
  }
  const saved = await ctx.repo.insert("time_records", rec);
  const notice = check.unclosed ? missingOutNotice(db, emp, check.unclosed, ctx.now, ctx.repo.newId("ntf"), ctx.orgId, formatDate) : null;
  if (notice) await ctx.repo.upsert("notifications", [notice]);
  return { ...saved, unclosed_work_date: check.unclosed, location_message: where.message };
}

async function compareFace(referencePath: string, photoPath: string): Promise<number | null> {
  const matcher = faceMatcher();
  if (!matcher) return null;
  const [ref, photo] = await Promise.all([fileStore().read(TIME_PHOTOS_BUCKET, referencePath), fileStore().read(TIME_PHOTOS_BUCKET, photoPath)]);
  if (!ref || !photo) return null;
  return matcher.compare(ref, photo);
}

// ---- Reviewing flagged punches ---------------------------------------------------------------

export const ReviewQuery = listQuery.extend({ status: z.enum(["open", "reviewed", "all"]).default("open"), from: isoDate.optional(), to: isoDate.optional() });
/** Punches flagged for where they were recorded or the face check, that the caller may review. */
export async function listFlagged(ctx: Ctx, query: unknown) {
  requireScope(ctx, "requests:read");
  const q = parse(ReviewQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const me = ctx.principal.kind === "user" ? ctx.principal.employee : null;
  const rows = db.time_records
    .filter((r) => r.source === "device" && anyFlag(r) && (!q.from || r.work_date >= q.from) && (!q.to || r.work_date <= q.to))
    .filter((r) => (q.status === "open" ? !r.review : q.status === "reviewed" ? !!r.review : true))
    .filter((r) => (me ? canReview(db, me, r.employee_id) : true))
    .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  return paginate(rows.map((r) => ({ ...r, flags: anyFlagText(r) })), q);
}
const anyFlagText = (r: TimeRecord) => flagsOf({ ...r, review: null });

export const ReviewBody = z.object({ review: z.enum(["ok", "problem"]), note: z.string().trim().max(500).nullable().default(null) }).strict();
/** Marks a flagged punch as fine or a problem. The punch itself stays: fixing time is a correction. */
export async function reviewPunch(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "requests:write");
  const x = parse(ReviewBody, body);
  if (ctx.principal.kind !== "user") throw forbidden("A person reviews punches, not an API key.");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const rec = db.time_records.find((r) => r.id === id);
  if (!rec) throw notFound("Time record");
  if (!canReview(db, ctx.principal.employee, rec.employee_id)) throw forbidden(rec.employee_id === ctx.principal.employee.id ? "Someone else reviews your own punches." : "Their manager, admin or HR reviews these punches.");
  if (!anyFlag(rec)) throw conflict("This punch isn't flagged.");
  if (x.review === "problem" && !x.note) throw invalid({ note: "Say what's wrong, so the follow-up has it." });
  const [row] = await ctx.repo.update("time_records", "id", id, { review: x.review, review_note: x.note, reviewed_by: ctx.principal.employee.id, reviewed_at: ctx.now });
  return row;
}

// ---- Face matching: consent and the reference photo ------------------------------------------

export const ConsentBody = z.object({ consent: z.boolean() }).strict();
/** The person agrees to face matching on their time photos, or withdraws. Withdrawing removes the reference photo. */
export async function setFaceConsent(ctx: Ctx, body: unknown) {
  const me = selfId(ctx);
  if (!me) throw forbidden("Only the person can agree to face matching.");
  const { consent } = parse(ConsentBody, body);
  const [row] = await ctx.repo.update("employees", "id", me, consent ? { face_consent_at: ctx.now } : { face_consent_at: null, face_reference_path: null });
  return { face_consent_at: row.face_consent_at ?? null, face_reference_path: row.face_reference_path ?? null };
}

export const ReferenceBody = z.object({ time_record_id: z.string().nullable() }).strict();
/** HR picks one of the person's own punch photos as their reference, or clears it. Never their own. */
export async function setFaceReference(ctx: Ctx, employeeId: string, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const { time_record_id } = parse(ReferenceBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const emp = db.employees.find((e) => e.id === employeeId);
  if (!emp) throw notFound("Employee");
  if (ctx.principal.kind === "user" && ctx.principal.employee.id === employeeId) throw forbidden("Someone else in HR sets your reference photo.");
  if (time_record_id === null) {
    await ctx.repo.update("employees", "id", employeeId, { face_reference_path: null });
    return { face_reference_path: null };
  }
  if (!emp.face_consent_at) throw conflict("They haven't agreed to face matching. They can turn it on from My time.");
  const rec = db.time_records.find((r) => r.id === time_record_id && r.employee_id === employeeId);
  if (!rec || !rec.photo_path) throw invalid({ time_record_id: "Pick one of their own punch photos." });
  await ctx.repo.update("employees", "id", employeeId, { face_reference_path: rec.photo_path });
  return { face_reference_path: rec.photo_path };
}

/** A link to someone's reference photo, for whoever may review their punches. */
export async function referenceUrl(ctx: Ctx, employeeId: string) {
  requireScope(ctx, "requests:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const emp = db.employees.find((e) => e.id === employeeId);
  const me = ctx.principal.kind === "user" ? ctx.principal.employee : null;
  if (!emp || (me && me.id !== employeeId && !canReview(db, me, employeeId))) throw notFound("Employee");
  if (!emp.face_reference_path || !emp.face_reference_path.startsWith(`${ctx.orgId}/${emp.id}/`)) throw notFound("Reference photo");
  return { url: await fileStore().downloadUrl(TIME_PHOTOS_BUCKET, emp.face_reference_path, null), expires_in: DOWNLOAD_URL_SECONDS };
}

// ---- Privacy: deleting time photos after the retention period (docs/privacy.md) ---------------

/**
 * Deletes time photos past the company's retention period, from storage and from their records. The time, position
 * and flags stay. Kept: face reference photos, flagged punches not yet reviewed, and days with a correction pending.
 */
export async function purgeTimePhotos(ctx: Ctx) {
  requirePrivileged(ctx, "employees:write");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const due = photosToPurge(db, ctx.now.slice(0, 10)).filter((r) => r.photo_path!.startsWith(`${ctx.orgId}/`));
  if (!due.length) return { deleted: 0 };
  await fileStore().remove(TIME_PHOTOS_BUCKET, due.map((r) => r.photo_path!));
  for (const r of due) await ctx.repo.update("time_records", "id", r.id, { photo_path: null, photo_purged_at: ctx.now });
  return { deleted: due.length };
}

// ---- Settings ----------------------------------------------------------------------------------

export async function getTimekeeping(ctx: Ctx) {
  return settingsOf(await ctx.repo.snapshot(ctx.orgId));
}
export const TimekeepingBody = z.object({
  geofence_mode: z.enum(["off", "flag", "block"]),
  default_radius_m: z.number().int().min(RADIUS_LIMITS.min).max(RADIUS_LIMITS.max),
  max_accuracy_m: z.number().int().min(ACCURACY_LIMITS.min).max(ACCURACY_LIMITS.max),
  face_match: z.enum(["off", "on"]),
  face_threshold: z.number().min(50).max(99.9),
  photo_retention_days: z.number().int().min(PHOTO_RETENTION.min, `At least ${PHOTO_RETENTION.min} days, to settle time disputes.`).max(PHOTO_RETENTION.max, `At most ${PHOTO_RETENTION.max.toLocaleString("en-US")} days.`),
}).partial().strict();
export async function putTimekeeping(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const patch = parse(TimekeepingBody, body);
  return ctx.repo.putSettings(ctx.orgId, "timekeeping_settings", patch);
}
