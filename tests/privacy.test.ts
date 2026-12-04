// Privacy notice, acknowledgement and time photo retention (Data Privacy Act; docs/privacy.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ORG_ID, seed, SEED_NOW } from "@/lib/mock-data";
import { PHOTO_RETENTION, needsAcknowledgement, photoRetentionDays, photosToPurge, privacyNotice } from "@/lib/privacy";
import type { Database, TimeRecord, TimekeepingSettings } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import { MemoryRepository } from "@/lib/server/repo/memory";
import { fileStore, putMemoryObject, TIME_PHOTOS_BUCKET } from "@/lib/server/storage";

const withSettings = (s: Partial<TimekeepingSettings>, db: Database = seed): Database => ({ ...db, timekeeping_settings: { ...db.timekeeping_settings, ...s } });
const base: TimeRecord = { ...seed.time_records.find((r) => r.source === "device")!, employee_id: "e34" };
const old = (id: string, patch: Partial<TimeRecord> = {}): TimeRecord => ({ ...base, id, work_date: "2026-03-02", photo_path: `${ORG_ID}/e34/${id}`, geofence: "inside", face: "off", review: null, ...patch });

// ---- The notice ------------------------------------------------------------------------------

test("notice: lists time photos and GPS with the retention period; the face row only when matching is on", () => {
  const off = privacyNotice(withSettings({ face_match: "off", photo_retention_days: 90 }));
  const photoRow = off.rows.find((r) => /photo and your GPS/.test(r.what))!;
  assert.match(photoRow.kept, /90 days, then deleted/);
  assert.ok(!off.rows.some((r) => /reference photo of your face/.test(r.what)));
  assert.ok(!off.processors.some((p) => /Amazon/.test(p)));
  const on = privacyNotice(withSettings({ face_match: "on" }));
  assert.ok(on.rows.some((r) => /reference photo of your face/.test(r.what)));
  assert.ok(on.processors.some((p) => /Amazon/.test(p)));
  assert.ok(on.rights.some((r) => /National Privacy Commission/.test(r)));
  assert.equal(on.controller, seed.organization.legal_name || seed.organization.name);
});

test("notice: the DPO and the company's notes come from the organization", () => {
  const db = { ...seed, organization: { ...seed.organization, dpo_name: "Ana Reyes", dpo_email: "dpo@example.ph", privacy_notes: "  CCTV covers the lobby.  " } };
  const n = privacyNotice(db);
  assert.deepEqual(n.dpo, { name: "Ana Reyes", email: "dpo@example.ph" });
  assert.equal(n.notes, "CCTV covers the lobby.");
  assert.equal(privacyNotice(seed).notes, null);
});

test("acknowledgement: needed until recorded", () => {
  assert.equal(needsAcknowledgement({ privacy_ack_at: null }), true);
  assert.equal(needsAcknowledgement({}), true);
  assert.equal(needsAcknowledgement({ privacy_ack_at: SEED_NOW }), false);
});

// ---- Retention -----------------------------------------------------------------------------

test("retention: 180 days by default, the company's setting otherwise", () => {
  assert.equal(photoRetentionDays({ timekeeping_settings: undefined as never }), PHOTO_RETENTION.default);
  assert.equal(photoRetentionDays(withSettings({ photo_retention_days: 60 })), 60);
});

test("purge: only photos past the period, and never reference photos, unreviewed flags or pending corrections", () => {
  const db: Database = {
    ...seed,
    employees: seed.employees.map((e) => (e.id === "e34" ? { ...e, face_consent_at: SEED_NOW, face_reference_path: `${ORG_ID}/e34/ref` } : e)),
    time_records: [
      old("due"),
      old("recent", { work_date: "2026-11-02" }),
      old("ref", { photo_path: `${ORG_ID}/e34/ref` }),
      old("flagged", { geofence: "outside" }),
      old("flagged-ok", { geofence: "outside", review: "ok", reviewed_by: "e10", reviewed_at: SEED_NOW }),
      old("face", { face: "mismatch" }),
      old("pending", { work_date: "2026-03-03" }),
      old("gone", { photo_path: null, photo_purged_at: SEED_NOW }),
      old("correction", { source: "correction", photo_path: null }),
    ],
    correction_requests: [{ ...seed.correction_requests[0], employee_id: "e34", work_date: "2026-03-03", status: "pending" }],
  };
  const ids = photosToPurge(db, "2026-11-27").map((r) => r.id).sort();
  assert.deepEqual(ids, ["due", "flagged-ok"]);
  // A longer period keeps them all.
  assert.deepEqual(photosToPurge(withSettings({ photo_retention_days: 365 }, db), "2026-11-27"), []);
});

