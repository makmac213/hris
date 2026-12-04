-- Scheduling (docs/scheduling-rotations.md): default rest days per person, shift rotations, and holidays by branch.
-- Safe to run more than once. Existing rows keep working: a person without rest days rests on Saturday and Sunday,
-- and every existing holiday stays nationwide.

-- ---- Default rest days -------------------------------------------------------
-- 0 Sunday to 6 Saturday. null: Saturday and Sunday.
alter table employees add column if not exists rest_days smallint[];
alter table employees drop constraint if exists employees_rest_days;
alter table employees add constraint employees_rest_days check (
  rest_days is null or (
    cardinality(rest_days) between 1 and 6
    and rest_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]
  )
);

-- ---- Holidays by branch ------------------------------------------------------
-- Holidays were keyed by (organization_id, date). A local holiday can share a date with another branch's, so each
-- row gets its own id, and location_ids lists the branches it applies to (null: nationwide).
alter table holidays add column if not exists id uuid not null default gen_random_uuid();
alter table holidays add column if not exists location_ids uuid[];
do $$
begin
  if exists (
    select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.conrelid = 'holidays'::regclass and c.contype = 'p' and a.attname = 'date'
  ) then
    alter table holidays drop constraint holidays_pkey;
    alter table holidays add constraint holidays_pkey primary key (id);
  end if;
end $$;
alter table holidays drop constraint if exists holidays_location_ids;
alter table holidays add constraint holidays_location_ids check (location_ids is null or cardinality(location_ids) >= 1);
-- One nationwide holiday per date. Overlapping local ones are refused by the API (lib/holidays.ts).
create unique index if not exists holidays_nationwide_once on holidays (organization_id, date) where location_ids is null;
create index if not exists holidays_org_date_idx on holidays (organization_id, date);

-- ---- The national holiday list --------------------------------------------------
-- Where each holiday comes from, and the 2026 and 2027 lists for every company (and the template new companies copy).
-- 2026: Proclamation No. 1006, s. 2025, with Eid'l Fitr (Proclamation No. 1189, s. 2026) and Eid'l Adha
-- (Proclamation No. 1264, s. 2026). 2027: Proclamation No. 1427. Rows already there are kept; only a missing
-- legal basis is filled in.
alter table holidays add column if not exists legal_basis text;

