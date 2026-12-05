-- Demo companies (docs/demo-company.md): a sample company people can sign in to and explore,
-- loaded and wiped by scripts/demo-company.ts. Only a company marked is_demo can be loaded or deleted this way.
--
-- Payslips and the audit log refuse deletes, and every write leaves an audit row. A demo company comes with its
-- own sample history and is wiped whole on reset, so the two functions below set app.demo_company to the
-- company's id for their own transaction, and the three triggers let that one company through.

alter table organizations add column if not exists is_demo boolean not null default false;

-- audit_row as in 0021, plus the demo company check.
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
  -- Loading or deleting a demo company writes no audit rows.
  if current_setting('app.demo_company', true) = org::text then return coalesce(new, old); end if;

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

create or replace function audit_log_append_only() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' and current_setting('app.audit_purge', true) = 'on' and old.at < now() - interval '5 years' then
    return old;
  end if;
  if tg_op = 'DELETE' and current_setting('app.demo_company', true) = old.organization_id::text then
    return old;
  end if;
  raise exception 'audit_log is append only';
end $$;

create or replace function payslips_read_only() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' and current_setting('app.demo_company', true) = old.organization_id::text then
    return old;
  end if;
  raise exception 'Issued payslips can''t be changed. Make a payroll adjustment in an open period instead.';
end $$;

-- Loads a whole demo company in one transaction.
--   plan.organization: the organizations row. is_demo is always set.
--   plan.steps, in order: { "table", "op": "insert", "rows" } or { "table", "op": "update", "column", "rows": [{ "id", <column> }] }.
--   Updates fill in references that point forward, such as an employee's manager or a department's head.
-- Every row must carry the company's organization_id, and only tables with that column are accepted.
create or replace function load_demo_company(plan jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  org   uuid := (plan -> 'organization' ->> 'id')::uuid;
  step  jsonb;
  t     text;
  col   text;
  cols  text;
  bad   bigint;
begin
  if org is null then raise exception 'load_demo_company: plan.organization.id is missing'; end if;
  insert into organizations select * from jsonb_populate_record(null::organizations, (plan -> 'organization') || jsonb_build_object('is_demo', true));
  perform set_config('app.demo_company', org::text, true);

  for step in select * from jsonb_array_elements(plan -> 'steps') loop
    t := step ->> 'table';
    if not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'organization_id') then
      raise exception 'load_demo_company: % is not a company table', t;
    end if;
    select count(*) into bad from jsonb_array_elements(step -> 'rows') r where r ->> 'organization_id' is distinct from org::text;
    if bad > 0 then raise exception 'load_demo_company: % rows in % belong to another company', bad, t; end if;
    continue when jsonb_array_length(step -> 'rows') = 0;

    if step ->> 'op' = 'insert' then
      -- Only the columns the rows name, so a column they leave out keeps its default.
      select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into cols
      from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = t
        and exists (select 1 from jsonb_array_elements(step -> 'rows') r where r ? c.column_name);
      execute format('insert into %I (%s) select %s from jsonb_populate_recordset(null::%I, $1)', t, cols, cols, t) using step -> 'rows';
    elsif step ->> 'op' = 'update' then
      col := step ->> 'column';
      if not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = col) then
        raise exception 'load_demo_company: % has no column %', t, col;
      end if;
      execute format('update %I x set %I = s.%I from jsonb_populate_recordset(null::%I, $1) s where x.id = s.id and x.organization_id = $2', t, col, col, t)
        using step -> 'rows', org;
    else
      raise exception 'load_demo_company: unknown op %', step ->> 'op';
    end if;
  end loop;

  perform set_config('app.demo_company', '', true);
  return org;
end $$;

-- Deletes a demo company and everything in it, its payslips and audit log included. Refuses any other company.
create or replace function delete_demo_company(org uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from organizations where id = org and is_demo) then
    raise exception 'delete_demo_company: % is not a demo company', org;
  end if;
  perform set_config('app.demo_company', org::text, true);
  delete from organizations where id = org;
  perform set_config('app.demo_company', '', true);
end $$;

revoke all on function load_demo_company(jsonb) from public, anon, authenticated;
revoke all on function delete_demo_company(uuid) from public, anon, authenticated;
grant execute on function load_demo_company(jsonb) to service_role;
grant execute on function delete_demo_company(uuid) to service_role;
