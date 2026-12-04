# Employee documents (201 file)

Every employee's personnel file: the documents the company needs from them, which ones are in, checked, missing or about to expire, and who can see them. "201 file" is what Philippine HR calls it.

## Document types

The company keeps a list of document types. Each one says whether it's required, when it's due, whether it expires, and who can see it. PinoyHRIS ships with the usual Philippine list, and HR can change it under **Documents, Document types**.

| Type | Category | Required | Due | Expires | Private |
| --- | --- | --- | --- | --- | --- |
| Employment contract | Contract | Everyone | Start date | No | No |
| Probation standards, signed | Contract | Philippines | Start date | No | No |
| Code of conduct acknowledgement | Policy | Everyone | 7 days after start | No | No |
| Government ID | Identity | Everyone | Start date | Yes, by the ID's own date | Yes |
| PSA birth certificate | Identity | Philippines | 30 days after start | No | Yes |
| SSS number (E-1 or ID) | Government | Philippines | Start date | No | Yes |
| TIN (BIR 1902 or ID) | Government | Philippines | Start date | No | Yes |
| PhilHealth number (MDR) | Government | Philippines | 30 days after start | No | Yes |
| Pag-IBIG MID number | Government | Philippines | 30 days after start | No | Yes |
| NBI clearance | Clearance | Philippines | Start date | 12 months | Yes |
| Pre-employment medical | Medical | Philippines | Start date | 12 months | Yes |
| Diploma or transcript | Education | Optional | | No | No |
| BIR 2316 from previous employer | Tax | Optional | 30 days after start | No | Yes |
| Certificate of employment, previous employer | Employment history | Optional | | No | No |

- **Required:** everyone, Philippine staff only (people at a branch in a Philippine region), or optional.
- **Due:** days from the start date. Negative means before day one.
- **Expires:** a default validity in months. The date on the document wins if HR enters one.
- **Private:** government IDs, medical results and tax forms are sensitive personal information under the Data Privacy Act (RA 10173). Only the person, admin and HR see them. Managers never do.
- **Employees can upload:** on by default. Turn it off for documents only HR issues, like the contract.

## Status of each requirement

For each person and each required type:

| Status | Meaning |
| --- | --- |
| Verified | HR checked it |
| Waiting for review | The employee uploaded it; HR hasn't checked it |
| Returned | HR sent it back with a note; the employee uploads again |
| Missing | Not in yet, and not yet due |
| Overdue | Not in, and past its due date |
| Expiring | Verified, but expires within 30 days |
| Expired | Past its expiry date |

A person's 201 file is complete when every required type is verified and nothing has expired. Completeness is shown as "9 of 11".

Uploading a new version keeps the old one as history. The newest one that wasn't returned is the current one.

### Probation standards

Labor Code Art. 296 says the standards for becoming regular must be made known at the start, or the employee is regular from day one. When HR verifies the signed probation standards, PinoyHRIS fills in the date the standards were given on the employee's terms, if it was empty. The probation alerts on the Employment tab use that date.

## Who does what

| | Employee | Manager | Admin, HR |
| --- | --- | --- | --- |
| See their own file | Yes | | |
| See someone else's | | No | Yes |
| Upload | Their own, for types that allow it; goes to review | | Anyone's; verified at once |
| Verify or return | | | Yes, never their own |
| Change document types | | | Yes |

## Expiry alerts

- The Documents page lists everything overdue, expiring within 30 days, or expired, and the uploads waiting for review. The sidebar count is the review queue.
- **Notifications:** the person is told when one of their documents expires within 30 days or has expired, and when HR returns an upload. Admin and HR get one weekly summary of what's overdue, expiring and expired. A daily job calls `POST /document-alerts/run`; it only sends what hasn't been sent already.

## Files

Files go to a private Supabase Storage bucket, `employee-documents`, under `<organization>/<employee>/<id>-<file name>`. The table keeps the path, name and size. Files are opened through short-lived signed links. In the prototype the file itself isn't kept, only its name and size.

## API

| Method and path | What | Who |
| --- | --- | --- |
| `GET /document-types` | The company's document types | Anyone |
| `POST /document-types`, `PATCH /document-types/{id}` | Add or change a type | Admin, HR |
| `GET /employees/{id}/documents` | Requirements with their status, and every document | The person, admin, HR |
| `POST /employees/{id}/documents/uploads` | `{ name, size_bytes }`: a signed URL to upload the file to. PDF, JPG or PNG, up to 10 MB. The server picks the path | The person, admin, HR |
| `POST /employees/{id}/documents` | Add a document from its `upload_id` once the file is uploaded. The server reads the stored file's real size and checks its type from its first bytes | The person for types that allow it; admin, HR |
| `GET /documents/{id}/download` | A download link that expires in 60 seconds | The person, admin, HR. Never managers |
| `POST /documents/{id}/review` | Verify, or return with a note; set the issue and expiry dates | Admin, HR, never their own |
| `GET /document-alerts` | Overdue, expiring, expired and waiting for review, across the company. Filter: `state` | Admin, HR |
| `POST /document-alerts/run` | Send the expiry notifications that are due | Admin, HR, or an API key with `documents:write` |

API keys need `documents:read` or `documents:write`. Sensitive document types also need `documents:sensitive`.

## Data

Migration `0012_documents.sql`:

- `document_types`: the company's list.
- `employee_documents` gains `type_id`, `status`, `issued_on`, `expires_on`, `reference_no`, `uploaded_by`, `reviewed_by`, `reviewed_at`, `review_note`, and more categories.
- New notification kinds: `document_expiring`, `document_expired`, `document_returned`, `documents_summary`.

## Not yet

- Signed download links and virus scanning on upload (needs the Supabase project).
- Retention: how long to keep a former employee's file, and disposal.
- Logging each time someone opens a private document.
- Asking for a document by email.
