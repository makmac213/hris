-- Payroll completeness (docs/filings.md): government numbers and bank accounts per employee, and the employer's
-- registrations, for the SSS, PhilHealth and Pag-IBIG remittance files, BIR 1601-C, the 1604-C alphalist, 2316
-- certificates and the bank credit file. Additive only: two new tables, nothing changed or dropped.

create table if not exists employee_statutory (
  employee_id        uuid primary key references employees(id) on delete cascade,
  organization_id    uuid not null references organizations(id) on delete cascade,
  middle_name        text,
  sex                text check (sex in ('M', 'F')),
  tin                text check (tin ~ '^[0-9]{9}$'),
  sss_no             text check (sss_no ~ '^[0-9]{10}$'),
  philhealth_no      text check (philhealth_no ~ '^[0-9]{12}$'),
  pagibig_mid        text check (pagibig_mid ~ '^[0-9]{12}$'),
  bank_code          text,
  bank_account_no    text check (bank_account_no ~ '^[0-9]{6,20}$'),
  bank_account_name  text
);
create index if not exists employee_statutory_org_idx on employee_statutory (organization_id);

create table if not exists employer_registration (
  organization_id        uuid primary key references organizations(id) on delete cascade,
  registered_name        text not null default '',
  tin                    text not null default '' check (tin = '' or tin ~ '^[0-9]{9}$'),
  branch_code            text not null default '0000' check (branch_code ~ '^[0-9]{4}$'),
  rdo_code               text not null default '' check (rdo_code = '' or rdo_code ~ '^[0-9]{3}$'),
  address                text not null default '',
  zip_code               text not null default '' check (zip_code = '' or zip_code ~ '^[0-9]{4}$'),
  sss_employer_no        text not null default '' check (sss_employer_no = '' or sss_employer_no ~ '^[0-9]{10}([0-9]{3})?$'),
  philhealth_employer_no text not null default '' check (philhealth_employer_no = '' or philhealth_employer_no ~ '^[0-9]{12}$'),
  pagibig_employer_no    text not null default '' check (pagibig_employer_no = '' or pagibig_employer_no ~ '^[0-9]{12}$'),
  payroll_bank           text not null default '',
  payroll_account_no     text not null default '' check (payroll_account_no = '' or payroll_account_no ~ '^[0-9]{6,20}$'),
  signatory_name         text not null default '',
  signatory_title        text not null default ''
);

-- Same model as every other table (0019): no browser access, a restrictive company policy as a second wall,
-- the company guard on the employee's row, and the change log.
revoke all on employee_statutory, employer_registration from anon, authenticated;
alter table employee_statutory    enable row level security;
alter table employer_registration enable row level security;
drop policy if exists org_isolation on employee_statutory;
create policy org_isolation on employee_statutory as restrictive for all to authenticated using (organization_id = current_org()) with check (organization_id = current_org());
drop policy if exists org_isolation on employer_registration;
create policy org_isolation on employer_registration as restrictive for all to authenticated using (organization_id = current_org()) with check (organization_id = current_org());

drop trigger if exists employee_statutory_org_guard on employee_statutory;
create trigger employee_statutory_org_guard before insert or update on employee_statutory for each row execute function org_guard();
drop trigger if exists employee_statutory_audit on employee_statutory;
create trigger employee_statutory_audit after insert or update or delete on employee_statutory for each row execute function audit_row();
drop trigger if exists employer_registration_audit on employer_registration;
create trigger employer_registration_audit after insert or update or delete on employer_registration for each row execute function audit_row();

-- The change log records that a government number or account changed, never the number (as lib/audit.ts).
create or replace function audit_private(t text, k text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select k = any (case t
    when 'candidates'          then array['first_name', 'last_name', 'email', 'phone', 'resume_name', 'notes']
    when 'applications'        then array['history', 'rejection_reason']
    when 'interviews'          then array['notes']
    when 'disciplinary_cases'  then array['description', 'witnesses', 'nte_text', 'explanation', 'hearing_notes', 'preventive_reason', 'decision_reasons', 'dropped_reason']
    when 'offboarding_cases'   then array['exit_interview']
    when 'employee_documents'  then array['name', 'storage_path', 'reference_no', 'review_note']
    when 'dependents'          then array['first_name', 'last_name', 'birth_date', 'proof', 'note']
    when 'claims'              then array['description', 'receipt_no', 'receipt_name', 'decision_note']
    when 'resignations'        then array['reason', 'waiver_note']
    when 'performance_reviews' then array['self_ratings', 'self_comment', 'manager_ratings', 'strengths', 'improvements', 'employee_comment']
    when 'coe_requests'        then array['purpose', 'text']
    when 'leave_requests'      then array['reason', 'decision_note']
    when 'time_records'        then array['photo_path', 'latitude', 'longitude', 'accuracy_m']
    when 'employees'           then array['phone', 'birth_date']
    when 'employee_statutory'  then array['tin', 'sss_no', 'philhealth_no', 'pagibig_mid', 'bank_account_no', 'bank_account_name']
    when 'employer_registration' then array['payroll_account_no']
    else array[]::text[]
  end)
$$;
revoke execute on function audit_private(text, text) from public, anon, authenticated;
