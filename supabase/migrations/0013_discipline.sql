-- Discipline and incidents under due process (docs/discipline.md): the code of conduct and each case's two notices.

create table offense_types (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  code             text not null,
  name             text not null,
  category         text not null check (category in ('attendance', 'conduct', 'integrity', 'safety', 'performance', 'other')),
  gravity          text not null check (gravity in ('minor', 'less_serious', 'serious', 'grave')),
  just_cause       text check (just_cause in ('serious_misconduct', 'willful_disobedience', 'gross_neglect', 'fraud', 'breach_of_trust', 'crime', 'analogous')),
  ladder           jsonb not null, -- [{ "action": "written_warning" | "suspension" | ..., "days": 3 }], 1st offense first
  reset_months     integer not null default 12 check (reset_months between 1 and 60),
  description      text,
  active           boolean not null default true,
  unique (organization_id, code),
  -- Dismissal only for a just cause under Art. 297.
  constraint offense_types_dismissal_cause check (just_cause is not null or not ladder @> '[{"action": "dismissal"}]')
);

create table disciplinary_cases (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null references organizations(id) on delete cascade,
  employee_id              uuid not null references employees(id),
  offense_type_id          uuid not null references offense_types(id),
  incident_date            date not null,
  description              text not null,
  witnesses                text,
  reported_by              uuid not null references employees(id),
  reported_at              timestamptz not null default now(),
  -- Notice to explain
  nte_issued_by            uuid references employees(id),
  nte_issued_at            timestamptz,
  nte_text                 text,
  nte_possible_penalty     jsonb,
  explanation_due          date,
  -- Explanation
  explanation              text,
  explained_at             timestamptz,
  explanation_recorded_by  uuid references employees(id),
  hearing_requested        boolean not null default false,
  -- Hearing
  hearing_at               timestamptz,
  hearing_place            text,
  hearing_held             boolean not null default false,
  hearing_notes            text,
  -- Preventive suspension
  preventive_start         date,
  preventive_end           date,
  preventive_reason        text,
  -- Decision
  finding                  text check (finding in ('cleared', 'liable')),
  penalty                  jsonb,
  suspension_start         date,
  suspension_end           date,
  decision_reasons         text,
  decided_by               uuid references employees(id),
  decided_at               timestamptz,
  effective_date           date,
  dropped_reason           text,
  dropped_at               timestamptz,
  constraint cases_not_own check (employee_id <> reported_by and (nte_issued_by is null or nte_issued_by <> employee_id) and (decided_by is null or decided_by <> employee_id)),
  constraint cases_nte_complete check (nte_issued_at is null or (nte_text is not null and explanation_due is not null and explanation_due >= (nte_issued_at at time zone 'Asia/Manila')::date + 5)),
  constraint cases_decision_after_nte check (decided_at is null or nte_issued_at is not null),
  constraint cases_decision_reasons check (decided_at is null or (finding is not null and decision_reasons is not null)),
  constraint cases_preventive check ((preventive_start is null) = (preventive_end is null) and (preventive_start is null or preventive_reason is not null)),
  constraint cases_one_outcome check (decided_at is null or dropped_at is null)
);
create index disciplinary_cases_employee_idx on disciplinary_cases (employee_id, incident_date desc);
create index disciplinary_cases_open_idx on disciplinary_cases (organization_id) where decided_at is null and dropped_at is null;

alter type notification_kind add value if not exists 'nte_issued';
alter type notification_kind add value if not exists 'case_explained';
alter type notification_kind add value if not exists 'hearing_scheduled';
alter type notification_kind add value if not exists 'case_decided';

alter table offense_types enable row level security;
alter table disciplinary_cases enable row level security;
-- Policies come with the rest of RLS (docs/api.md, "Rollout"):
--   offense_types: anyone in the organization reads; admin and HR write.
--   disciplinary_cases: admin and HR read and write, never their own case. The person reads their own once nte_issued_at
--   is set, through a view without reported_by, witnesses and description, and updates only the explanation columns.
--   The reporter reads the state of cases they reported, through the same kind of view.

create trigger offense_types_audit after insert or update or delete on offense_types for each row execute function audit_row();
create trigger disciplinary_cases_audit after insert or update or delete on disciplinary_cases for each row execute function audit_row();
