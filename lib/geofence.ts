// Where time was recorded, against the person's office (docs/geofence-and-face.md).
// Every punch already carries GPS. This checks it against the branch's position and radius, so a time in from
// home or another city is flagged for review, or refused when the company chooses that.

import type { Database, Employee, GeofenceStatus, Location, TimekeepingSettings } from "./types";

export const DEFAULT_TIMEKEEPING: TimekeepingSettings = { geofence_mode: "flag", default_radius_m: 150, max_accuracy_m: 100, face_match: "off", face_threshold: 90, photo_retention_days: 180 };
export const RADIUS_LIMITS = { min: 25, max: 5000 };
export const ACCURACY_LIMITS = { min: 10, max: 1000 };

const R = 6_371_000; // mean Earth radius, metres
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres (haversine). Accurate to well under a metre at office scale. */
export function distanceM(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const dLat = rad(b.latitude - a.latitude), dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const hasSite = (l: Pick<Location, "latitude" | "longitude"> | undefined): l is Location & { latitude: number; longitude: number } =>
  !!l && typeof l.latitude === "number" && typeof l.longitude === "number";

export const settingsOf = (db: Pick<Database, "timekeeping_settings">): TimekeepingSettings => ({ ...DEFAULT_TIMEKEEPING, ...(db.timekeeping_settings ?? {}) });

export interface LocationCheck {
  status: GeofenceStatus;
  distance_m: number | null;
  site: Location | undefined;
  radius_m: number;
  /** Refused: the company blocks punches outside the office and this one is clearly outside. */
  blocked: boolean;
  /** What to tell the person, or null when there's nothing to say. */
  message: string | null;
}

const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km` : `${Math.round(m / 10) * 10} m`);
export const distanceText = km;

/**
 * Checks a position against the person's office. Inside when the distance, less the GPS uncertainty (up to the
 * radius itself), is within the radius: a phone indoors often reports 30 to 60 metres off. A fix too vague to
 * place anyone is "weak_signal": flagged, never blocked, because refusing would punish a bad phone, not a person.
 */
export function checkLocation(db: Pick<Database, "locations" | "timekeeping_settings">, emp: Pick<Employee, "location_id" | "punch_anywhere">, pos: { latitude: number; longitude: number; accuracy_m: number | null }): LocationCheck {
  const s = settingsOf(db);
  const site = db.locations.find((l) => l.id === emp.location_id);
  const radius = site?.geofence_radius_m ?? s.default_radius_m;
  const base = { site, radius_m: radius, blocked: false, message: null };
  if (s.geofence_mode === "off" || emp.punch_anywhere || site?.is_remote) return { ...base, status: "anywhere", distance_m: hasSite(site) ? Math.round(distanceM(site, pos)) : null };
  if (!hasSite(site)) return { ...base, status: "no_site", distance_m: null };
  const d = Math.round(distanceM(site, pos));
  const acc = pos.accuracy_m ?? s.max_accuracy_m + 1;
  if (d - Math.min(acc, radius) <= radius) return { ...base, status: "inside", distance_m: d };
  if (acc > s.max_accuracy_m) {
    return { ...base, status: "weak_signal", distance_m: d, message: `Your GPS is only accurate to about ${km(acc)}, so we can’t tell if you’re at the ${site.name} office. Your time is recorded and flagged for a quick check.` };
  }
  const blocked = s.geofence_mode === "block";
  return {
    ...base, status: "outside", distance_m: d, blocked,
    message: blocked
      ? `You’re about ${km(d)} from the ${site.name} office. Record your time there, or file a time correction with the reason.`
      : `You’re about ${km(d)} from the ${site.name} office. Your time is recorded and flagged for your manager or HR to check.`,
  };
}

export const GEOFENCE_LABEL: Record<GeofenceStatus, string> = {
  inside: "At the office", outside: "Outside the office", weak_signal: "Weak GPS", anywhere: "Anywhere allowed", no_site: "Office not set",
};

/** Punches someone should look at: outside the office or too vague to tell. */
export const locationFlagged = (s: GeofenceStatus | null | undefined) => s === "outside" || s === "weak_signal";
