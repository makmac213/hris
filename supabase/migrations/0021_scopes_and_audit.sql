-- Security audit M2: sensitive records get their own API key scopes, so a key with employees:read alone (a directory
-- sync, a BI tool) no longer sees 201 files, discipline, claims, dependents or offboarding. documents:sensitive adds
-- government ids, medical results and clearances.
alter table api_keys drop constraint if exists api_keys_scopes_check;
alter table api_keys add constraint api_keys_scopes_check check (scopes <@ array[
  'employees:read', 'employees:write', 'time:write', 'requests:read', 'requests:write',
  'payroll:read', 'payroll:write', 'leave:read', 'schedule:read', 'schedule:write', 'reports:read',
  'documents:read', 'documents:write', 'documents:sensitive', 'discipline:read', 'discipline:write',
  'benefits:read', 'benefits:write', 'offboarding:read', 'offboarding:write']::text[]);

-- Security audit M3: the audit log is append only, so it must not keep what other records are allowed to forget
-- (a candidate anonymized after the retention period) or never needed to keep (interview notes, discipline narratives,
-- exit interviews, government id numbers). For these fields it records that they changed, not their values.
-- Same list as PRIVATE in lib/audit.ts.
create or replace function audit_private(t text, k text) returns boolean language sql immutable as $$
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
    else array[]::text[]
  end)
$$;

create or replace function audit_shown(t text, k text, v jsonb) returns jsonb language sql immutable as $$
  select case
    when v is null or v = 'null'::jsonb then null
    when audit_private(t, k) then to_jsonb('(private)'::text)
    else audit_value(k, v)
  end
$$;

create or replace function audit_row() returns trigger language plpgsql security definer set search_path = public as $$
declare
  old_j   jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  new_j   jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  row_j   jsonb := coalesce(new_j, old_j);
  diff    jsonb := '[]';
  k       text;
  actor   uuid := nullif(current_setting('app.actor_id', true), '')::uuid;
  label   text := nullif(current_setting('app.actor_label', true), '');
  org     uuid := (coalesce(new_j, old_j) ->> 'organization_id')::uuid;
begin
  if org is null and row_j ? 'employee_id' then
    select e.organization_id into org from employees e where e.id = (row_j ->> 'employee_id')::uuid;
  end if;
  if org is null then return coalesce(new, old); end if;

  if actor is null then
    select e.id into actor from employees e where e.user_id = auth.uid();
  end if;
  if label is null then
    select coalesce(e.preferred_name, e.first_name) || ' ' || e.last_name into label from employees e where e.id = actor;
  end if;

  for k in select jsonb_object_keys(coalesce(new_j, '{}') || coalesce(old_j, '{}')) loop
    continue when k in ('updated_at', 'created_at', 'organization_id', 'id', 'data');
    if tg_op = 'UPDATE' and (old_j -> k) is not distinct from (new_j -> k) then continue; end if;
    diff := diff || jsonb_build_array(jsonb_build_object(
      'field', k,
      'from', audit_shown(tg_table_name, k, old_j -> k),
      'to',   audit_shown(tg_table_name, k, new_j -> k)));
  end loop;
  if tg_op = 'UPDATE' and jsonb_array_length(diff) = 0 then return new; end if;

  insert into audit_log (organization_id, actor_id, actor_label, action, entity, entity_id, summary, changes)
  values (
    org, actor, coalesce(label, 'System'),
    case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'delete' end::audit_action,
    tg_table_name, coalesce(row_j ->> 'id', row_j ->> 'employee_id', org::text)::uuid,
    initcap(replace(tg_table_name, '_', ' ')) || ' ' || lower(case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end),
    case when tg_op = 'UPDATE' then diff else '[]' end);
  return coalesce(new, old);
end $$;

-- Values already logged before this migration: hide the private ones once. The append-only trigger is paused for it.
alter table audit_log disable trigger audit_log_no_update;
update audit_log a set changes = (
  select coalesce(jsonb_agg(case when audit_private(a.entity, c ->> 'field')
    then jsonb_build_object('field', c ->> 'field', 'from', audit_shown(a.entity, c ->> 'field', c -> 'from'), 'to', audit_shown(a.entity, c ->> 'field', c -> 'to'))
    else c end), '[]'::jsonb)
  from jsonb_array_elements(a.changes) c)
where exists (select 1 from jsonb_array_elements(a.changes) c where audit_private(a.entity, c ->> 'field'));
alter table audit_log enable trigger audit_log_no_update;

-- Retention: the audit log is kept 5 years (payroll records need at least 3 under the Labor Code), then purged.
-- Only purge_expired() may delete, and only rows past that age; nothing can edit a row.
create or replace function audit_log_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('app.audit_purge', true) = 'on' and old.at < now() - interval '5 years' then
    return old;
  end if;
  raise exception 'audit_log is append only';
end $$;

-- Security audit L7 and M3: the daily purge for everything with a retention period. Idempotency keys keep whole
-- responses (which can hold personal data) for 24 hours; unconfirmed sign-ups for 7 days; the audit log 5 years.
create or replace function purge_expired() returns void language plpgsql security definer set search_path = public as $$
begin
  delete from api_idempotency where created_at < now() - interval '24 hours';
  delete from pending_signups where expires_at < now() - interval '7 days';
  perform set_config('app.audit_purge', 'on', true);
  delete from audit_log where at < now() - interval '5 years';
  perform set_config('app.audit_purge', 'off', true);
end $$;
revoke execute on function purge_expired() from public, anon, authenticated;
revoke execute on function audit_private(text, text), audit_shown(text, text, jsonb) from public, anon, authenticated;

-- Supabase has pg_cron; enable it in the dashboard (Database, Extensions) and this schedules the purge at 03:00 Manila.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('halden-purge-expired', '0 19 * * *', 'select purge_expired()');
  end if;
end $$;
