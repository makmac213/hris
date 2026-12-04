// The privacy notice each company shows its people, and how long time photos are kept (Data Privacy Act, RA 10173;
// docs/privacy.md). Sec. 16 gives every person the right to be told, before or when their data is collected, what is
// collected, why, who receives it and how long it's kept. Pure functions shared by the web app and the API.

import type { Database, TimeRecord } from "./types";
import { addDays } from "./format";
import { settingsOf } from "./geofence";

export const PHOTO_RETENTION = { default: 180, min: 30, max: 1095 } as const;

export const photoRetentionDays = (db: Pick<Database, "timekeeping_settings">) => settingsOf(db).photo_retention_days ?? PHOTO_RETENTION.default;

export interface NoticeRow { what: string; why: string; kept: string }
export interface PrivacyNotice {
  controller: string;
  dpo: { name: string | null; email: string | null };
  rows: NoticeRow[];
  recipients: string[];
  processors: string[];
  rights: string[];
  notes: string | null;
}

/** The notice as it applies to this company's settings today. */
export function privacyNotice(db: Pick<Database, "organization" | "timekeeping_settings">): PrivacyNotice {
  const org = db.organization;
  const t = settingsOf(db);
  const photoDays = photoRetentionDays(db);
  const rows: NoticeRow[] = [
    { what: "Your name, contact details, job, department, branch and manager", why: "To employ you and run the company's directory and org chart", kept: "While you work here, then with your 201 file" },
    { what: "Government numbers (TIN, SSS, PhilHealth, Pag-IBIG), bank account, pay and tax", why: "To pay you and to remit contributions and taxes, as the law requires", kept: "At least 3 years after the last entry (Labor Code), longer where the BIR requires" },
    { what: "Time in and time out, with the date and time", why: "To pay you for the time you work", kept: "At least 3 years, with payroll" },
    {
      what: "A live photo and your GPS position at each time in and time out",
      why: `Proof that the time was recorded by you${t.geofence_mode === "off" ? "" : ", and whether you were at your office"}`,
      kept: `Photos: ${photoDays} days, then deleted. The position stays with the time record`,
    },
    ...(t.face_match === "on" ? [{ what: "A comparison of each time photo with a reference photo of your face", why: "To check the time was recorded by you. Only if you agree on My time; you can withdraw", kept: "The reference photo until you withdraw; scores with the time record" }] : []),
    { what: "Leave, medical certificates, dependents and benefit claims", why: "To grant leave and benefits the law and the company give you", kept: "While you work here, then with your 201 file" },
    { what: "Performance reviews, discipline cases and documents in your 201 file", why: "To manage your employment fairly, with due process", kept: "While you work here, then with your 201 file" },
  ];
  return {
    controller: org.legal_name || org.name,
    dpo: { name: org.dpo_name ?? null, email: org.dpo_email ?? null },
    rows,
    recipients: ["SSS, PhilHealth and Pag-IBIG, for contributions and loans", "The BIR, for withholding tax", "The company's bank, to pay you", "DOLE, for reports the law requires"],
    processors: [
      "PinoyHRIS, which runs this app for the company",
      "Supabase (database and file storage, Singapore) and Vercel (hosting), which PinoyHRIS uses",
      ...(t.face_match === "on" ? ["Amazon Web Services (face comparison, Singapore). Photos are compared and not kept"] : []),
    ],
    rights: [
      "Be told how your data is used (this notice)",
      "See your data, and get a copy",
      "Have wrong or incomplete data corrected",
      "Object to processing that isn't required by law or your employment, and withdraw consent you gave",
      "Have data deleted when it's no longer needed, except what the law requires the company to keep",
      "Complain to the National Privacy Commission (privacy.gov.ph)",
    ],
    notes: org.privacy_notes?.trim() || null,
  };
}

/** Has this person acknowledged the notice? */
export const needsAcknowledgement = (e: { privacy_ack_at?: string | null }) => !e.privacy_ack_at;

/**
 * Time records whose photo is past the retention period and can be deleted. Kept regardless: a face reference photo,
 * a punch flagged and not yet reviewed, and any record with a correction still pending for that day.
 */
export function photosToPurge(db: Pick<Database, "time_records" | "employees" | "correction_requests" | "timekeeping_settings">, today: string): TimeRecord[] {
  const cutoff = addDays(today, -photoRetentionDays(db));
  const references = new Set(db.employees.map((e) => e.face_reference_path).filter(Boolean));
  const pending = new Set(db.correction_requests.filter((c) => c.status === "pending").map((c) => `${c.employee_id}|${c.work_date}`));
  return db.time_records.filter((r) =>
    r.source === "device" && !!r.photo_path && !r.photo_purged_at && r.work_date < cutoff
    && !references.has(r.photo_path)
    && !(((r.geofence === "outside" || r.geofence === "weak_signal") || r.face === "mismatch" || r.face === "review") && !r.review)
    && !pending.has(`${r.employee_id}|${r.work_date}`));
}
