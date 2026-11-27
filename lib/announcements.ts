// Announcements: who they're for, when they show, who read and acknowledged them (docs/saas.md#announcements).

import type { Announcement, AnnouncementAudience, Database, Employee } from "./types";

export interface AnnouncementInput {
  title: string;
  body: string;
  audience: AnnouncementAudience;
  pinned?: boolean;
  requires_ack?: boolean;
  publish_at?: string | null; // now when empty
  expires_on?: string | null;
  draft?: boolean;
}

const isHr = (e: Pick<Employee, "role">) => e.role === "admin" || e.role === "hr";
export const everyone = (a: AnnouncementAudience) => !a.location_ids.length && !a.department_ids.length && !a.client_ids.length;

/** In the audience: each kind chosen must match (branch and department and client), any one within a kind. */
export const inAudience = (a: Pick<Announcement, "audience">, e: Employee) =>
  e.status !== "offboarded" &&
  (!a.audience.location_ids.length || (!!e.location_id && a.audience.location_ids.includes(e.location_id))) &&
  (!a.audience.department_ids.length || (!!e.department_id && a.audience.department_ids.includes(e.department_id))) &&
  (!a.audience.client_ids.length || (!!e.client_id && a.audience.client_ids.includes(e.client_id)));

export const isLive = (a: Announcement, nowIso: string) => !a.draft && a.publish_at <= nowIso && (!a.expires_on || a.expires_on >= nowIso.slice(0, 10));

export type AnnouncementState = "draft" | "scheduled" | "live" | "expired";
export function announcementState(a: Announcement, nowIso: string): AnnouncementState {
  if (a.draft) return "draft";
  if (a.publish_at > nowIso) return "scheduled";
  return a.expires_on && a.expires_on < nowIso.slice(0, 10) ? "expired" : "live";
}

const order = (a: Announcement, b: Announcement) => Number(b.pinned) - Number(a.pinned) || b.publish_at.localeCompare(a.publish_at);

/** What a person sees: live, for them, pinned first, newest first. */
export const feedFor = (db: Database, e: Employee, nowIso: string) => db.announcements.filter((a) => isLive(a, nowIso) && inAudience(a, e)).sort(order);

export const receiptOf = (db: Database, a: Announcement, employeeId: string) => db.announcement_receipts.find((r) => r.announcement_id === a.id && r.employee_id === employeeId);
export const unreadFor = (db: Database, e: Employee, nowIso: string) => feedFor(db, e, nowIso).filter((a) => !receiptOf(db, a, e.id)).length;
export const toAcknowledge = (db: Database, e: Employee, nowIso: string) => feedFor(db, e, nowIso).filter((a) => a.requires_ack && !receiptOf(db, a, e.id)?.acknowledged_at);

/** Everything admin and HR manage, newest first. */
export const allAnnouncements = (db: Database) => [...db.announcements].sort(order);

export function validateAnnouncement(db: Database, v: Pick<Employee, "role">, input: AnnouncementInput, nowIso: string): Record<string, string> {
  if (!isHr(v)) return { body: "Admin and HR post announcements." };
  const e: Record<string, string> = {};
  if ((input.title ?? "").trim().length < 3) e.title = "A short title.";
  else if (input.title.trim().length > 120) e.title = "120 characters or fewer.";
  if ((input.body ?? "").trim().length < 10) e.body_text = "What people need to know.";
  const publish = input.publish_at || nowIso;
  if (Number.isNaN(Date.parse(publish))) e.publish_at = "A date and time.";
  if (input.expires_on && (!/^\d{4}-\d{2}-\d{2}$/.test(input.expires_on) || input.expires_on < publish.slice(0, 10))) e.expires_on = "On or after the day it's published.";
  const { location_ids = [], department_ids = [], client_ids = [] } = input.audience ?? {};
  if (location_ids.some((id) => !db.locations.some((l) => l.id === id)) || department_ids.some((id) => !db.departments.some((d) => d.id === id)) || client_ids.some((id) => !db.clients.some((c) => c.id === id)))
    e.audience = "Choose from the company's branches, departments and clients.";
  else if (!db.employees.some((x) => inAudience({ audience: { location_ids, department_ids, client_ids } }, x))) e.audience = "Nobody is in this audience.";
  return e;
}

export function buildAnnouncement(input: AnnouncementInput, id: string, orgId: string, by: string, nowIso: string): Announcement {
  return {
    id, organization_id: orgId, title: input.title.trim(), body: input.body.trim(), audience: { location_ids: input.audience.location_ids ?? [], department_ids: input.audience.department_ids ?? [], client_ids: input.audience.client_ids ?? [] },
    pinned: !!input.pinned, requires_ack: !!input.requires_ack, publish_at: input.publish_at || nowIso, expires_on: input.expires_on || null, draft: !!input.draft,
    created_by: by, created_at: nowIso, updated_at: nowIso,
  };
}

/** Who it reached: the current audience, and who of them read and acknowledged. */
export function receiptSummary(db: Database, a: Announcement) {
  const audience = db.employees.filter((e) => inAudience(a, e) && e.status !== "onboarding");
  const got = new Map(db.announcement_receipts.filter((r) => r.announcement_id === a.id).map((r) => [r.employee_id, r]));
  const read = audience.filter((e) => got.has(e.id));
  const acked = audience.filter((e) => got.get(e.id)?.acknowledged_at);
  return { audience, read, acked, notRead: audience.filter((e) => !got.has(e.id)), notAcked: a.requires_ack ? audience.filter((e) => !got.get(e.id)?.acknowledged_at) : [] };
}

/** A short description of the audience: "Everyone", or "Manila · Client Operations". */
export function audienceLabel(db: Database, a: AnnouncementAudience): string {
  if (everyone(a)) return "Everyone";
  return [
    ...a.location_ids.map((id) => db.locations.find((l) => l.id === id)?.name ?? id),
    ...a.department_ids.map((id) => db.departments.find((d) => d.id === id)?.name ?? id),
    ...a.client_ids.map((id) => db.clients.find((c) => c.id === id)?.name ?? id),
  ].join(" · ");
}
