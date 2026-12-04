-- Maternity leave variants (RA 11210; docs/leave-rules.md, docs/ph-labor-compliance-review.md H1):
-- the case on a maternity request (105, 120 for a solo parent, 60 for a miscarriage), days given to the father or an
-- alternate caregiver, an unpaid extension of up to 30 days, and allocated maternity leave for the person who
-- receives the days. Additive, except that the "statutory leave is paid" check now allows the unpaid extension.

alter table leave_requests add column if not exists maternity_kind text;
alter table leave_requests add column if not exists allocated_days int;
alter table leave_requests add column if not exists allocated_to uuid references employees(id) on delete set null;
alter table leave_requests drop constraint if exists leave_requests_maternity_kind;
alter table leave_requests add constraint leave_requests_maternity_kind
  check (maternity_kind is null or maternity_kind in ('live_birth', 'solo_parent', 'miscarriage'));
alter table leave_requests drop constraint if exists leave_requests_allocation;
alter table leave_requests add constraint leave_requests_allocation
  check ((allocated_days is null or allocated_days between 0 and 7)
     and (allocated_to is null or coalesce(allocated_days, 0) > 0)
     and (coalesce(allocated_days, 0) = 0 or maternity_kind is distinct from 'miscarriage'));

-- The statutory-is-paid check came unnamed with the table (0004). Replace it with one that allows the extension.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'leave_types'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%statutory%paid%'
             and pg_get_constraintdef(oid) not ilike '%counts_as_sil%'
  loop
    execute format('alter table leave_types drop constraint %I', c.conname);
  end loop;
end $$;
alter table leave_types drop constraint if exists leave_types_statutory_paid;
alter table leave_types add constraint leave_types_statutory_paid
  check (not statutory or paid or name = 'Maternity leave extension');

-- The two new statutory leave types, for every company that has the statutory list, and the template new companies copy (0018).
insert into leave_types (organization_id, name, statutory, legal_basis, legal_min_days, days, accrual, calendar_days, min_service_months,
                         paid, convertible, carry_over_max, counts_as_sil, requires_document, who, description, active)
select o.id, v.name, true, v.legal_basis, v.days, v.days, 'per_event', v.calendar_days, 0, v.paid, false, 0, false, v.requires_document, v.who, v.description, true
from organizations o
cross join (values
  ('Maternity leave extension', 'RA 11210 Sec. 3', 30, true, false, 'Written notice at least 45 days before maternity leave ends',
   'Mothers after maternity leave for a live birth, if they choose', 'Up to 30 days without pay, starting the day after maternity leave ends.'),
  ('Allocated maternity leave', 'RA 11210 Sec. 6', 7, false, true, 'The mother''s written allocation',
   'The child''s father or an alternate caregiver, with days the mother gave from her maternity leave', 'On top of paternity leave. Paid in full.')
) as v(name, legal_basis, days, calendar_days, paid, requires_document, who, description)
where exists (select 1 from leave_types t where t.organization_id = o.id and t.name = 'Maternity leave' and t.statutory)
  and not exists (select 1 from leave_types t where t.organization_id = o.id and t.name = v.name);
