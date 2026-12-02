-- Time photos (docs/security-audit.md, L1). A device record's photo is a key in the private time-photos bucket,
-- inside the person's own folder (<organization>/<employee>/<upload id>), never an outside URL. The API makes the path
-- and checks the stored file is a real image (lib/server/services/time.ts); this keeps any other writer to the same shape.
-- Not valid: rows from before this migration are left as they are.

alter table time_records add constraint time_records_photo_path_shape
  check (
    photo_path is null
    or photo_path ~ ('^' || organization_id::text || '/' || employee_id::text || '/[A-Za-z0-9-]{1,64}$')
  ) not valid;
