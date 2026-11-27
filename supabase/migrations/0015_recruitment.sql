-- Recruitment: openings, candidates, applications, interviews, offers and hiring (docs/recruitment.md).

create table job_openings (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id) on delete cascade,
  title              text not null,
  department_id      uuid not null references departments(id),
  location_id        uuid not null references locations(id),
  client_id          uuid references clients(id),
  hiring_manager_id  uuid not null references employees(id),
  headcount          integer not null check (headcount between 1 and 200),
  employment_type    text not null check (employment_type in ('full_time', 'part_time', 'contractor', 'intern')),
  salary_min         numeric(12, 2) not null check (salary_min > 0), -- monthly; at least the branch minimum wage (checked in the app)
  salary_max         numeric(12, 2) not null,
  description        text not null, -- no age limits (RA 10911), checked in the app
  target_start       date,
  status             text not null check (status in ('requested', 'open', 'on_hold', 'filled', 'closed')),
  requested_by       uuid not null references employees(id),
  created_at         timestamptz not null default now(),
  opened_at          timestamptz,
  closed_at          timestamptz,
  check (salary_max >= salary_min)
);
create index job_openings_status_idx on job_openings (organization_id, status);

create table candidates (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  first_name       text not null,
  last_name        text not null,
  email            text, -- null once anonymized
  phone            text,
  source           text not null check (source in ('career_site', 'job_board', 'referral', 'walk_in', 'agency')),
  referred_by      uuid references employees(id),
  resume_name      text,
  notes            text,
  consent_future   boolean not null default false, -- may be kept past retention for future openings (RA 10173)
  created_at       timestamptz not null default now(),
  anonymized_at    timestamptz,
  check ((source = 'referral') = (referred_by is not null) or anonymized_at is not null)
);
create unique index candidates_email_once on candidates (organization_id, lower(email)) where email is not null;

create table applications (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id) on delete cascade,
  candidate_id        uuid not null references candidates(id) on delete cascade,
  opening_id          uuid not null references job_openings(id),
  stage               text not null check (stage in ('applied', 'screening', 'interview', 'offer', 'hired', 'rejected', 'withdrawn')),
  history             jsonb not null default '[]', -- [{ stage, at, by, note }]
  rejection_reason    text,
  offer_salary        numeric(12, 2),
  offer_start         date,
  offer_expires       date,
  offer_status        text check (offer_status in ('sent', 'accepted', 'declined', 'withdrawn')),
  offer_sent_at       timestamptz,
  offer_responded_at  timestamptz,
  employee_id         uuid references employees(id),
  created_at          timestamptz not null default now(),
  closed_at           timestamptz,
  check ((stage = 'hired') = (employee_id is not null)),
  check ((stage in ('hired', 'rejected', 'withdrawn')) = (closed_at is not null)),
  check (offer_status is null or (offer_salary is not null and offer_start is not null and offer_expires is not null))
);
create index applications_opening_idx on applications (opening_id, stage);
create unique index applications_active_once on applications (candidate_id, opening_id) where closed_at is null;

create table interviews (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  application_id   uuid not null references applications(id) on delete cascade,
  kind             text not null check (kind in ('phone', 'skills', 'panel', 'final')),
  at               timestamptz not null,
  place            text,
  interviewer_id   uuid not null references employees(id),
  rating           integer check (rating between 1 and 5),
  recommendation   text check (recommendation in ('strong_yes', 'yes', 'no', 'strong_no')),
  notes            text,
  submitted_at     timestamptz,
  check ((submitted_at is null) = (rating is null))
);
create index interviews_interviewer_idx on interviews (interviewer_id, submitted_at);

alter table job_openings enable row level security;
alter table candidates enable row level security;
alter table applications enable row level security;
alter table interviews enable row level security;
-- Policies come with the rest of RLS (docs/api.md, "Rollout"):
--   job_openings: anyone in the organization reads open ones, through a view without the salary columns;
--   admin, HR and the hiring manager read theirs in full. Admin and HR write; managers insert 'requested' rows for themselves.
--   candidates, applications: admin, HR and the hiring manager; an interviewer reads the ones they interview;
--   a referrer reads only the stage, through the referrals view.
--   interviews: admin, HR, the hiring manager; the interviewer updates only the feedback columns of their own.

create trigger job_openings_audit after insert or update or delete on job_openings for each row execute function audit_row();
create trigger candidates_audit after insert or update or delete on candidates for each row execute function audit_row();
create trigger applications_audit after insert or update or delete on applications for each row execute function audit_row();
create trigger interviews_audit after insert or update or delete on interviews for each row execute function audit_row();
