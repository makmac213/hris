# Security checkpoint

A review of the whole HRIS for exploits and vulnerabilities before real employee data goes in. Reviewed on 2026-12-01.

**Scope.** Everything on `main` plus the unmerged feature stack (loans, documents, discipline, performance, recruitment, benefits, offboarding, SaaS basics): the `/api/v1` pipeline, auth, services, both repositories, the 18 Supabase migrations, the web prototype and the dependencies. The review read the code and ran `npm audit`. It did not run against a live Supabase project, because none exists yet.

**Verdict.** The API's own permission rules are written carefully and hold up: every write looks the record up inside the caller's company first, request bodies are strict, nobody approves their own request, pay is hidden from managers, and the audit log can't be edited. The serious problems are at the edges that aren't built yet: the database has no access policies, the web app has no sign-in, single sign-on linking trusts any identity provider, and nothing limits request rates or sizes. **Don't load real employee data until every Critical and High item below is fixed.**

## Status

| Item | Status |
| --- | --- |
| C1, M7 | Fixed: migration `0019_security.sql` revokes every table, sequence and function grant from `anon` and `authenticated`, and adds a restrictive company isolation policy on every table. The API is the only way to the data; `userClient` is gone. |
| C2 | Fixed: sign-in, every page needs a session, the browser only receives what the person may see, every save goes through the API with the person's own session, and reports run on the server ([web-sign-in.md](web-sign-in.md)). `tests/web-saves.test.ts` runs the store's saves against the API. Still needs a run on a Supabase branch before launch. |
| H1 | Fixed: every child table has `organization_id` with a trigger that refuses a row whose parent is in another company. The repository is bound to one company and scopes every select, update, upsert and remove. |
| H2 | Fixed: SSO links only through the company's provider, with an email the provider verified, and for Microsoft only from the company's tenant (`ssoIdentityProblem` in `lib/saas.ts`). SAML waits for the provider id PinoyHRIS support sets. |
| H3 | Fixed: 1 MB body cap before reading, and rate limits per address, per token and on the open routes (`lib/server/ratelimit.ts`). Production needs the Upstash variables for shared counters. |
| H4 | Fixed: sign-up is two steps. `POST /signup` always answers the same and creates nothing; `POST /signup/confirm` creates the company from the emailed link and links the admin. Optional Turnstile. |
| H5 | Fixed: the server makes every path, uploads go through signed URLs, the stored file's real size and type (from its first bytes) are checked, and downloads are 60 second links. Buckets are private with size and type limits. |
| L1 | Fixed: time photos are uploaded to the person's own folder in the private bucket through a signed URL, and a record is accepted only with a path there that holds a real image (`lib/server/services/time.ts`, migration `0020_time_photos.sql`). |
| M1 | Fixed: admin and HR can't create, change or pay down their own loans, or change their own pay, pay items, payroll overrides, leave balance or employment record (`requireSomeoneElse` in `lib/server/context.ts`). Their own phone, preferred name and pronouns stay theirs to change. A company with nobody else in admin or HR is exempt until someone else is. |
| M2 | Fixed: new API key scopes `documents:read/write`, `documents:sensitive`, `discipline:read/write`, `benefits:read/write`, `offboarding:read/write` (migration `0021_scopes_and_audit.sql`). `employees:read` no longer reaches those records, and sensitive document types need `documents:sensitive`. |
| M3 | Fixed: the audit log records that free text and identifiers changed (candidates, interviews, discipline, exit interviews, documents, dependents, claims, reviews, leave reasons, time photo locations), shown as "(private)", without their values. Existing rows are scrubbed once. The log is kept 5 years and `purge_expired()` deletes older rows; nothing else can. |
| M4 | Fixed: a referral always answers "Thanks for the referral. HR will follow up.", whether or not the person already applied. A referral for an existing candidate never changes their details; for an open application it's noted in its history. |
| M5 | Fixed: HSTS, `nosniff`, `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy` on every response (`next.config.ts`), and a content security policy with a fresh nonce per page (`middleware.ts`, `lib/security-headers.ts`). Checked in a browser: the app hydrates and the theme script runs with no policy errors. |
| M6 | Fixed: zod 4.6 (with `patchOf` in `lib/server/validate.ts`, because zod 4's `.partial()` fills in defaults) and a postcss override. `npm audit` reports 0 vulnerabilities. CI runs types, tests, the build and `npm audit --audit-level=high`; Dependabot is on. |
| L2 to L7 | Fixed: discovery names the provider only (L2); HR sees their own offboarding case as the person does and can't handle it (L3); `lib/server` is marked `server-only` and `.env*` is ignored (L4); request ids are accepted only as UUIDs (L5); a SAML metadata URL must be a public https host name (L6); `purge_expired()` clears idempotency responses after 24 hours and is scheduled with pg_cron (L7). |
| Supabase run | Done on the halden-hris project (Singapore): all migrations applied, and the scope, audit privacy, append-only, purge and lockdown checks passed. `pg_cron` runs `purge_expired()` daily at 3:00 AM Manila. Migration `0022_function_search_path.sql` closes the security advisor's two warnings (function search paths, and `current_org()` callable by signed-in users). |

The fixes are covered by new tests in `tests/saas.test.ts` and `tests/documents.test.ts`. The Supabase parts (migration 0019, the repository, Storage and Auth calls) still need a run against a Supabase branch database before launch.

## Summary

| ID | Severity | Finding | Where |
| --- | --- | --- | --- |
| C1 | Critical | No row-level security policies; the planned user-session path would let any employee read tables directly | `supabase/migrations/*`, `lib/server/repo/supabase.ts` |
| C2 | Critical | The web app has no sign-in; every employee's data ships to the browser | `lib/store.ts`, `app/*` |
| H1 | High | Service-role reads load every company's rows and filter them in code; one table is never filtered | `lib/server/repo/supabase.ts` |
| H2 | High | Single sign-on links an account by email from any provider | `lib/server/auth.ts` |
| H3 | High | No rate limits and no request size limit | `lib/server/http.ts` |
| H4 | High | Sign-up reveals whether any email is in PinoyHRIS, and lets anyone squat a company email | `lib/server/services/saas.ts`, `lib/tenants.ts` |
| H5 | High | Document storage paths come from the client; no server-side file checks | `lib/server/services/documents.ts`, `lib/documents.ts` |
| M1 | Medium | Admin and HR can change their own loans and their own employment record | `lib/server/services/loans.ts`, `employees.ts` |
| M2 | Medium | API key scopes are too broad for sensitive records | `lib/server/context.ts` and services |
| M3 | Medium | Anonymized and private text survives in the append-only audit log | `migration 0010`, `lib/audit.ts` |
| M4 | Medium | Referrals reveal other candidates and can overwrite their details | `lib/recruitment.ts` |
| M5 | Medium | No security headers | `next.config.ts` |
| M6 | Medium | Vulnerable dependencies: postcss (through Next.js) and zod | `package.json` |
| M7 | Medium | Database functions can be called by anyone with the public key | `migrations 0005, 0009` |
| L1 to L7 | Low | Smaller items, listed at the end | |

## Critical

### C1. No row-level security policies

Every table has RLS turned on, but no migration creates a single policy; each one says "policies land with auth". Two consequences:

1. **Today, Supabase mode doesn't work for people.** A user's request uses their own token through RLS (`repoFor` with `userClient`), and with no policies every select returns nothing. The quick fix someone will be tempted to make, turning RLS off or adding `using (true)`, would expose everything.
2. **The design itself is risky.** The anon key is public (`NEXT_PUBLIC_SUPABASE_ANON_KEY`), so anyone signed in can call Supabase's REST endpoint directly with their own token and skip the API. Whatever RLS allows, they get, without the API's field filtering. For example, the directory needs every employee row, so a policy of "same company can read employees" would also hand every employee everyone's birth date, role and employment terms (the API's `employeeView` hides those, but RLS can't hide columns). The same goes for pay, documents and discipline cases.

**Fix (recommended).** Keep all data access on the server:

- Use the service-role client for every request, scoped to the caller's company in code (see H1 for making that scoping solid), and drop `userClient`.
- `revoke all on all tables in schema public from anon, authenticated;` and the same for sequences, so the REST endpoint returns nothing to browsers even with a valid token.
- Still add one RLS policy per table that limits rows to the caller's company (`organization_id = (select organization_id from employees where user_id = auth.uid())`), as a second wall if a grant is ever added back.
- Storage buckets (`employee-documents`, time photos) stay private, and files are reached only through short-lived signed URLs the API creates.

The alternative, full per-role RLS with column-level grants and views for the directory, is possible but doubles every permission rule in two languages.

### C2. The web app has no sign-in

The screens run on an in-browser store (`lib/store.ts`) seeded with the whole sample company, and "Prototype: view as" switches roles. Every permission in the UI is enforced in the browser only. That's right for a prototype, but it means the web app can't hold real data until step 3 of the rollout in [api.md](api.md#rollout) is done.

**Fix.** Before launch: Supabase Auth sign-in (cookie session through `@supabase/ssr`), and move every screen to server actions or route handlers that call the same services as `/api/v1`, so the browser only ever receives what the services return. Remove the "view as" switcher and the seed data from production builds.

## High

### H1. Service-role reads load every company and filter in code

For API keys, sign-in lookups and (after C1) every request, `SupabaseRepository.snapshot()` uses the service role. Tables with `organization_id` are filtered in SQL, but the 12 child tables in `EMPLOYEE_TABLES` (compensation, pay items, leave requests, time corrections, documents and others) are fetched **for every company** and then filtered in JavaScript by employee id. `onboarding_template_tasks` is never filtered, so an API key already receives other companies' onboarding templates.

Writes have the same weakness: `update`, `upsert` and `remove` filter only by id. Today every service looks the id up in the company's snapshot first, so this is safe, but one future endpoint that skips the lookup would write into another company.

Loading every company's rows on every request is also a performance and availability problem (see H3).

**Fix.**

- Add `organization_id` to every child table (backfilled from the employee), and filter every query by it in SQL.
- Make `SupabaseRepository` take the organization id in its constructor and add `.eq("organization_id", orgId)` to every select, update, upsert and remove, so scoping doesn't depend on each service.
- Filter `onboarding_template_tasks` through its template's company.
- Add a test with two companies that tries every route with the other company's ids.

### H2. Single sign-on links an account by email from any provider

On the first SSO sign-in, `linkSsoUser` links the Supabase user to the employee whose work email matches, if the email's domain is verified by a company. It doesn't check:

- that the provider is the one the company chose (`organizations.sso_provider`); any provider enabled in Supabase Auth is accepted;
- that the provider says the email is verified;
- for Microsoft, which Entra tenant the account comes from. Multi-tenant Microsoft apps have a known flaw ("nOAuth") where the email claim can be set by the account owner, which allows signing in as someone else.

Together, this can let an outsider take over an employee who hasn't signed in yet, at any company that uses SSO.

**Fix.** Link only when the provider matches the company's setting, the identity's email is verified, and, for Microsoft, the token's tenant id matches a tenant id the company saved with its SSO settings. For SAML, check the Supabase SSO provider id belongs to that company. Log every first link to the audit trail and email the person.

### H3. No rate limits and no request size limit

[api.md](api.md) says 600 requests a minute per token, "enforced at the edge once deployed"; nothing enforces it yet. The two open routes, `POST /signup` and `POST /auth/discover`, need no token at all. The pipeline reads the whole body with `req.text()` with no cap, and every request loads the whole company (more, before H1 is fixed). Zod 3 also has a memory exhaustion advisory for very large arrays (M6).

**Fix.**

- Reject bodies over 1 MB before reading them (check `content-length`, then cap the stream). Time photos are uploaded to Storage, so the API only receives a path.
- Rate limit per token and per IP in `middleware.ts` with a shared store (for example Upstash Redis), with tighter limits on `/signup` and `/auth/discover` (around 5 a minute per IP), plus Vercel's firewall rules.
- Add a CAPTCHA (Cloudflare Turnstile) to sign-up.

### H4. Sign-up reveals emails and allows squatting

`POST /signup` checks the admin's work email against **every company** and answers "This email already belongs to someone in PinoyHRIS". Anyone can use it to test whether an email works at a PinoyHRIS customer. It also creates the company and its admin before anyone proves they own the email, so anyone can register `ceo@bigcorp.com` and block BigCorp from signing up with it.

**Fix.** Make sign-up two steps: send a magic link first, and create the company only when it's clicked, from the verified session. Answer every sign-up the same way ("Check your email"), and if the email is already in use, say so in the email instead of on screen. Expire unconfirmed sign-ups after 24 hours.

### H5. Document storage paths come from the client

`POST /employees/{id}/documents` accepts `storage_path` from the caller and saves it as is. When downloads are built, an employee could point their own document at another person's file, or another company's, and download it through their own record. When no path is sent, the server builds one from the raw file name, so a name like `../../other-org/x.pdf` also escapes the folder. There is no actual upload yet: the server stores only the file name and the size the client reports, and the "PDF, JPG or PNG, up to 10 MB" rule exists only in the browser's file picker.

**Fix.**

- Remove `storage_path` from the request body. The server makes the path: `<organization>/<employee>/<document id>`, never including the file name. Keep the display name in its own column.
- Upload through a signed upload URL the API creates for that exact path, then confirm it server side: real size, and file type from the first bytes (PDF, JPEG, PNG only), not the extension.
- Downloads through signed URLs that expire in about 60 seconds, created only after the 201 file permission check, sent with `Content-Disposition: attachment`.
- Scan uploads for malware before they're marked submitted, if budget allows.
- The same rules apply to time photos (L1), claim receipts and resumes when those get real uploads.

**CSV import:** the only CSV import (shift codes) parses in the browser and goes through the same validators as the form, so it has no server-side risk today. When it moves to the server, apply the same size cap and keep the validators. CSV export already guards against spreadsheet formula injection (`lib/reports/csv.ts`).

## Medium

### M1. Admin and HR can change their own loans and record

Most decisions already refuse the person's own record (requests, claims, dependents, documents, discipline). Loans don't: an HR user can pause or stop the deductions on their own company loan (`PATCH /loans/{id}`) or record an "adjustment" payment that clears it (`POST /loans/{id}/payments`). They can also regularize, separate or edit their own employee record through the employee endpoints.

**Fix.** Refuse these when the loan or employee is the caller's own, with the same message the other modules use ("Someone else in admin or HR..."). Add the cases to the tests.

### M2. API key scopes are too broad for sensitive records

An API key counts as admin within its scopes. `employees:read` alone returns full discipline cases, every 201 file including documents marked sensitive (medical, government ids), claims, dependents and offboarding cases with exit interviews. A key meant for a BI tool or a directory sync shouldn't see those.

**Fix.** Add narrower scopes: `documents:read`, `discipline:read`, `benefits:read`, `offboarding:read`. Keep sensitive document types out of API keys entirely unless a scope says so.

### M3. Anonymized and private text survives in the audit log

The audit log is append only, which is right, but it stores the first 120 characters of every changed field. That includes candidate names and emails, interview notes, discipline narratives, exit interviews and document reference numbers (TIN, SSS). When recruitment anonymizes a candidate after the retention period, the audit log still has their details, and nobody can delete them. Under the Data Privacy Act, personal data must not be kept longer than its purpose needs.

**Fix.** In `audit_row()` and `lib/audit.ts`, record that free-text and identifier fields changed, without their values (a list per table). Set a retention period for the audit log (for example 5 years, matching payroll records) and purge older rows with a job that runs as a dedicated role.

### M4. Referrals reveal other candidates

Any employee can refer someone. If the email belongs to an existing candidate who already applied, the error says "Ana Reyes already applied for this opening", which tells the employee who is applying. A referral for an existing candidate also overwrites their phone, resume name and future-contact consent.

**Fix.** Answer with a neutral message ("Thanks, HR will follow up") in every case, and don't change an existing candidate from a referral; attach the referral to them instead.

### M5. No security headers

`next.config.ts` sets none. Add, for every route:

- `Content-Security-Policy`: `default-src 'self'`, fonts from Google Fonts, `frame-ancestors 'none'`; move the theme boot script to a nonce or hash.
- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(self), geolocation=(self), microphone=()` (Record Time needs the camera and location).

### M6. Vulnerable dependencies

`npm audit` reports:

| Package | Advisory | Exposure | Fix |
| --- | --- | --- | --- |
| postcss 8.4.31 (inside `next`) | GHSA-6g55-p6wh-862q, GHSA-r28c-9q8g-f849 (high), GHSA-qx2v-qp2m-jg93, GHSA-fxqj-rqcc-2cmp | Build time only, on our own CSS, so low in practice | `"overrides": { "postcss": "^8.5.23" }` in `package.json`, no Next.js upgrade needed |
| zod 3.25.76 | GHSA-mrhx-c7xc-m3w5 (high): memory exhaustion on oversized arrays | Every API body | The 1 MB body cap (H3) removes most of the risk; plan the move to zod 4 |

`next` 15.5.29 itself has no open advisory. Add `npm audit --audit-level=high` and Dependabot to CI.

### M7. Database functions can be called with the public key

Postgres lets everyone execute new functions by default. `record_punch(p_org, p_employee, ...)` and `decide_correction(p_request, p_decider, ...)` can be called through Supabase's REST endpoint by anyone with the anon key. They run with the caller's rights, so RLS currently blocks them, but `decide_correction` trusts the decider id it's given, so once policies exist a manager could record a decision in someone else's name.

**Fix.** `revoke execute on all functions in schema public from public, anon, authenticated;` then grant only what the server role needs. Take the decider from `auth.uid()` or the API's `app.actor_id`, never from a parameter.

## Low

- **L1. Time photo paths aren't checked.** `photo_path` on a time record can be any string and is shown as an image to managers and HR, so an outside URL would reveal their IP addresses to whoever set it. Accept only a storage key in the person's own folder.
- **L2. `/auth/discover` names the company** that owns a domain. Return the provider only.
- **L3. HR sees their own exit interview and final pay** on their own offboarding case. Discipline already hides a person's own case from them as HR; do the same for offboarding.
- **L4. Server code isn't marked server-only.** Add `import "server-only"` to `lib/server/*`, and add `.env*` to `.gitignore` before anyone creates one.
- **L5. `X-Request-Id` is copied from the client** into logs and responses. Accept it only if it's a UUID, otherwise make one.
- **L6. SAML metadata URL.** When the server starts fetching it, block private and link-local addresses (SSRF) and follow no redirects. The URL is now refused unless it's https on a public host name; the fetcher must still check the resolved address.
- **L7. Idempotency storage keeps full responses**, which can include personal data, for 24 hours. Make sure the purge job from migration 0005 is scheduled.

## What passed

- **Tokens.** Supabase sessions are verified with Supabase on every request (`auth.getUser`), and offboarded people are refused each time, so leaving takes effect at once. API keys have 192 bits of randomness, are stored as SHA-256 hashes and shown once. Development tokens are off in production.
- **Mass assignment.** Request bodies use strict zod schemas, so unknown fields are refused. Nobody can set their own `role`, `organization_id`, status or pay through an update.
- **Object-level access.** Every read and write looks the record up in the caller's company first, then checks the person: own records, direct reports where allowed, admin and HR. Records you can't see answer "not found" rather than "forbidden".
- **Separation of duties.** Nobody approves their own leave, overtime, correction, claim, dependent or document, or handles their own discipline case.
- **Pay privacy.** Payslips, loans and final pay are visible to the person, admin and HR only, never managers.
- **Injection.** No SQL is built from strings; supabase-js parameterizes queries, and the one dynamic SQL function (`copy_tenant_defaults`) uses a fixed table list. React escapes all output, and the only raw HTML is the static theme script. CSV exports quote formula characters.
- **CSRF.** The API uses `Authorization: Bearer` headers, not cookies, so it isn't exposed to CSRF. When the web app moves to cookie sessions (C2), use server actions (Next.js checks their origin) or check `Origin` on route handlers.
- **Audit.** The audit log is append only and written by a database trigger, and issued payslips can't be changed.
- **Secrets.** No keys or passwords in the code or the git history.

## Data Privacy Act (RA 10173)

An HRIS holds sensitive personal information under the Act: government ids, health records, discipline, dependents, and time photos with GPS. PinoyHRIS is a personal information processor for each customer, who is the controller. Not legal advice, but these are the usual obligations to plan for before launch:

- **Register with the National Privacy Commission** and appoint a Data Protection Officer (NPC Circular 2022-04 thresholds and who must register: [privacy-program.md](privacy-program.md#registration-and-the-data-protection-officer)).
- **A data processing agreement** with every customer, covering security, subprocessors (Supabase, Vercel) and deletion at the end of the contract. Outline: [privacy-program.md](privacy-program.md#processing-agreement-with-each-customer). Security measures mapped against NPC Circular 2023-06 there too.
- **Breach notification** to the NPC and the people affected within 72 hours of knowing, and the full report within 5 days of discovery, which a pending request doesn't pause (NPC Advisory No. 2026-02). PinoyHRIS tells each customer within 24 hours. Runbook: [privacy-program.md](privacy-program.md#breach-response-runbook).
- **Privacy notice** inside the app, including why time photos and GPS are collected, and how long they're kept. Built: [privacy.md](privacy.md).
- **Data subject rights:** each person can download their own data and ask for corrections. The employee profile and 201 file cover most of it; add an export.
- **Retention schedules** for each kind of record (payroll at least 3 years under the Labor Code, candidates per the recruitment setting, time photos much shorter), enforced by jobs. Time photos: built, 180 days by default, deleted from Punch rules or the API ([privacy.md](privacy.md)); a scheduled job is still to do.
- **Where data lives:** pick the Supabase region closest to the Philippines (Singapore) and list it in the processing agreement.
- **Encryption:** Supabase encrypts disks; also encrypt government id numbers and bank details at the column level (Supabase Vault) once those fields exist.

## Order of work

1. **Before any real data:** C1, C2, H1, H2, H5 (these change the data layer and sign-in, so they belong together with step 2 and 3 of the rollout in [api.md](api.md#rollout)).
2. **Before opening sign-up to the public:** H3, H4, M5, M6, M7.
3. **Soon after:** M1 to M4, then the Low items.
4. **Every release:** `npm audit` in CI, the two-company isolation test from H1, and a short review of any new endpoint against this page.

## Notes from the review

- 7 of the 241 tests fail on today's date (for example "already timed in since 8:59 AM" on the time record test). They look date-dependent rather than security related; they should be checked in the feature thread.
