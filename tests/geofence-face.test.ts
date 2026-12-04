// Office geofences, face matching on time photos and the review of flagged punches (docs/geofence-and-face.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ORG_ID, seed, SEED_NOW } from "@/lib/mock-data";
import { checkLocation, distanceM } from "@/lib/geofence";
import { canReview, flagsOf, fromScore, initialFace, needsReview } from "@/lib/face";
import { computePayslip } from "@/lib/payroll";
import { visibleTo } from "@/lib/visibility";
import type { Database, Employee, TimekeepingSettings } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import { generateApiKey } from "@/lib/server/auth";
import { putMemoryObject, TIME_PHOTOS_BUCKET } from "@/lib/server/storage";
import { rekognition, setFaceMatcher, signV4 } from "@/lib/server/face";

const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const MNL = { latitude: 14.5547, longitude: 121.0244 };
const withSettings = (s: Partial<TimekeepingSettings>): Database => ({ ...seed, timekeeping_settings: { ...seed.timekeeping_settings, ...s } });

// ---- Distance and the geofence ------------------------------------------------------------

test("distance: Manila to Cebu is about 570 km; a block away is about 100 m", () => {
  const d = distanceM(MNL, { latitude: 10.3181, longitude: 123.905 });
  assert.ok(d > 560_000 && d < 580_000, String(d));
  const near = distanceM(MNL, { latitude: 14.5556, longitude: 121.0244 });
  assert.ok(near > 95 && near < 105, String(near));
});

test("geofence: inside, outside, a weak fix, and the GPS margin", () => {
  const e = emp("e13"); // Manila, radius 150
  assert.equal(checkLocation(seed, e, { ...MNL, accuracy_m: 10 }).status, "inside");
  // 250 m away with a 120 m fix: could be at the door, so inside.
  assert.equal(checkLocation(seed, e, { latitude: 14.55695, longitude: 121.0244, accuracy_m: 120 }).status, "inside");
  const far = checkLocation(seed, e, { latitude: 14.5764, longitude: 121.0851, accuracy_m: 12 });
  assert.equal(far.status, "outside");
  assert.equal(far.blocked, false, "flag mode records it");
  assert.match(far.message!, /km from the Manila office/);
  const weak = checkLocation(seed, e, { latitude: 14.5764, longitude: 121.0851, accuracy_m: 400 });
  assert.equal(weak.status, "weak_signal");
});

test("geofence: blocking refuses clear misses only; anywhere and remote are never checked", () => {
  const db = withSettings({ geofence_mode: "block" });
  const away = { latitude: 14.5764, longitude: 121.0851 };
  assert.equal(checkLocation(db, emp("e13"), { ...away, accuracy_m: 12 }).blocked, true);
  assert.equal(checkLocation(db, emp("e13"), { ...away, accuracy_m: 500 }).blocked, false, "a weak fix is flagged, not refused");
  assert.equal(checkLocation(db, { ...emp("e13"), punch_anywhere: true }, { ...away, accuracy_m: 12 }).status, "anywhere");
  assert.equal(checkLocation(db, emp("e07"), { ...away, accuracy_m: 12 }).status, "anywhere", "Remote branch");
  assert.equal(checkLocation(withSettings({ geofence_mode: "off" }), emp("e13"), { ...away, accuracy_m: 12 }).status, "anywhere");
  assert.equal(checkLocation(seed, emp("e01"), { ...away, accuracy_m: 12 }).status, "no_site", "San Francisco has no position set");
});

// ---- Face ---------------------------------------------------------------------------------

test("face: off, no consent, no reference, or waiting for the matcher", () => {
  const e = emp("e42");
  assert.equal(initialFace(withSettings({ face_match: "off" }), e), "off");
  assert.equal(initialFace(seed, emp("e10")), "no_consent");
  assert.equal(initialFace(seed, { ...e, face_reference_path: null }), "no_reference");
  assert.equal(initialFace(seed, e), "review");
  assert.equal(fromScore(91, 90), "match");
  assert.equal(fromScore(89.9, 90), "mismatch");
});

test("flags: outside, weak GPS, a mismatch or no answer; reviewed punches drop off", () => {
  const recs = seed.time_records;
  const paul = recs.find((r) => r.employee_id === "e43" && r.geofence === "outside")!;
  assert.deepEqual(flagsOf(paul), ["Outside the office"]);
  assert.ok(recs.some((r) => r.employee_id === "e46" && r.geofence === "weak_signal"));
  assert.ok(recs.some((r) => r.employee_id === "e42" && r.face === "mismatch"));
  const carlo = recs.find((r) => r.employee_id === "e13" && r.review === "ok")!;
  assert.equal(carlo.geofence, "outside");
  assert.equal(needsReview(carlo), false);
  assert.ok(recs.filter((r) => r.geofence === "inside").length > 100, "ordinary punches are at the office");
});

