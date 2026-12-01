-- SaaS basics: the company account and its plan, single sign-on, invoices, announcements (docs/saas.md).

alter table organizations
  add column legal_name         text,
  add column tin                text,
  add column billing_email      text,
  add column plan               text not null default 'plus' check (plan in ('standard', 'plus')),
  add column next_plan          text check (next_plan in ('standard', 'plus')),        -- from the next invoice
  add column status             text not null default 'trial' check (status in ('trial', 'active', 'cancelled')),
  add column trial_ends_on      date not null default (current_date + 30),
  add column cancelled_on       date,
  add column sso_provider       text not null default 'password' check (sso_provider in ('password', 'google', 'microsoft', 'saml')),
  add column saml_metadata_url  text,
  add column sso_required       boolean not null default false,
  add constraint sso_saml_url check (sso_provider <> 'saml' or saml_metadata_url like 'https://%'),
  add constraint sso_required_needs_provider check (not sso_required or (sso_provider <> 'password' and plan = 'plus'));

-- An email domain claimed for single sign-on. Unique across companies.
create table sso_domains (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  domain           text not null unique check (domain = lower(domain)),
  token            text not null,           -- the TXT record: halden-verify=<token>
  verified_at      timestamptz,
  added_by         uuid not null references employees(id),
  added_at         timestamptz not null default now()
);

create table invoices (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  number           text not null unique,
  month            text not null check (month ~ '^\d{4}-\d{2}$'),
  plan             text not null check (plan in ('standard', 'plus')),
  seats            integer not null check (seats >= 0),
  unit_price       numeric(10, 2) not null,
  subtotal         numeric(12, 2) not null,
  vat              numeric(12, 2) not null,  -- 12%
  total            numeric(12, 2) not null check (total = subtotal + vat),
  issued_on        date not null,
  due_on           date not null,            -- 15 days after issue
  paid_on          date,
  unique (organization_id, month)
);

create table announcements (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  title            text not null check (length(title) between 3 and 120),
  body             text not null,
  audience         jsonb not null default '{"location_ids": [], "department_ids": [], "client_ids": []}',
  pinned           boolean not null default false,
  requires_ack     boolean not null default false,
  publish_at       timestamptz not null default now(),
  expires_on       date,
  draft            boolean not null default false,
  created_by       uuid not null references employees(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index announcements_live_idx on announcements (organization_id, publish_at desc) where not draft;

create table announcement_receipts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  announcement_id  uuid not null references announcements(id) on delete cascade,
  employee_id      uuid not null references employees(id) on delete cascade,
  read_at          timestamptz not null default now(),
  acknowledged_at  timestamptz,
  unique (announcement_id, employee_id)
);

-- The defaults a new company starts with live in a template company. Sign-up copies its rows with new ids.
-- Settings objects (payroll, schedule, approvals, loans) need no rows: the code's defaults apply until saved.
insert into organizations (id, name, status, trial_ends_on) values ('00000000-0000-0000-0000-000000000000', 'Template', 'active', '2000-01-01') on conflict do nothing;

create or replace function copy_tenant_defaults(new_org uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  template constant uuid := '00000000-0000-0000-0000-000000000000';
  t text;
begin
  foreach t in array array['leave_types', 'shift_codes', 'document_types', 'offense_types', 'competencies', 'holidays'] loop
    execute format(
      'insert into %1$I select (jsonb_populate_record(null::%1$I, to_jsonb(x) || jsonb_build_object(''id'', gen_random_uuid(), ''organization_id'', $1))).* from %1$I x where organization_id = $2',
      t) using new_org, template;
  end loop;
end $$;
revoke all on function copy_tenant_defaults(uuid) from public;
grant execute on function copy_tenant_defaults(uuid) to service_role;

alter table sso_domains enable row level security;
alter table invoices enable row level security;
alter table announcements enable row level security;
alter table announcement_receipts enable row level security;
-- Policies come with the rest of RLS (docs/api.md, "Rollout"):
--   organizations: everyone in it reads name, plan and status; admin updates the profile and sign-in columns. Plan and status change through the API.
--   sso_domains, invoices: admin. Invoices are written by Halden's billing job, never by a company.
--   announcements: admin and HR write; everyone reads the live ones whose audience includes them.
--   announcement_receipts: the person inserts and updates their own; admin and HR read all.
-- While an account is read-only, the API refuses changes (402); RLS doesn't repeat that rule.

create trigger sso_domains_audit after insert or update or delete on sso_domains for each row execute function audit_row();
create trigger invoices_audit after insert or update or delete on invoices for each row execute function audit_row();
create trigger announcements_audit after insert or update or delete on announcements for each row execute function audit_row();
create trigger announcement_receipts_audit after insert or update on announcement_receipts for each row execute function audit_row();
