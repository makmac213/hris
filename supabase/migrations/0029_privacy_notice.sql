-- Privacy notice and time photo retention (Data Privacy Act, RA 10173; docs/privacy.md). Additive: nullable columns,
-- one settings column, and a relaxed check so a device punch can keep its time and position after its photo is deleted.
-- Safe to run more than once.

-- ---- The company's Data Protection Officer and its own notes on the notice ---------------------
alter table organizations add column if not exists dpo_name text;
alter table organizations add column if not exists dpo_email text;
alter table organizations add column if not exists privacy_notes text;
alter table organizations drop constraint if exists organizations_privacy;
alter table organizations add constraint organizations_privacy check (
  (dpo_name is null or char_length(dpo_name) between 2 and 120)
  and (dpo_email is null or dpo_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
  and (privacy_notes is null or char_length(privacy_notes) <= 4000)
);

-- ---- When each person acknowledged the notice ---------------------------------------------------
alter table employees add column if not exists privacy_ack_at timestamptz;

-- ---- Time photos: how long they're kept, and when one was deleted -------------------------------
alter table timekeeping_settings add column if not exists photo_retention_days integer not null default 180;
alter table timekeeping_settings drop constraint if exists timekeeping_settings_photo_retention;
alter table timekeeping_settings add constraint timekeeping_settings_photo_retention check (photo_retention_days between 30 and 1095);

alter table time_records add column if not exists photo_purged_at timestamptz;
alter table time_records drop constraint if exists time_records_proof;
alter table time_records add constraint time_records_proof check (
  (source = 'device' and (photo_path is not null or photo_purged_at is not null) and latitude is not null and longitude is not null and accuracy_m is not null and correction_request_id is null)
  or (source = 'correction' and correction_request_id is not null)
);