test("reviewers: admin and HR, and managers for their reports; never your own", () => {
  assert.ok(canReview(seed, emp("e10"), "e43"));
  assert.ok(canReview(seed, emp("e41"), "e43"), "Paul reports to Angelica");
  assert.equal(canReview(seed, emp("e45"), "e43"), false);
  assert.equal(canReview(seed, emp("e10"), "e10"), false);
});

test("a punch noted as a problem flags the payslip", () => {
  const period = seed.payroll_periods.find((p) => p.status === "open")!;
  const r = seed.time_records.find((x) => x.employee_id === "e43" && x.geofence === "outside")!;
  const db: Database = { ...seed, time_records: seed.time_records.map((x) => (x.id === r.id ? { ...x, review: "problem", review_note: "x", reviewed_by: "e41", reviewed_at: SEED_NOW } : x)) };
  const slip = computePayslip(db, db.employees.find((e) => e.id === "e43")!, period, SEED_NOW)!;
  assert.ok(slip.flags.some((f) => /punch review/.test(f)));
});

test("the reference photo and consent stay private to the person and HR", () => {
  const seen = (by: string) => visibleTo(seed, emp(by), SEED_NOW).employees.find((e) => e.id === "e42") as Employee;
  assert.equal(seen("e43").face_reference_path, null);
  assert.equal(seen("e42").face_reference_path, "mock:e42");
  assert.equal(seen("e10").face_reference_path, "mock:e42");
});

// ---- AWS Signature Version 4 and the matcher ---------------------------------------------------

test("SigV4 matches the AWS test suite (get-vanilla)", () => {
  const h = signV4({
    method: "GET", host: "example.amazonaws.com", path: "/", headers: {}, body: "", region: "us-east-1", service: "service",
    accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", amzDate: "20150830T123600Z",
  });
  assert.equal(h.authorization, "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31");
});

test("Rekognition: sends CompareFaces and reads the best similarity; failures give no answer", async () => {
  const env = { AWS_REGION: "ap-southeast-1", AWS_ACCESS_KEY_ID: "AKID", AWS_SECRET_ACCESS_KEY: "secret" };
  let sent: { url: string; init: RequestInit } | null = null;
  const ok = rekognition(env, (async (url: string, init: RequestInit) => { sent = { url, init }; return new Response(JSON.stringify({ FaceMatches: [{ Similarity: 97.25 }, { Similarity: 12 }] })); }) as unknown as typeof fetch)!;
  assert.equal(await ok.compare(new Uint8Array([1]), new Uint8Array([2])), 97.25);
  assert.equal(sent!.url, "https://rekognition.ap-southeast-1.amazonaws.com/");
  const headers = sent!.init.headers as Record<string, string>;
  assert.equal(headers["x-amz-target"], "RekognitionService.CompareFaces");
  assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/ap-southeast-1\/rekognition\/aws4_request/);
  const noFace = rekognition(env, (async () => new Response(JSON.stringify({ FaceMatches: [] }))) as unknown as typeof fetch)!;
  assert.equal(await noFace.compare(new Uint8Array([1]), new Uint8Array([2])), 0);
  const down = rekognition(env, (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch)!;
  assert.equal(await down.compare(new Uint8Array([1]), new Uint8Array([2])), null);
  assert.equal(rekognition({}), null, "not configured");
});

