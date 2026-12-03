import "server-only";
import { z } from "zod";
import type { Database, Employee, TimeRecord } from "@/lib/types";
import { workDateFor } from "@/lib/schedule";
import { checkPunch, missingOutNotice } from "@/lib/punch";
import { formatInstant } from "@/lib/time";
import { formatDate } from "@/lib/format";
import { type Ctx, canSee, isPrivileged, requireScope, selfId } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isoDate, isoInstant, listQuery, paginate, parse } from "../validate";
import { DOWNLOAD_URL_SECONDS, TIME_PHOTOS_BUCKET, fileStore } from "../storage";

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
  };
  const saved = await ctx.repo.insert("time_records", rec);
  const notice = check.unclosed ? missingOutNotice(db, emp, check.unclosed, ctx.now, ctx.repo.newId("ntf"), ctx.orgId, formatDate) : null;
  if (notice) await ctx.repo.upsert("notifications", [notice]);
  return { ...saved, unclosed_work_date: check.unclosed };
}