with national(date, name, kind, legal_basis) as (values
  ('2026-01-01'::date, 'New Year''s Day', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-02-17'::date, 'Chinese New Year', 'special_non_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-02-25'::date, 'EDSA People Power Anniversary', 'special_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-03-20'::date, 'Eid''l Fitr', 'regular'::holiday_kind, 'Proclamation No. 1189, s. 2026'),
  ('2026-04-02'::date, 'Maundy Thursday', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-04-03'::date, 'Good Friday', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-04-04'::date, 'Black Saturday', 'special_non_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-04-09'::date, 'Araw ng Kagitingan', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-05-01'::date, 'Labor Day', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-05-27'::date, 'Eid''l Adha', 'regular'::holiday_kind, 'Proclamation No. 1264, s. 2026'),
  ('2026-06-12'::date, 'Independence Day', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-08-21'::date, 'Ninoy Aquino Day', 'special_non_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-08-31'::date, 'National Heroes Day', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-11-01'::date, 'All Saints'' Day', 'special_non_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-11-02'::date, 'All Souls'' Day', 'special_non_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-11-30'::date, 'Bonifacio Day', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-08'::date, 'Feast of the Immaculate Conception', 'special_non_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-24'::date, 'Christmas Eve', 'special_non_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-25'::date, 'Christmas Day', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-30'::date, 'Rizal Day', 'regular'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-31'::date, 'Last Day of the Year', 'special_non_working'::holiday_kind, 'Proclamation No. 1006, s. 2025'),
  ('2027-01-01'::date, 'New Year''s Day', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-02-06'::date, 'Chinese New Year', 'special_non_working'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-02-25'::date, 'EDSA People Power Anniversary', 'special_working'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-03-25'::date, 'Maundy Thursday', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-03-26'::date, 'Good Friday', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-03-27'::date, 'Black Saturday', 'special_non_working'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-04-09'::date, 'Araw ng Kagitingan', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-05-01'::date, 'Labor Day', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-06-12'::date, 'Independence Day', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-08-21'::date, 'Ninoy Aquino Day', 'special_non_working'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-08-30'::date, 'National Heroes Day', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-11-01'::date, 'All Saints'' Day', 'special_non_working'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-11-02'::date, 'All Souls'' Day', 'special_non_working'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-11-30'::date, 'Bonifacio Day', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-12-08'::date, 'Feast of the Immaculate Conception', 'special_non_working'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-12-24'::date, 'Christmas Eve', 'special_non_working'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-12-25'::date, 'Christmas Day', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-12-30'::date, 'Rizal Day', 'regular'::holiday_kind, 'Proclamation No. 1427'),
  ('2027-12-31'::date, 'Last Day of the Year', 'special_non_working'::holiday_kind, 'Proclamation No. 1427')
)
insert into holidays (organization_id, date, name, kind, legal_basis, location_ids)
select o.id, n.date, n.name, n.kind, n.legal_basis, null
from organizations o cross join national n
where not exists (select 1 from holidays h where h.organization_id = o.id and h.date = n.date and h.location_ids is null);

with national(date, legal_basis) as (values
  ('2026-01-01'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-02-17'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-02-25'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-03-20'::date, 'Proclamation No. 1189, s. 2026'),
  ('2026-04-02'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-04-03'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-04-04'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-04-09'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-05-01'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-05-27'::date, 'Proclamation No. 1264, s. 2026'),
  ('2026-06-12'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-08-21'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-08-31'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-11-01'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-11-02'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-11-30'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-08'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-24'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-25'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-30'::date, 'Proclamation No. 1006, s. 2025'),
  ('2026-12-31'::date, 'Proclamation No. 1006, s. 2025'),
  ('2027-01-01'::date, 'Proclamation No. 1427'),
  ('2027-02-06'::date, 'Proclamation No. 1427'),
  ('2027-02-25'::date, 'Proclamation No. 1427'),
  ('2027-03-25'::date, 'Proclamation No. 1427'),
  ('2027-03-26'::date, 'Proclamation No. 1427'),
  ('2027-03-27'::date, 'Proclamation No. 1427'),
  ('2027-04-09'::date, 'Proclamation No. 1427'),
  ('2027-05-01'::date, 'Proclamation No. 1427'),
  ('2027-06-12'::date, 'Proclamation No. 1427'),
  ('2027-08-21'::date, 'Proclamation No. 1427'),
  ('2027-08-30'::date, 'Proclamation No. 1427'),
  ('2027-11-01'::date, 'Proclamation No. 1427'),
  ('2027-11-02'::date, 'Proclamation No. 1427'),
  ('2027-11-30'::date, 'Proclamation No. 1427'),
  ('2027-12-08'::date, 'Proclamation No. 1427'),
  ('2027-12-24'::date, 'Proclamation No. 1427'),
  ('2027-12-25'::date, 'Proclamation No. 1427'),
  ('2027-12-30'::date, 'Proclamation No. 1427'),
  ('2027-12-31'::date, 'Proclamation No. 1427')
)
update holidays h set legal_basis = n.legal_basis
from national n
where h.date = n.date and h.location_ids is null and h.legal_basis is null;

-- ---- Shift rotations ---------------------------------------------------------
-- days: one shift code id per day of the cycle, null for a rest day.
create table if not exists shift_patterns (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  name             text not null check (length(btrim(name)) between 1 and 80),
  days             uuid[] not null check (cardinality(days) between 1 and 28),
  created_by       text not null,
  created_at       timestamptz not null default now(),
  archived_at      timestamptz
);
create unique index if not exists shift_patterns_name_once on shift_patterns (organization_id, lower(btrim(name))) where archived_at is null;
create index if not exists shift_patterns_org_idx on shift_patterns (organization_id);

revoke all on shift_patterns from anon, authenticated;
alter table shift_patterns enable row level security;
drop policy if exists org_isolation on shift_patterns;
create policy org_isolation on shift_patterns as restrictive for all to authenticated using (organization_id = current_org()) with check (organization_id = current_org());
drop trigger if exists shift_patterns_org_guard on shift_patterns;
create trigger shift_patterns_org_guard before insert or update on shift_patterns for each row execute function org_guard();
drop trigger if exists shift_patterns_audit on shift_patterns;
create trigger shift_patterns_audit after insert or update or delete on shift_patterns for each row execute function audit_row();
