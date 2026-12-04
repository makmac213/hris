-- Timekeeping (docs/geofence-and-face.md): office geofences, face matching on time photos, and review of flagged
-- punches. Additive only: nullable columns and one settings table. Safe to run more than once.

-- ---- Offices -------------------------------------------------------------------
alter table locations add column if not exists latitude double precision;
alter table locations add column if not exists longitude double precision;
alter table locations add column if not exists geofence_radius_m integer;
alter table locations drop constraint if exists locations_site;
alter table locations add constraint locations_site check (
  (latitude is null) = (longitude is null)
  and (latitude is null or latitude between -90 and 90)
  and (longitude is null or longitude between -180 and 180)
  and (geofence_radius_m is null or geofence_radius_m between 25 and 5000)
);

-- ---- People ----------------------------------------------------------------------
-- punch_anywhere: field work or work from home, so punches aren't checked against the office.
-- face_consent_at: when they agreed to face matching. face_reference_path: one of their own time photos.
alter table employees add column if not exists punch_anywhere boolean not null default false;
alter table employees add column if not exists face_consent_at timestamptz;
alter table employees add column if not exists face_reference_path text;
alter table employees drop constraint if exists employees_face_reference;
alter table employees add constraint employees_face_reference check (face_reference_path is null or face_consent_at is not null);

-- ---- Punches -------------------------------------------------------------------
alter table time_records add column if not exists geofence text;
alter table time_records add column if not exists distance_m integer;
alter table time_records add column if not exists face text;
alter table time_records add column if not exists face_score real;
alter table time_records add column if not exists review text;
alter table time_records add column if not exists review_note text;
alter table time_records add column if not exists reviewed_by uuid references employees(id) on delete set null;
alter table time_records add column if not exists reviewed_at timestamptz;
alter table time_records drop constraint if exists time_records_checks;
alter table time_records add constraint time_records_checks check (
  (geofence is null or geofence in ('inside', 'outside', 'weak_signal', 'anywhere', 'no_site'))
  and (face is null or face in ('match', 'mismatch', 'review', 'no_reference', 'no_consent', 'off'))
  and (face_score is null or face_score between 0 and 100)
  and (review is null or review in ('ok', 'problem'))
  and (review is null or (reviewed_by is not null and reviewed_at is not null))
  and (review is distinct from 'problem' or review_note is not null)
);
-- The review list: flagged punches not yet reviewed.
create index if not exists time_records_flagged_idx on time_records (organization_id, recorded_at desc)
  where review is null and (geofence in ('outside', 'weak_signal') or face in ('mismatch', 'review'));

-- ---- Settings: one row per company ----------------------------------------------------
create table if not exists timekeeping_settings (
  organization_id  uuid primary key references organizations(id) on delete cascade,
  geofence_mode    text not null default 'flag' check (geofence_mode in ('off', 'flag', 'block')),
  default_radius_m integer not null default 150 check (default_radius_m between 25 and 5000),
  max_accuracy_m   integer not null default 100 check (max_accuracy_m between 10 and 1000),
  face_match       text not null default 'off' check (face_match in ('off', 'on')),
  face_threshold   real not null default 90 check (face_threshold between 50 and 99.9)
);
revoke all on timekeeping_settings from anon, authenticated;
alter table timekeeping_settings enable row level security;
drop policy if exists org_isolation on timekeeping_settings;
create policy org_isolation on timekeeping_settings as restrictive for all to authenticated using (organization_id = current_org()) with check (organization_id = current_org());
drop trigger if exists timekeeping_settings_org_guard on timekeeping_settings;
create trigger timekeeping_settings_org_guard before insert or update on timekeeping_settings for each row execute function org_guard();
drop trigger if exists timekeeping_settings_audit on timekeeping_settings;
create trigger timekeeping_settings_audit after insert or update or delete on timekeeping_settings for each row execute function audit_row();
