-- Leave (docs/leave-calendar.md, docs/maternity.md): which half of the day a half-day leave is, and tracking of the
-- SSS maternity benefit. Additive only: one nullable column and one new table.

alter table leave_requests add column if not exists half_day_part text;
alter table leave_requests drop constraint if exists leave_requests_half_day_part;
alter table leave_requests add constraint leave_requests_half_day_part
  check (half_day_part is null or (half_day and half_day_part in ('am', 'pm')));

create table if not exists maternity_claims (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id) on delete cascade,
  employee_id         uuid not null references employees(id) on delete cascade,
  leave_request_id    uuid references leave_requests(id) on delete set null,
  kind                text not null default 'live_birth' check (kind in ('live_birth', 'solo_parent', 'miscarriage')),
  expected_delivery   date not null,
  actual_delivery     date,
  msc_basis           numeric(10,2) not null default 0 check (msc_basis >= 0),
  notified_sss_on     date,
  advanced_on         date,
  advance_amount      numeric(12,2) check (advance_amount is null or advance_amount >= 0),
  claim_filed_on      date,
  reimbursed_on       date,
  reimbursed_amount   numeric(12,2) check (reimbursed_amount is null or reimbursed_amount >= 0),
  differential_exempt boolean not null default false,
  note                text,
  created_at          timestamptz not null default now(),
  -- The steps happen in order: notify, advance, file, reimbursed.
  check (advanced_on is null or (notified_sss_on is not null and advance_amount is not null)),
  check (claim_filed_on is null or (advanced_on is not null and actual_delivery is not null)),
  check (reimbursed_on is null or (claim_filed_on is not null and reimbursed_amount is not null))
);
create unique index if not exists maternity_claims_leave_once on maternity_claims (leave_request_id) where leave_request_id is not null;
create index if not exists maternity_claims_org_idx on maternity_claims (organization_id);

revoke all on maternity_claims from anon, authenticated;
alter table maternity_claims enable row level security;
drop policy if exists org_isolation on maternity_claims;
create policy org_isolation on maternity_claims as restrictive for all to authenticated using (organization_id = current_org()) with check (organization_id = current_org());
drop trigger if exists maternity_claims_org_guard on maternity_claims;
create trigger maternity_claims_org_guard before insert or update on maternity_claims for each row execute function org_guard();
drop trigger if exists maternity_claims_audit on maternity_claims;
create trigger maternity_claims_audit after insert or update or delete on maternity_claims for each row execute function audit_row();