// ---- API ------------------------------------------------------------------------------------

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
beforeEach(() => { resetMemoryRepo(); });
async function call(method: string, path: string, as: string, body?: unknown) {
  const headers: Record<string, string> = { authorization: `Bearer dev:${as}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: everyone reads the notice, and acknowledges it once", async () => {
  const n = await call("GET", "/privacy-notice", "e34");
  assert.equal(n.status, 200, JSON.stringify(n.body));
  assert.equal(n.body.acknowledged_at, null);
  assert.ok(n.body.rows.length >= 5);
  const ack = await call("PUT", "/me/privacy-ack", "e34");
  assert.equal(ack.status, 200);
  assert.equal(ack.body.privacy_ack_at, SEED_NOW);
  assert.equal((await call("GET", "/privacy-notice", "e34")).body.acknowledged_at, SEED_NOW);
  assert.equal((await call("PUT", "/me/privacy-ack", "e34")).body.privacy_ack_at, SEED_NOW, "unchanged the second time");
});

test("API: admin sets the DPO; others can't", async () => {
  assert.equal((await call("PATCH", "/organization", "e34", { dpo_name: "Ana Reyes" })).status, 403);
  const admin = seed.employees.find((e) => e.role === "admin")!.id;
  const r = await call("PATCH", "/organization", admin, { dpo_name: "Ana Reyes", dpo_email: "dpo@example.ph" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call("PATCH", "/organization", admin, { dpo_email: "not an email" })).status, 422);
  assert.deepEqual((await call("GET", "/privacy-notice", "e34")).body.dpo, { name: "Ana Reyes", email: "dpo@example.ph" });
});

test("API: retention is 30 to 1,095 days", async () => {
  assert.equal((await call("PATCH", "/timekeeping-settings", "e10", { photo_retention_days: 10 })).status, 422);
  const ok = await call("PATCH", "/timekeeping-settings", "e10", { photo_retention_days: 90 });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.photo_retention_days, 90);
});

test("API: purging deletes old photos from storage and the record keeps its time and position", async () => {
  const db: Database = { ...seed, time_records: [...seed.time_records, old("tp-old"), old("tp-flag", { geofence: "outside" })] };
  resetMemoryRepo(new MemoryRepository(db));
  for (const id of ["tp-old", "tp-flag"]) putMemoryObject(TIME_PHOTOS_BUCKET, `${ORG_ID}/e34/${id}`, JPEG);
  assert.equal((await call("POST", "/time-records/purge-photos", "e34")).status, 403);
  const r = await call("POST", "/time-records/purge-photos", "e10");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.deleted, 1, "mock photos outside the company's folder and the flagged punch are left");
  assert.equal(await fileStore().inspect(TIME_PHOTOS_BUCKET, `${ORG_ID}/e34/tp-old`), null);
  assert.ok(await fileStore().inspect(TIME_PHOTOS_BUCKET, `${ORG_ID}/e34/tp-flag`));
  const list = await call("GET", "/time-records?employee_id=e34&from=2026-03-02&to=2026-03-02", "e10");
  const rec = list.body.data.find((x: TimeRecord) => x.id === "tp-old");
  assert.equal(rec.photo_path, null);
  assert.equal(rec.photo_purged_at, SEED_NOW);
  assert.equal(rec.latitude, base.latitude);
  const photo = await call("GET", "/time-records/tp-old/photo", "e10");
  assert.equal(photo.status, 404);
  assert.match(photo.body.error?.message ?? JSON.stringify(photo.body), /deleted on/);
  assert.equal((await call("POST", "/time-records/purge-photos", "e10")).body.deleted, 0, "nothing left to delete");
});
