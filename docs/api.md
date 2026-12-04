# REST API plan (v1)

PinoyHRIS needs an API for things the web app can't do on its own: a mobile app, biometric and time devices, and integrations with banks, accounting and other HR systems. It's served by the same Next.js app, at `/api/v1`, using the same server code as the web screens. The rules are enforced once, on the server, no matter how a request comes in.

## Shape

```
Browser (web app) ──server actions──┐
Mobile app ──────────────┐          │
Time devices ────────────┼─ /api/v1 ┼─► services (lib/server/services) ─► repository ─► Supabase Postgres (service role, scoped per company)
Integrations ────────────┘          │         │                                   └► in-memory store (dev, tests)
                                    │         └─ payroll, leave, final pay and tax engines (lib/*.ts, unchanged)
```

- **Services** (`lib/server/services/`) hold every operation: who may do it, input checks, and the data it changes. Route handlers and server actions are thin wrappers around them.
- **Repository** (`lib/server/repo/`) is the only code that touches storage. There are two implementations:
  - `memory`: seeded from `lib/mock-data.ts`, used for development, tests and demos.
  - `supabase`: supabase-js, against the migrations in `supabase/migrations/`.

  `PINOYHRIS_DATA=memory|supabase` picks one. Switching to Supabase needs no code change: set the environment variables listed under Configuration.
- **Engines** (`lib/payroll.ts`, `lib/leave.ts`, `lib/finalpay.ts`, `lib/yearend.ts`) are pure functions, so they run on the server as they are.

## Authentication

Every request sends `Authorization: Bearer <token>`. There are two kinds of token:

| Token | Who | How it's checked | Acts as |
| --- | --- | --- | --- |
| User session (Supabase JWT) | People using the mobile app or a client on their behalf | Verified by Supabase Auth, mapped to an employee by `employees.user_id` | That employee, with their role (admin, HR, manager, employee) |
| API key `hk_live_…` | Servers and devices: a payroll bank file job, a biometric terminal | SHA-256 hash looked up in `api_keys`; revoked or expired keys fail | The organization, limited to the key's scopes |

- **Scopes:** API keys carry only the scopes they need:
  - `employees:read`, `employees:write`
  - `time:write`
  - `requests:read`
  - `payroll:read`, `payroll:write`
  - `leave:read`
  - `schedule:read`, `schedule:write` (a workforce management tool)
  - `reports:read` (a BI tool or a data warehouse): every report except the audit trail
  - Sensitive records need their own scope; `employees:read` doesn't cover them:
    - `documents:read`, `documents:write` for 201 files. Government ids, medical results, clearances and other document types marked sensitive also need `documents:sensitive`; without it the key sees whether the requirement is met, not the document.
    - `discipline:read`, `discipline:write`
    - `benefits:read`, `benefits:write` (claims and dependents)
    - `offboarding:read`, `offboarding:write`
- **Keys are shown once** when created. Only the hash is stored, along with the first 12 characters for display.
- **Development tokens:** in memory mode only, outside production, `Bearer dev:<employee_id>` signs in as that person. The app refuses to start with dev tokens when `NODE_ENV=production`.

### Permissions

These are the same rules as the web app. Admin and HR don't change their own loans, pay, pay items, leave balance or employment record while someone else in admin or HR can (only their own phone, preferred name and pronouns).

- Admin and HR can see and change everything in their organization.
- A manager sees their direct reports. Requests are decided by the person's direct supervisor or by an approver role: admin always, HR and operations when turned on ([approvals.md](approvals.md)).
- Operations sees and changes everyone's schedule, and nothing about pay or HR records.
- Everyone sees and files their own records.
- Nobody approves their own request.
- Pay is visible only to the person and to admin and HR, not to managers.

## Conventions

