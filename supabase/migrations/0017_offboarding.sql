-- Offboarding: resignations, offboarding cases and clearance, the asset register, certificates of employment (docs/offboarding.md).

create table resignations (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id) on delete cascade,
  employee_id        uuid not null references employees(id) on delete cascade,
  letter_date        date not null,
  proposed_last_day  date not null check (proposed_last_day > letter_date),
  reason             text,
  short_notice       boolean not null default false, -- asks to leave before the 30 days of Art. 300
  status             text not null default 'submitted' check (status in ('submitted', 'accepted', 'withdrawn')),
  last_day           date,                            -- as accepted
  waiver_note        text,                            -- why the company agreed to a shorter notice
  filed_at           timestamptz not null default now(),
  decided_by         uuid references employees(id),
  decided_at         timestamptz,
  check ((status = 'accepted') = (last_day is not null)),
  check (status <> 'accepted' or decided_by <> employee_id),
  check (last_day is null or last_day >= letter_date + 30 or waiver_note is not null)
);
create unique index resignations_one_open on resignations (employee_id) where status = 'submitted';

create table offboarding_cases (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id) on delete cascade,
  employee_id            uuid not null unique references employees(id) on delete cascade,
  last_day               date not null,
  reason                 text not null,
  resignation_id         uuid references resignations(id),
  final_pay_due          date not null,       -- last day + 30 (DOLE Labor Advisory 06-20). Clearance never moves it.
  final_pay_released_on  date,
  final_pay_amount       numeric(12, 2),
  form_2316_given_on     date,
  exit_interview         text,                -- admin and HR only
  created_by             uuid not null references employees(id),
  created_at             timestamptz not null default now(),
  closed_at              timestamptz,
  check (final_pay_due = last_day + 30),
  check ((final_pay_released_on is null) = (final_pay_amount is null))
);

create table assets (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  kind             text not null check (kind in ('laptop', 'phone', 'headset', 'id_card', 'access_card', 'other')),
  name             text not null,
  serial           text,
  value            numeric(12, 2) not null default 0 check (value >= 0),
  employee_id      uuid references employees(id), -- who has it now
  issued_on        date,
  returned_on      date,                          -- the last return
  check ((employee_id is null) = (issued_on is null))
);
create unique index assets_serial on assets (organization_id, lower(serial)) where serial is not null;
create index assets_employee_idx on assets (employee_id);

create table clearance_items (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  case_id          uuid not null references offboarding_cases(id) on delete cascade,
  area             text not null check (area in ('team', 'it', 'finance', 'admin', 'hr')),
  owner            text not null check (owner in ('manager', 'hr', 'admin')),
  title            text not null,
  asset_id         uuid references assets(id), -- a "Return" item; ticking it records the return
  sort             integer not null default 0,
  done_at          timestamptz,
  done_by          uuid references employees(id),
  note             text,
  check ((done_at is null) = (done_by is null))
);
create index clearance_items_case_idx on clearance_items (case_id, sort);

create table coe_requests (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  employee_id      uuid not null references employees(id) on delete cascade,
  purpose          text not null,
  include_pay      boolean not null default false,
  requested_at     timestamptz not null default now(), -- due 3 days after (LA 06-20)
  requested_by     uuid not null references employees(id),
  issued_at        timestamptz,
  issued_by        uuid references employees(id),
  number           text,
  text             text, -- the certificate as issued. Never the reason for leaving.
  check ((issued_at is null) = (number is null)),
  unique (organization_id, number)
);
create unique index coe_requests_one_open on coe_requests (employee_id) where issued_at is null;

alter table resignations enable row level security;
alter table offboarding_cases enable row level security;
alter table clearance_items enable row level security;
alter table assets enable row level security;
alter table coe_requests enable row level security;
-- Policies come with the rest of RLS (docs/api.md, "Rollout"):
--   resignations: the person inserts 'submitted' and may set their own to 'withdrawn' before it's accepted; their manager reads; admin and HR write.
--   offboarding_cases: admin and HR. The person and their manager read, without exit_interview and final_pay_amount (a view).
--   clearance_items: admin and HR; the person's manager updates 'team' items; admin updates 'it' and 'admin' items.
--   assets: admin and HR; people read what they hold.
--   coe_requests: the person inserts their own and reads them; admin and HR write.

create trigger resignations_audit after insert or update or delete on resignations for each row execute function audit_row();
create trigger offboarding_cases_audit after insert or update or delete on offboarding_cases for each row execute function audit_row();
create trigger clearance_items_audit after insert or update or delete on clearance_items for each row execute function audit_row();
create trigger assets_audit after insert or update or delete on assets for each row execute function audit_row();
create trigger coe_requests_audit after insert or update or delete on coe_requests for each row execute function audit_row();
