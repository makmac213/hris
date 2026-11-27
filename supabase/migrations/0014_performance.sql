-- Performance reviews, goals and probationary evaluations (docs/performance.md).

create table competencies (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  kind             text not null check (kind in ('core', 'probation')), -- probation: the standards for regularization (Art. 296)
  name             text not null,
  description      text,
  active           boolean not null default true,
  unique (organization_id, kind, name)
);

create table review_cycles (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  name             text not null,
  period_start     date not null,
  period_end       date not null,
  self_due         date not null,
  manager_due      date not null,
  goal_weight      integer not null default 60 check (goal_weight between 0 and 100),
  status           text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  launched_at      timestamptz,
  closed_at        timestamptz,
  check (period_end >= period_start and manager_due >= self_due)
);

create table goals (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  employee_id      uuid not null references employees(id) on delete cascade,
  cycle_id         uuid references review_cycles(id),
  title            text not null,
  description      text,
  weight           integer not null check (weight between 0 and 100),
  due_date         date,
  progress         integer not null default 0 check (progress between 0 and 100),
  status           text not null default 'active' check (status in ('active', 'done', 'dropped')),
  created_by       uuid not null references employees(id),
  created_at       timestamptz not null default now()
);
create index goals_employee_idx on goals (employee_id, cycle_id);

create table performance_reviews (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references organizations(id) on delete cascade,
  employee_id           uuid not null references employees(id) on delete cascade,
  reviewer_id           uuid not null references employees(id),
  kind                  text not null check (kind in ('cycle', 'probation_mid', 'probation_final')),
  cycle_id              uuid references review_cycles(id),
  due_date              date not null,
  self_due              date,
  status                text not null check (status in ('self_review', 'manager_review', 'submitted', 'shared', 'acknowledged')),
  self_ratings          jsonb not null default '{}', -- { "<competency or goal id>": 1..5 }
  self_comment          text,
  self_submitted_at     timestamptz,
  manager_ratings       jsonb not null default '{}',
  strengths             text,
  improvements          text,
  overall               numeric(2, 1),
  recommendation        text check (recommendation in ('regularize', 'not_regularize')),
  manager_submitted_at  timestamptz,
  shared_at             timestamptz,
  acknowledged_at       timestamptz,
  employee_comment      text,
  decision              text check (decision in ('regularized', 'not_regularized')),
  decision_date         date,
  decided_by            uuid references employees(id),
  decided_at            timestamptz,
  created_at            timestamptz not null default now(),
  check ((kind = 'cycle') = (cycle_id is not null)),
  check (reviewer_id <> employee_id and (decided_by is null or decided_by <> employee_id)),
  check (decision is null or (kind = 'probation_final' and manager_submitted_at is not null)),
  unique (employee_id, cycle_id, kind)
);
create unique index performance_reviews_probation_once on performance_reviews (employee_id, kind) where kind <> 'cycle';

alter table competencies enable row level security;
alter table review_cycles enable row level security;
alter table goals enable row level security;
alter table performance_reviews enable row level security;
-- Policies come with the rest of RLS (docs/api.md, "Rollout"):
--   competencies, review_cycles: anyone in the organization reads; admin and HR write.
--   goals: the person, their manager, admin and HR read and write.
--   performance_reviews: admin and HR; the reviewer and the current manager; the person, through a view that hides
--   the manager columns until shared_at is set. The person updates only the self and acknowledgement columns.

create trigger competencies_audit after insert or update or delete on competencies for each row execute function audit_row();
create trigger review_cycles_audit after insert or update or delete on review_cycles for each row execute function audit_row();
create trigger goals_audit after insert or update or delete on goals for each row execute function audit_row();
create trigger performance_reviews_audit after insert or update or delete on performance_reviews for each row execute function audit_row();
