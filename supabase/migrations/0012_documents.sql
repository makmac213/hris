-- The 201 file (docs/documents.md): document types with their rules, and review and expiry on each document.
-- Files live in the private Storage bucket 'employee-documents', at <organization>/<employee>/<id>-<file name>.

create table document_types (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null references organizations(id) on delete cascade,
  name                      text not null,
  category                  text not null check (category in ('contract', 'identity', 'government', 'clearance', 'medical', 'education', 'employment', 'tax', 'policy', 'other')),
  description               text,
  required                  text not null default 'all' check (required in ('all', 'ph', 'optional')),
  due_days                  integer not null default 0 check (due_days between -90 and 365),
  validity_months           integer check (validity_months between 1 and 120),
  sensitive                 boolean not null default false, -- Data Privacy Act: the person, admin and HR only
  employee_can_upload       boolean not null default true,
  sets_probation_standards  boolean not null default false, -- verifying it fills employees.standards_given_on (Art. 296)
  active                    boolean not null default true,
  unique (organization_id, name)
);

create type document_status as enum ('submitted', 'verified', 'rejected');

alter table employee_documents drop constraint if exists employee_documents_category_check;
alter table employee_documents
  add constraint employee_documents_category_check check (category in ('contract', 'identity', 'government', 'clearance', 'medical', 'education', 'employment', 'tax', 'policy', 'other')),
  add column type_id      uuid references document_types(id),
  add column uploaded_by  uuid references employees(id),
  add column status       document_status not null default 'verified',
  add column issued_on    date,
  add column expires_on   date,
  add column reference_no text,
  add column reviewed_by  uuid references employees(id),
  add column reviewed_at  timestamptz,
  add column review_note  text,
  add constraint employee_documents_dates check (expires_on is null or issued_on is null or expires_on >= issued_on),
  add constraint employee_documents_returned_note check (status <> 'rejected' or review_note is not null),
  add constraint employee_documents_not_own_review check (reviewed_by is null or reviewed_by <> employee_id);
create index employee_documents_type_idx on employee_documents (employee_id, type_id, uploaded_at desc);
create index employee_documents_expiry_idx on employee_documents (expires_on) where expires_on is not null;

-- New notification kinds.
alter type notification_kind add value if not exists 'document_expiring';
alter type notification_kind add value if not exists 'document_expired';
alter type notification_kind add value if not exists 'document_returned';
alter type notification_kind add value if not exists 'documents_summary';

alter table document_types enable row level security;
-- Policies come with the rest of RLS (docs/api.md, "Rollout"):
--   document_types: anyone in the organization reads; admin and HR write.
--   employee_documents: the person, admin and HR read. Managers don't. The person inserts with status 'submitted'
--   for types where employee_can_upload; admin and HR insert and update.
--   storage.objects in 'employee-documents': same rule, on the employee id in the path.

create trigger document_types_audit after insert or update or delete on document_types for each row execute function audit_row();
-- employee_documents is already audited (migration 0010).
