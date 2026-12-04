-- Time recorded outside the schedule (compliance review M1; docs/extra-time.md). Before payroll is finalized, each day
-- with unapproved time outside the schedule is decided by the person's approver: paid as overtime (an approved
-- overtime request, no new table) or recorded here as not work, with the reason. Safe to run more than once.

create table if not exists extra_time_reviews (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  employee_id     uuid not null references employees(id) on delete cascade,
  work_date       date not null,
  minutes         integer not null check (minutes > 0),
  reason          text not null check (char_length(reason) between 5 and 500),
  decided_by      uuid not null references employees(id),
  decided_at      timestamptz not null default now(),
  check (decided_by <> employee_id)
);
create index if not exists extra_time_reviews_day_idx on extra_time_reviews (organization_id, employee_id, work_date);

revoke all on extra_time_reviews from anon, authenticated;
alter table extra_time_reviews enable row level security;
drop policy if exists org_isolation on extra_time_reviews;
create policy org_isolation on extra_time_reviews as restrictive for all to authenticated using (organization_id = current_org()) with check (organization_id = current_org());
drop trigger if exists extra_time_reviews_org_guard on extra_time_reviews;
create trigger extra_time_reviews_org_guard before insert or update on extra_time_reviews for each row execute function org_guard();
drop trigger if exists extra_time_reviews_audit on extra_time_reviews;
create trigger extra_time_reviews_audit after insert or update or delete on extra_time_reviews for each row execute function audit_row();