- **JSON only.** Field names are `snake_case`, the same as the database columns. Dates are `YYYY-MM-DD`; instants are ISO 8601 with an offset. Money is a number in pesos with 2 decimals.
- **Versioning:** `/api/v1` is frozen once published. New optional fields can be added; anything else needs `/api/v2`. Clients must ignore fields they don't know.
- **Lists** return `{ "data": [...], "next_cursor": "..." | null }`. Pass `?limit=` (1–200, default 50) and `?cursor=`. Filters are query parameters.
- **Errors** use one envelope and the matching HTTP status:

  ```json
  { "error": { "code": "validation_failed", "message": "The last day can't be before the first.", "details": { "end_date": "The last day can't be before the first." } } }
  ```

  The codes are:
  - `unauthenticated` (401)
  - `forbidden` (403)
  - `not_found` (404)
  - `validation_failed` (422)
  - `conflict` (409), used for things like a decided request, or a date in a finalized payroll period
  - `payment_required` (402): the account is read-only until an invoice is paid or a plan is chosen. Recording time and billing still work. See [saas.md](saas.md#plans-and-billing).
  - `rate_limited` (429)
  - `payload_too_large` (413): bodies are capped at 1 MB; files go to Storage through signed URLs
  - `internal` (500)
- **Idempotency:** `POST` requests accept an `Idempotency-Key` header. A retry with the same key returns the first response instead of doing the work twice. This matters for time devices on poor connections. Keys are kept for 24 hours.
- **Server time:** the server sets `recorded_at` on a time record from a person. Only an API key with `time:write` can send `recorded_at`, for devices that queue punches offline. Each such record is marked `source: "device"` and kept in the audit trail.
- **Request IDs:** every response has `X-Request-Id`, for support.
- **Rate limits:** 600 requests a minute per token, 1,200 per address, and tighter on the routes that need no token: 5 sign-ups a minute (20 an hour), 10 confirmations and 20 discovery lookups a minute per address. A 429 response carries `Retry-After`. Counts are shared through Upstash Redis when it's configured, otherwise kept per server instance (`lib/server/ratelimit.ts`).

## Resources

| Method and path | What | Who |
| --- | --- | --- |
| `GET /me` | The signed-in person, role and permissions | Anyone |
| `GET /employees` | Directory. Filters: `status`, `department_id`, `location_id`, `client_id`, `q` | Anyone (contact fields); admin and HR see everything |
| `POST /employees` | Hire: creates the employee, onboarding, and probation terms in the Philippines | Admin, HR |
| `GET /employees/{id}` | One person | Anyone; private fields for self, admin and HR |
| `PATCH /employees/{id}` | Update job, manager, shift, status (active, onboarding, on leave) and employment terms. Making someone regular sets `regularized_on` | Admin, HR |
| `PATCH /onboarding-cases/{id}` | Choose the buddy (`buddy_id`); also ticks the "Choose an onboarding buddy" task | Admin, HR, the new hire's manager |
| `POST /onboarding-tasks/{id}/done` | Tick or untick a task (`done`) | Admin, HR, the new hire's manager, the task's assignee, the new hire for their tasks, the buddy for buddy tasks |
| `POST /employees/{id}/regularize` | Make a probationary employee regular | Admin, HR |
| `POST /employees/{id}/separation` | Record a separation (last day, reason, notice date) | Admin, HR |
| `GET /employees/{id}/final-pay` | Final pay statement. Pass `last_day` and `reason` to preview before recording. | Admin, HR |
| `GET /employees/{id}/leave-balances` | Balances for `?year=` | Self, manager, admin, HR |
| `GET /shift-codes` | Shift codes | Anyone |
| `POST /shift-codes` | Add codes (`codes`: one or a batch), unique ignoring case | Admin, HR |
| `PATCH /shift-codes/{id}`, `POST …/{id}/default`, `POST …/{id}/members` | Archive or restore; make it the default for new hires; give it to people | Admin, HR |
| `GET /time-records` | Filters: `employee_id`, `from`, `to` | Self, manager (team), admin, HR |
| `POST /time-records/photos` | A signed URL to upload the time photo (JPG, PNG or WebP, up to 2 MB). Returns `photo_path`, `upload_url` and `upload_token`. Devices send `employee_id` | Self; API key with `time:write` |
| `GET /time-records/{id}/photo` | A link to the record's photo that works for 60 seconds | Self, manager (team), admin, HR |
| `POST /time-records` | Clock in or out. Server time, GPS and the `photo_path` from `POST /time-records/photos` (with the photo uploaded there) are required (Record Time rules). Time in and out alternate, several pairs a day. The same punch again within 2 minutes returns the original with `200` and `"duplicate": true`. Returns `unclosed_work_date` when an earlier day has no time out. See [time-punches.md](time-punches.md). | Self; API key with `time:write` |
| `GET /overtime-requests` | Filters: `employee_id`, `status` | Self, approver |
| `POST /overtime-requests` | File overtime | Self |
| `POST /overtime-requests/{id}/decision` | `{ "approve": true }` or `{ "approve": false, "note": "…" }` | Approver, never self |
| `POST /overtime-requests/{id}/cancel` | Withdraw while pending | Self |
| `GET`, `POST /correction-requests`, `…/{id}/decision`, `…/{id}/cancel` | Time corrections. Approval adds a correction record and keeps the original. | Same as overtime |
| `GET /leave-types` | Leave policies, statutory and company | Anyone |
| `GET`, `POST /leave-requests`, `…/{id}/decision`, `…/{id}/cancel` | Leave, checked against balances and eligibility | Same as overtime |
| `GET /payroll-settings`, `PATCH /payroll-settings` | Company payroll settings | Admin, HR |
| `PATCH /employees/{id}/payroll-settings` | Contribution overrides (null: company setting) and voluntary Pag-IBIG | Admin, HR |
| `PATCH /employees/{id}/compensation` | Pay basis, rate, managerial | Admin, HR |
| `POST /pay-items`, `POST /pay-items/{id}/end` | Add a person's earning or deduction; stop it from a date | Admin, HR |
| `POST /pay-item-types`, `PATCH /pay-item-types/{id}` | Company pay item types; statutory ones keep their legal fields | Admin, HR |
| `POST /leave-types`, `PATCH /leave-types/{id}` | Leave policies; statutory leave can only be made more generous | Admin, HR |
| `POST /leave-adjustments` | Add or remove days (in halves) from a balance, with a reason | Admin, HR |
| `GET /payroll-periods` | Periods and their status | Admin, HR |
| `GET /payroll-periods/{id}/payslips` | The register: computed while open, the issued payslips once finalized | Admin, HR |
| `POST /payroll-periods/{id}/finalize` | Lock the period and issue everyone's payslip. Refused while requests are pending or anyone is below minimum wage. | Admin, HR |
| `GET /payslips` | Own issued payslips, newest first. Admin and HR can pass `employee_id`. Filters: `period_id`, `include_estimate=true` for the open period. See [payslips.md](payslips.md). | Self, admin, HR |
| `GET /payslips/{id}` | One payslip with its day-by-day time. The id is `period_id:employee_id`. | Self, admin, HR |
| `GET /year-end/{year}` | Annualization and 2316 figures for everyone | Admin, HR |
| `GET`, `POST /loans`, `GET`, `PATCH /loans/{id}`, `POST /loans/{id}/payments` | Loans and advances with balance and ledger; entering, pausing, stopping, payments outside payroll. See [loans.md](loans.md#api). | Read: self, admin, HR. Write: admin, HR |
| `GET /filings`, `GET /filings/{kind}`, `GET`, `PATCH /employer-registration`, `GET`, `PATCH /employees/{id}/statutory`, `GET /payslips/{id}/pdf` | Remittance files, BIR files, the bank file, payslip PDFs, and the numbers behind them. See [filings.md](filings.md#api). | Admin, HR; the person reads their own numbers and payslip PDF |
| `POST /loan-requests`, `POST /loans/{id}/decision`, `…/{id}/cancel` | Ask for a cash advance or company loan; admin or HR decides; withdraw while waiting | The person; admin and HR decide, never their own |
| `GET`, `PATCH /loan-settings` | Company policy for requests | Read: anyone. Write: admin, HR |
| `GET`, `POST /employees/{id}/documents` | The 201 file: each requirement and its state, and the documents. See [documents.md](documents.md#api). | The person, admin, HR. Never managers |
| `POST /documents/{id}/review` | Verify or return an uploaded document | Admin, HR, never their own |
| `GET`, `POST /document-types`, `PATCH /document-types/{id}` | What the 201 file asks for | Read: anyone. Write: admin, HR |
| `GET /document-alerts`, `POST /document-alerts/run` | Missing, returned, waiting, expiring and expired documents; the daily job that sends the notices | Admin, HR |
| `GET`, `POST /offense-types`, `PATCH /offense-types/{id}` | The code of conduct. See [discipline.md](discipline.md#api). | Read: anyone. Write: admin, HR |
| `GET`, `POST /cases`, `GET /cases/{id}` | Discipline cases; report an incident | HR all; the person from the notice on; the reporting manager the state only |
| `POST /cases/{id}/nte`, `…/extend`, `…/explanation`, `…/hearing`, `…/preventive-suspension`, `…/decision`, `…/drop` | The steps of a case under the two-notice rule | Admin and HR, never their own case; the person writes the explanation |
| `GET`, `POST /review-cycles`, `PATCH /review-cycles/{id}` (until closed), `POST /review-cycles/{id}/launch`, `…/close` | Review cycles. See [performance.md](performance.md#api). | Read: anyone. Write: admin, HR |
| `GET`, `POST /competencies`, `PATCH /competencies/{id}` | Competencies and probation standards | Read: anyone. Write: admin, HR |
| `GET`, `POST /goals`, `PATCH /goals/{id}` | Goals; weights in a cycle add up to 100 | The person, their manager, admin, HR |
| `GET`, `POST /reviews`, `GET /reviews/{id}`, `POST /reviews/{id}/self`, `…/manager`, `…/share`, `…/acknowledge` | Reviews and probationary evaluations, step by step | The person, their manager, admin, HR |
| `POST /reviews/{id}/probation-decision`, `GET /probation` | Regularize or not, before probation ends; who's on probation | Admin, HR decide; managers see their team |
| `GET`, `POST /hmo-plans`, `PATCH /hmo-plans/{id}`, `GET`, `POST /hmo-enrollments`, `POST /hmo-enrollments/{id}/end` | HMO plans and coverage. See [benefits.md](benefits.md#api). | Plans: anyone reads; admin, HR write. Enrollments: admin, HR; the person reads theirs |
| `GET`, `POST /dependents`, `POST /dependents/{id}/decision` | Declare dependents; HR approves | The person and admin, HR. Never managers |
| `GET`, `POST /claim-types`, `PATCH /claim-types/{id}` | Claim types and limits | Read: anyone. Write: admin, HR |
| `GET`, `POST /claims`, `GET /claims/{id}`, `POST /claims/{id}/decision`, `…/cancel` | Expense claims, paid with the next payroll once approved | The person; their approvers decide, never their own |
| `GET /benefits/{employee_id}` | One person's coverage, dependents, claims, limits and allowances | The person, admin, HR |
| `GET`, `POST /resignations`, `POST /resignations/{id}/accept`, `…/withdraw` | Resign with 30 days' notice; accepting records the separation and opens the case. See [offboarding.md](offboarding.md#api). | The person files and withdraws; their manager reads; admin, HR accept |
| `GET`, `POST /offboarding`, `GET /offboarding/{id}`, `POST /offboarding/{id}/items/{item_id}` | Offboarding cases and clearance; the case closes when nothing is left | Admin, HR; the manager ticks Team items; the person reads theirs, without exit notes |
| `POST /offboarding/{id}/final-pay`, `…/form-2316`, `…/exit-interview` | Final pay released (due 30 days after the last day), 2316 given, exit interview | Admin, HR |
| `GET`, `POST /assets`, `PATCH /assets/{id}` | The asset register; moving an asset records the return | Admin, HR; people read what they hold |
| `GET`, `POST /coe-requests`, `POST /coe-requests/{id}/issue` | Certificates of employment, due 3 days after the request | The person asks; admin, HR record and issue |
| `POST /signup`, `POST /signup/confirm`, `POST /auth/discover` | Ask to start a company (always 202, emails a link); finish from the link; how an email signs in. See [saas.md](saas.md#api). | Anyone |
| `GET`, `PATCH /organization` | The company's profile and account state | Read: everyone in it. Write: admin |
| `GET`, `PUT /organization/sso`, `POST /organization/sso/domains`, `…/domains/{domain}/verify`, `DELETE …/domains/{domain}` | Single sign-on and domains (the last verified domain stays while single sign-on is on) | Admin |
| `GET /billing`, `PUT /billing/plan`, `GET /billing/invoices` | Plan, this month so far, invoices | Admin |
| `GET`, `POST /announcements`, `PATCH /announcements/{id}`, `POST …/read`, `…/acknowledge`, `GET …/receipts` | Announcements and who read them | Everyone reads theirs; admin, HR post and see receipts |
| `GET`, `POST /openings`, `GET`, `PATCH /openings/{id}`, `POST /openings/{id}/approve` | Openings. See [recruitment.md](recruitment.md#api). | Read: anyone sees open roles without pay; admin, HR and the hiring manager see theirs. Write: admin, HR; managers request |
| `GET`, `POST /applications`, `GET /applications/{id}`, `POST /applications/{id}/stage`, `…/interviews` | Applicants, stages and interviews | Admin, HR, the hiring manager; interviewers read theirs |
| `POST /interviews/{id}/feedback` | Rating, recommendation and notes | The interviewer |
| `POST /applications/{id}/offer`, `…/offer-response`, `…/hire` | Offer, answer, and hire into an employee with pay and onboarding | Admin, HR |
| `GET`, `POST /referrals`, `POST /candidates/anonymize` | Refer someone and follow their stage; anonymize applicants past retention | Anyone; anonymize: admin, HR |
| `GET`, `POST`, `PATCH`, `DELETE /departments`, `/branches`, `/clients` and `…/{id}/members` | Organization. See [scheduling.md](scheduling.md#api). | Read: anyone. Write: admin, HR |
| `GET`, `PATCH /approval-settings` | Which roles approve, besides each person's direct supervisor. See [approvals.md](approvals.md). | Read: anyone. Write: admin, HR |
| `GET /approvers?employee_id=` | Who can decide a person's requests | The person, their supervisor, approvers, admin, HR |
| `GET`, `PUT`, `DELETE /schedule`, `GET /schedule/gaps`, `GET`, `PATCH /schedule/settings` | The operations schedule. See [scheduling.md](scheduling.md#api). | Operations, admin, HR; managers read their team |
| `GET /notifications`, `POST /notifications/read` | Your notifications | The person |
| `GET /reports` | The reports you can run, with their filters | Anyone (the list depends on role) |
| `GET /reports/{key}` | Run one report. Filters as query parameters (`from`, `to`, `as_of`, `period_id`, `month`, `year`, `department_id`, `branch_id`, `client_id`, `group_by`, `q`). `format=csv` returns a CSV file. See [reports.md](reports.md#api). | By report: see [reports.md](reports.md#who-sees-what) |
| `GET /openapi.json` | The machine-readable spec | Anyone |

### Not in v1

- Webhooks: for example `request.decided`, `payroll.finalized`, `employee.separated`. These are planned for v1.1 and will be signed with a shared secret.
- Bulk imports.
- Bank file and BIR file exports.

## Configuration

| Variable | Used for |
| --- | --- |
| `PINOYHRIS_DATA` | `memory` (default) or `supabase` |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase Auth in the browser (sign-in only). The anon key reads no tables: migration 0019 revokes every grant |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only. Every request uses it, scoped to the caller's company in the repository ([security-audit.md](security-audit.md#c1-no-row-level-security-policies)) |
| `PINOYHRIS_APP_URL` | The app's address, for the sign-up link in the email |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Shared rate limit counters. Set them in production |
| `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile on sign-up. When set, `POST /signup` needs `captcha_token` |
| `PINOYHRIS_DEV_TOKENS` | `1` allows `dev:<employee_id>` tokens in memory mode. Ignored in production. |

## Trying it

Run `npm run dev`, then:

```sh
curl -s localhost:3000/api/v1/me -H 'Authorization: Bearer dev:e10'
curl -s 'localhost:3000/api/v1/employees?q=castillo' -H 'Authorization: Bearer dev:e10'
curl -s localhost:3000/api/v1/leave-requests -H 'Authorization: Bearer dev:e19' -H 'Content-Type: application/json' \
  -d '{"leave_type_id":"lt-vl","start_date":"2026-12-03","end_date":"2026-12-03","reason":"Errand"}'
curl -s localhost:3000/api/v1/openapi.json
```

The development tokens use the sample company's employee ids: `e04` is an admin, `e10` is HR, `e08` manages `e19`, and `e13` is an employee. Data resets when the server restarts.

## Code

| File | What |
| --- | --- |
| `app/api/v1/[...path]/route.ts` | Next.js entry point, which hands every request to the pipeline |
| `lib/server/http.ts` | The pipeline: auth, routing, JSON parsing, idempotency, errors and request ids |
| `lib/server/routes.ts` | The route table; the OpenAPI spec is generated from it |
| `lib/server/services/` | Employees, time, requests, payroll, organization, schedule: permissions, validation and writes |
| `lib/server/auth.ts`, `context.ts` | Tokens, API keys, and the permission rules |
| `lib/server/repo/` | `memory.ts`, `supabase.ts`, and the `Repository` interface |
| `tests/api.test.ts` | Tests against the memory store |

## Rollout

1. **This PR:**
   - services, repository (memory and Supabase), `/api/v1`, auth, errors, idempotency and the OpenAPI spec
   - migration `0005_api.sql` with `api_keys`, `api_idempotency` and the `decide_correction` function
   - tests against the memory store
2. **When a Supabase project exists:**
   - apply the migrations and seed
   - migration 0019 revokes browser access and adds company isolation policies; the API is the only way to the data
   - set the environment variables
   - run the API tests against a Supabase branch database
   - route correction decisions through `decide_correction()`, so the request and the new record are saved together; the memory store does them one after the other
3. **Web app:** move the screens from the in-browser store to server actions that call the same services.
4. **Later:** webhooks and an API key management screen.
