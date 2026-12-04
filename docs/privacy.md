# Privacy notice and time photo retention

Fixes finding H3 of the [Philippine labor compliance review](ph-labor-compliance-review.md#h3-no-privacy-notice-where-personal-data-is-collected).

The Data Privacy Act (RA 10173) Sec. 16 gives every person the right to be told, **before or when** their data is collected, what is collected, why, who receives it and how long it's kept. Sec. 11 says personal data is kept only as long as its purpose needs. Each company using PinoyHRIS is the personal information controller for its people; PinoyHRIS is its processor. This is not legal advice: each company should have its own counsel or DPO review the notice.

## What people see

| Where | What |
| --- | --- |
| Record time in or out | "Your photo, location and the time are saved with this record, as proof it was you. The photo is deleted after N days." Below it: location is read only when you record time, and a link to the notice. |
| Banner on every page | Until the person acknowledges the notice: "Please read how the company uses your personal data, including your time photos and location." |
| **Privacy notice** page (`/privacy`, in the Company menu) | What is collected, why and for how long; who receives it; service providers; the person's rights; the Data Protection Officer; the company's own notes; and "I've read this notice". |

The notice is built from the company's settings by `privacyNotice` in `lib/privacy.ts`, so it stays true when settings change:

- The time photo row states the company's retention period.
- The geofence purpose ("whether you were at your office") appears only when the geofence is on.
- The face matching row, and Amazon Web Services as a processor, appear only when face matching is on.

Admin sets the Data Protection Officer's name and email, and any notes (for example CCTV in the office), from **Edit officer and notes** on the page. They're stored on the organization (`dpo_name`, `dpo_email`, `privacy_notes`).

## Acknowledgement

"I've read this notice" records `employees.privacy_ack_at` once. Reading it again changes nothing, so the first date stays as evidence. The banner disappears once it's recorded. The acknowledgement is a record that the notice was given, not consent: employment and the law are the lawful basis for most HR data (Sec. 12(b) and (c), Sec. 13(b)). Face matching still asks for its own consent on My time ([geofence-and-face.md](geofence-and-face.md)).

## Time photo retention

A punch photo proves who recorded the time. That need ends once disputes about a pay period are settled, long before payroll records can go (at least 3 years, Labor Code IRR Book III Rule X). So the photo is deleted after a period the company sets, and the record keeps its time, GPS position, distance and flags for payroll.

| Setting | Default | Range |
| --- | --- | --- |
| Delete punch photos after (days) | 180 | 30 to 1,095 |

Set on **Punch review > Punch rules > Keeping punch photos**. `photosToPurge` picks photos older than the period, and always keeps:

- reference photos for face matching,
- flagged punches not yet reviewed (outside the office, weak GPS, face mismatch or face to review),
- any day with a time correction still pending.

**Delete old photos now** on the same page, or `POST /api/v1/time-records/purge-photos` (admin or HR, or an API key with `employees:write`), deletes them from storage and sets `photo_path` to null and `photo_purged_at` on each record. Asking for a deleted photo returns 404 with the date it was deleted. Storage files can only be deleted through the Storage API, not SQL, so the existing `pg_cron` job can't do this. Until a scheduled job calls the endpoint, the screen asks admin or HR to run it at least monthly.

## Database (migration 0029)

- `organizations.dpo_name`, `dpo_email`, `privacy_notes`, with length and email checks.
- `employees.privacy_ack_at`.
- `timekeeping_settings.photo_retention_days`, default 180, 30 to 1,095.
- `time_records.photo_purged_at`, and `time_records_proof` now accepts a device record whose photo was deleted (`photo_path` null with `photo_purged_at` set).

## Still open

- **Download my data** (right to access and portability): an export of the person's own records from their profile.
- A scheduled job that calls the purge endpoint for every company.
- The breach notification timeline, NPC registration and DPO duties for PinoyHRIS itself are finding M4.