// ---- API ------------------------------------------------------------------------------------

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const photo = (employeeId: string, id: string) => { const p = `${ORG_ID}/${employeeId}/${id}`; putMemoryObject(TIME_PHOTOS_BUCKET, p, JPEG); return p; };
let repo = resetMemoryRepo();
beforeEach(() => { repo = resetMemoryRepo(); setFaceMatcher(undefined); });
async function call(method: string, path: string, as: string | { token: string }, body?: unknown) {
  const headers: Record<string, string> = { authorization: typeof as === "string" ? `Bearer dev:${as}` : `Bearer ${as.token}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => SEED_NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: a punch away from the office is flagged, or refused when the company blocks", async () => {
  const away = { kind: "clock_in", latitude: 14.5764, longitude: 121.0851, accuracy_m: 10 };
  const flagged = await call("POST", "/time-records", "e34", { ...away, photo_path: photo("e34", "tp-a") });
  assert.equal(flagged.status, 201, JSON.stringify(flagged.body));
  assert.equal(flagged.body.geofence, "outside");
  assert.ok(flagged.body.distance_m > 5000);
  assert.match(flagged.body.location_message, /flagged/);
  assert.equal((await call("PATCH", "/timekeeping-settings", "e10", { geofence_mode: "block" })).status, 200);
  assert.equal((await call("PATCH", "/timekeeping-settings", "e40", { geofence_mode: "off" })).status, 403);
  const refused = await call("POST", "/time-records", "e32", { ...away, photo_path: photo("e32", "tp-b") });
  assert.equal(refused.status, 422);
  assert.match(refused.body.error.details.latitude, /Record your time there/);
  const atOffice = await call("POST", "/time-records", "e32", { ...away, latitude: 14.5548, longitude: 121.0245, photo_path: photo("e32", "tp-c") });
  assert.equal(atOffice.body.geofence, "inside");
});

test("API: the face matcher scores the punch; with no matcher it waits for a person", async () => {
  const device = (() => { const { key, row } = generateApiKey(ORG_ID, "Kiosk", ["time:write"], SEED_NOW); repo.addApiKey(row); return key; })();
  const earlier = new Date(Date.parse(SEED_NOW) - 30 * 60000).toISOString();
  const first = await call("POST", "/time-records", { token: device }, { kind: "clock_in", employee_id: "e42", recorded_at: earlier, latitude: 14.5547, longitude: 121.0244, accuracy_m: 8, photo_path: photo("e42", "tp-ref") });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.face, "review", "no matcher configured: a person compares");
  assert.equal((await call("PUT", "/employees/e42/face-reference", "e42", { time_record_id: first.body.id })).status, 403, "not your own");
  const ref = await call("PUT", "/employees/e42/face-reference", "e10", { time_record_id: first.body.id });
  assert.equal(ref.body.face_reference_path, first.body.photo_path);
  setFaceMatcher({ name: "fake", compare: async () => 42 });
  const out = await call("POST", "/time-records", { token: device }, { kind: "clock_out", employee_id: "e42", recorded_at: SEED_NOW, latitude: 14.5547, longitude: 121.0244, accuracy_m: 8, photo_path: photo("e42", "tp-2") });
  assert.equal(out.body.face, "mismatch");
  assert.equal(out.body.face_score, 42);
  assert.equal(out.status, 201, "a mismatch never refuses the punch");
});

test("API: consent is the person's own; withdrawing removes the reference", async () => {
  const off = await call("PUT", "/me/face-consent", "e42", { consent: false });
  assert.equal(off.body.face_consent_at, null);
  assert.equal(off.body.face_reference_path, null);
  const someone = seed.time_records.find((r) => r.employee_id === "e42" && r.photo_path)!;
  assert.equal((await call("PUT", "/employees/e42/face-reference", "e10", { time_record_id: someone.id })).status, 409, "no consent, no reference");
  const on = await call("PUT", "/me/face-consent", "e42", { consent: true });
  assert.ok(on.body.face_consent_at);
});

test("API: reviewing flagged punches", async () => {
  const paul = seed.time_records.find((r) => r.employee_id === "e43" && r.geofence === "outside")!;
  const list = await call("GET", "/time-records/flagged", "e41");
  assert.ok(list.body.data.some((r: { id: string }) => r.id === paul.id), "his manager sees it");
  assert.equal((await call("GET", "/time-records/flagged", "e45")).body.data.some((r: { id: string }) => r.id === paul.id), false);
  assert.equal((await call("POST", `/time-records/${paul.id}/review`, "e43", { review: "ok" })).status, 403);
  assert.equal((await call("POST", `/time-records/${paul.id}/review`, "e41", { review: "problem" })).status, 422, "a problem needs a note");
  const done = await call("POST", `/time-records/${paul.id}/review`, "e41", { review: "ok", note: "Client visit in Pasig." });
  assert.equal(done.body.review, "ok");
  assert.equal(done.body.reviewed_by, "e41");
  assert.equal((await call("GET", "/time-records/flagged", "e41")).body.data.some((r: { id: string }) => r.id === paul.id), false, "off the open list");
  const ordinary = seed.time_records.find((r) => r.geofence === "inside" && r.face === "match" && r.employee_id === "e43")!;
  assert.equal((await call("POST", `/time-records/${ordinary.id}/review`, "e41", { review: "ok" })).status, 409);
});

test("API: an office position is saved on the branch, both coordinates or neither", async () => {
  assert.equal((await call("PATCH", "/branches/loc-sfo", "e10", { latitude: 37.7897 })).status, 422);
  const ok = await call("PATCH", "/branches/loc-sfo", "e10", { latitude: 37.7897, longitude: -122.3972, geofence_radius_m: 100 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.geofence_radius_m, 100);
});
