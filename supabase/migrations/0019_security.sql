-- Security checkpoint fixes (docs/security-audit.md): C1, H1, H2, H4, H5 and M7.
--
-- The model after this migration:
--  * Browsers never read tables. Every request goes through the API, which uses the service role and scopes
--    every query to the caller's company in code (lib/server/repo/supabase.ts).
--  * anon and authenticated have no table, sequence or function privileges, so Supabase's REST endpoint
--    answers nothing to a browser even with a valid session.
--  * Every table carries organization_id, and a trigger refuses a child row whose company differs from its parent's.
--  * A restrictive policy on every table keeps rows inside the caller's company, as a second wall if a grant
--    is ever added back. Restrictive policies grant nothing on their own.

-- ---- 1. organization_id on every child table (H1) ----

do $$
declare t text;
begin
  foreach t in array array[
    'employment_events', 'employee_documents', 'onboarding_cases', 'employee_payroll_settings',
    'leave_requests', 'leave_adjustments', 'payroll_openings', 'loan_payments'
  ] loop
    execute format('alter table %I add column if not exists organization_id uuid references organizations(id) on delete cascade', t);
    execute format('update %I x set organization_id = e.organization_id from employees e where e.id = x.employee_id and x.organization_id is null', t);
    execute format('alter table %I alter column organization_id set not null', t);
    execute format('create index if not exists %I on %I (organization_id)', t || '_org_idx', t);
  end loop;
end $$;

alter table onboarding_template_tasks add column if not exists organization_id uuid references organizations(id) on delete cascade;
update onboarding_template_tasks x set organization_id = t.organization_id from onboarding_templates t where t.id = x.template_id and x.organization_id is null;
alter table onboarding_template_tasks alter column organization_id set not null;
create index if not exists onboarding_template_tasks_org_idx on onboarding_template_tasks (organization_id);

alter table onboarding_tasks add column if not exists organization_id uuid references organizations(id) on delete cascade;
update onboarding_tasks x set organization_id = c.organization_id from onboarding_cases c where c.id = x.case_id and x.organization_id is null;
alter table onboarding_tasks alter column organization_id set not null;
create index if not exists onboarding_tasks_org_idx on onboarding_tasks (organization_id);

-- Fills organization_id from the parent row when it's missing, and refuses a row that points at another company's parent.
create or replace function org_guard() returns trigger language plpgsql as $$
declare
  j      jsonb := to_jsonb(new);
  parent uuid;
begin
  if tg_table_name = 'onboarding_template_tasks' then
    select organization_id into parent from onboarding_templates where id = new.template_id;
  elsif tg_table_name = 'onboarding_tasks' then
    select organization_id into parent from onboarding_cases where id = new.case_id;
  elsif j ? 'employee_id' and j ->> 'employee_id' is not null then
    select organization_id into parent from employees where id = (j ->> 'employee_id')::uuid;
  end if;
  if new.organization_id is null then
    new.organization_id := parent;
  elsif parent is not null and new.organization_id <> parent then
    raise exception 'organization_id doesn''t match the parent row' using errcode = '42501';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name = 'organization_id'
       and (exists (select 1 from information_schema.columns e where e.table_schema = 'public' and e.table_name = c.table_name and e.column_name = 'employee_id')
            or c.table_name in ('onboarding_template_tasks', 'onboarding_tasks'))
  loop
    execute format('drop trigger if exists %I on %I', t || '_org_guard', t);
    execute format('create trigger %I before insert or update on %I for each row execute function org_guard()', t || '_org_guard', t);
  end loop;
end $$;

-- ---- 2. No direct access from browsers (C1, M7) ----

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;

-- ---- 3. Company isolation as a second wall (C1) ----

create or replace function current_org() returns uuid language sql stable security definer set search_path = public as $$
  select organization_id from employees where user_id = auth.uid() and status <> 'offboarded' limit 1
$$;
revoke all on function current_org() from public;
grant execute on function current_org() to authenticated, service_role;

do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name = 'organization_id'
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists org_isolation on %I', t);
    execute format('create policy org_isolation on %I as restrictive for all to authenticated using (organization_id = current_org()) with check (organization_id = current_org())', t);
  end loop;
end $$;
drop policy if exists org_isolation on organizations;
create policy org_isolation on organizations as restrictive for all to authenticated using (id = current_org()) with check (id = current_org());

-- ---- 4. Private storage with server-side limits (H5) ----
-- Files are reached only through signed URLs the API creates after its permission check. No storage.objects
-- policies are added for anon or authenticated, so nobody reads or writes a file directly.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('employee-documents', 'employee-documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png']),
  ('time-photos', 'time-photos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Where a document's file is: the server makes this path (<organization>/<employee>/<document id>); the person's
-- file name is only for display and never part of the path.
alter table employee_documents add constraint employee_documents_storage_path_shape
  check (storage_path is null or storage_path = organization_id::text || '/' || employee_id::text || '/' || id::text) not valid;

-- ---- 5. Single sign-on is tied to the company's own identity provider (H2) ----
-- Microsoft: the Entra tenant id. SAML: the Supabase SSO provider id. Google: unused (the verified domain is enough).
alter table organizations add column if not exists sso_idp_id text;
alter table organizations drop constraint if exists sso_idp_needed;
alter table organizations add constraint sso_idp_needed check (sso_provider not in ('microsoft', 'saml') or sso_idp_id is not null) not valid;

-- ---- 6. Sign-up waits for the email to be confirmed (H4) ----
-- A sign-up is held here until the person opens the link sent to their email; only then is the company created.

create table if not exists pending_signups (
  id          uuid primary key default gen_random_uuid(),
  email       text not null check (email = lower(email)),
  token_hash  text not null unique,              -- hex SHA-256 of the token in the email link
  payload     jsonb not null,                    -- the sign-up form
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '24 hours',
  used_at     timestamptz
);
create index if not exists pending_signups_expiry_idx on pending_signups (expires_at);
alter table pending_signups enable row level security;
revoke all on pending_signups from anon, authenticated;
-- Purge daily, e.g. with pg_cron: delete from pending_signups where expires_at < now() - interval '7 days';
