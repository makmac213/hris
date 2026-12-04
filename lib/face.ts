// Face checks on time photos (docs/geofence-and-face.md). Opt-in per company, and only for people who agreed:
// a face is personal data under the Data Privacy Act (RA 10173), so it needs a stated purpose and consent.
// Nothing here blocks a punch. A photo that doesn't match is flagged for a person to look at.

import type { Database, Employee, FaceStatus, TimeRecord } from "./types";
import { locationFlagged, settingsOf } from "./geofence";

/** The status a new punch starts with, before any matcher runs. */
export function initialFace(db: Pick<Database, "timekeeping_settings">, emp: Pick<Employee, "face_consent_at" | "face_reference_path">): FaceStatus {
  const s = settingsOf(db);
  if (s.face_match === "off") return "off";
  if (!emp.face_consent_at) return "no_consent";
  if (!emp.face_reference_path) return "no_reference";
  return "review"; // the matcher replaces this with match or mismatch when it answers
}

export const fromScore = (score: number, threshold: number): FaceStatus => (score >= threshold ? "match" : "mismatch");
export const faceFlagged = (s: FaceStatus | null | undefined) => s === "review" || s === "mismatch";

export const FACE_LABEL: Record<FaceStatus, string> = {
  match: "Face matches", mismatch: "Face doesn’t match", review: "Face to check", no_reference: "No reference photo", no_consent: "No consent", off: "Not checked",
};

/** Why a punch needs a look, in plain words, or [] when it doesn't. Reviewed punches don't. */
export function flagsOf(r: Pick<TimeRecord, "geofence" | "face" | "review" | "source">): string[] {
  if (r.source !== "device" || r.review) return [];
  const out: string[] = [];
  if (r.geofence === "outside") out.push("Outside the office");
  if (r.geofence === "weak_signal") out.push("Weak GPS");
  if (r.face === "mismatch") out.push("Face doesn’t match");
  if (r.face === "review") out.push("Face to check");
  return out;
}
export const needsReview = (r: TimeRecord) => flagsOf(r).length > 0;
export const anyFlag = (r: Pick<TimeRecord, "geofence" | "face">) => locationFlagged(r.geofence) || faceFlagged(r.face);

/** Admin and HR review anyone's punches; managers their direct reports'. Never your own. */
export function canReview(db: Pick<Database, "employees">, me: Pick<Employee, "id" | "role">, employeeId: string) {
  if (me.id === employeeId) return false;
  if (me.role === "admin" || me.role === "hr") return true;
  return db.employees.some((e) => e.id === employeeId && e.manager_id === me.id);
}
