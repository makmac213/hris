-- Benefits and claims: HMO plans and enrollment, dependents, expense claims (docs/benefits.md).

create table hmo_plans (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  provider         text not null,
  name             text not null,
  room             text not null check (room in ('ward', 'semi_private', 'private')),
  annual_limit     numeric(12, 2) not null check (annual_limit > 0), -- maximum benefit limit per person per year
  premium          numeric(10, 2) not null check (premium > 0),      -- monthly, per covered person
  free_dependents  integer not null default 0 check (free_dependents >= 0),
  eligibility      text not null default 'regular' check (eligibility in ('from_hire', 'regular')),
  active           boolean not null default true,
  unique (organization_id, provider, name)
);

create table dependents (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  employee_id      uuid not null references employees(id) on delete cascade,
  first_name       text not null,
  last_name        text not null,
  relationship     text not null check (relationship in ('spouse', 'child', 'parent', 'sibling')),
  birth_date       date not null,
  proof            text,
  status           text not null default 'pending' check (status in ('pending', 'approved', 'returned')),
  note             text,
  filed_at         timestamptz not null default now(),
  decided_by       uuid references employees(id),
  decided_at       timestamptz,
  check (decided_by is null or decided_by <> employee_id)
);
create unique index dependents_one_spouse on dependents (employee_id) where relationship = 'spouse' and status <> 'returned';

create table hmo_enrollments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  employee_id      uuid not null references employees(id) on delete cascade,
  plan_id          uuid not null references hmo_plans(id),
  start_date       date not null,
  end_date         date,
  dependent_ids    uuid[] not null default '{}',
  consent_ref      text, -- signed consent for the extra-dependent deduction (Labor Code Art. 113)
  pay_item_id      uuid references pay_items(id),
  created_by       uuid not null references employees(id),
  created_at       timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  check (pay_item_id is null or consent_ref is not null)
);
create index hmo_enrollments_employee_idx on hmo_enrollments (employee_id, start_date);

create table claim_types (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id) on delete cascade,
  name              text not null,
  description       text,
  limit_amount      numeric(12, 2) check (limit_amount is null or limit_amount > 0),
  limit_per         text not null default 'year' check (limit_per in ('year', 'month')),
  receipt_required  boolean not null default true,
  file_within_days  integer not null default 60 check (file_within_days > 0),
  eligibility       text not null default 'everyone' check (eligibility in ('everyone', 'regular')),
  active            boolean not null default true,
  unique (organization_id, name)
);

create table claims (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  employee_id      uuid not null references employees(id) on delete cascade,
  type_id          uuid not null references claim_types(id),
  expense_date     date not null,
  amount           numeric(12, 2) not null check (amount > 0),
  description      text not null,
  receipt_no       text,
  receipt_name     text, -- storage path of the receipt photo or scan
  status           text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'cancelled')),
  approved_amount  numeric(12, 2),
  decision_note    text,
  filed_at         timestamptz not null default now(),
  decided_by       uuid references employees(id),
  decided_at       timestamptz,
  pay_item_id      uuid references pay_items(id), -- the one-time reimbursement on the next payroll
  check (decided_by is null or decided_by <> employee_id),
  check ((status = 'approved') = (approved_amount is not null and pay_item_id is not null)),
  check (approved_amount is null or approved_amount <= amount)
);
create index claims_employee_idx on claims (employee_id, type_id, expense_date);
create unique index claims_receipt_once on claims (type_id, lower(receipt_no)) where receipt_no is not null and status in ('submitted', 'approved');

alter table hmo_plans enable row level security;
alter table dependents enable row level security;
alter table hmo_enrollments enable row level security;
alter table claim_types enable row level security;
alter table claims enable row level security;
-- Policies come with the rest of RLS (docs/api.md, "Rollout"):
--   hmo_plans, claim_types: anyone in the organization reads; admin and HR write.
--   dependents, hmo_enrollments: the person and admin and HR. Never managers (RA 10173). The person inserts 'pending' dependents.
--   claims: the person, admin, HR, and whoever approves the person's requests (approval_settings and the direct supervisor).
--   The person inserts 'submitted' claims and may set their own to 'cancelled'.

create trigger hmo_plans_audit after insert or update or delete on hmo_plans for each row execute function audit_row();
create trigger dependents_audit after insert or update or delete on dependents for each row execute function audit_row();
create trigger hmo_enrollments_audit after insert or update or delete on hmo_enrollments for each row execute function audit_row();
create trigger claim_types_audit after insert or update or delete on claim_types for each row execute function audit_row();
create trigger claims_audit after insert or update or delete on claims for each row execute function audit_row();
