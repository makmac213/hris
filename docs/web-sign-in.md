# Web sign-in

How people sign in to the web app, and how the screens get their data once they do. This closes C2 in the [security checkpoint](security-audit.md#c2-the-web-app-has-no-sign-in) in two steps.

## Step 1 (this change): sign-in, and only your own data in the browser

**Signing in.** There are no passwords. The sign-in page asks for a work email and calls `POST /api/v1/auth/discover`:

- If the email's domain is verified by a company that uses single sign-on, the person goes to that provider: Google, Microsoft (Entra) or SAML.
- Otherwise Supabase emails a one-time link that expires in an hour. It's only sent to people who already exist (`shouldCreateUser: false`), and the page says the same thing either way, so it can't be used to check who works where.

Either way, the person comes back to `/auth/callback`, which trades the code for a session stored in cookies (`@supabase/ssr`). `/auth/sign-out` ends the session at Supabase as well. After signing in, people are only sent to paths inside the app, never to another site.

**Every page needs a session.** `middleware.ts` checks the session with Supabase on every page request and sends anyone without one to `/sign-in`. The session also has to pass the API's own checks (`lib/server/auth.ts`): the account must be linked to an employee who hasn't left, SSO rules apply, and company admins can require SSO. If those checks fail, the page says why and offers to sign in again.

**Only your own data reaches the browser.** The server loads the company's data and passes it through `lib/visibility.ts`, which keeps only what the person may see, using the same access rules as the API:

| Data | Who gets it |
| --- | --- |
| Directory fields (name, title, team, work email, phone) | Everyone, for everyone |
| The rest of an employee record (birth date, employment terms, separation) | The person, admin and HR |
| Pay, payslips, pay items, loans, HMO, dependents, COE requests | The person, admin and HR. Never managers |
| Time records, overtime, corrections, leave | The person, their manager, anyone who approves for them, admin and HR. Operations sees approved leave without the reason |
| 201 file documents | The person, admin and HR |
| Discipline cases | HR in full. The person once the notice is out, without who reported it. The reporting manager sees the state only |
| Reviews and goals, applications, claims, offboarding | The same rules as their modules |
| Billing, SSO domains, the audit log | Admin |

`tests/visibility.test.ts` checks these rules for an employee, a manager, operations, HR and admin.

**"View as" is gone once signed in.** It stays in the prototype (`PINOYHRIS_DATA=memory`), which has no sign-in and uses the sample company.

**Saving moves to the server one module at a time (step 2).** When signed in, a module that has moved saves through the API. A module that hasn't moved yet doesn't change anything in the browser alone: if someone tries, a banner says nothing was saved.

## Step 2: saving through the server

The screens call the store (`lib/store.ts`), which today changes data in the browser. Step 2 changes the store's write functions, one module at a time, to call the matching `/api/v1` endpoint with the session, then refresh the data from the server. The services already enforce every rule, so nothing new is decided in the browser. Suggested order, most used first:

1. Time in and out, overtime, corrections and leave, and approvals (done, see below)
2. Employee records, onboarding, documents (with the signed upload from H5) (done, see below)
3. Payroll, payslips, loans and year-end (done, see below)
4. Schedule, discipline, performance, recruitment, benefits and offboarding (done, see below)
5. Company settings (with shift codes, departments, branches and clients), announcements and billing (done, see below)

### How a save works

A write function in the store applies the change in the browser so the screen answers at once, then calls the API with the person's own session token (`lib/web-api.ts`). When the call finishes, the store fetches `GET /auth/state`, which is the same visible data the page load sends (`lib/visibility.ts`), and replaces its copy. A refused save is undone that way, and the API's message shows in a banner. The browser never decides anything on its own: the service checks every rule again, as for any other API client.

### Done: time, requests, leave and approvals

| Store function | API call |
| --- | --- |
| `recordTime` | `POST /time-records/photos`, upload the photo to the signed URL, then `POST /time-records` with that path |
| `fileOvertime`, `fileCorrection`, `fileLeave` | `POST /overtime-requests`, `/correction-requests`, `/leave-requests` |
| `cancelRequest`, `cancelLeave` | `POST /{kind}-requests/{id}/cancel` |
| `decideRequest`, `decideLeave` | `POST /{kind}-requests/{id}/decision` |
| `updateApprovalSettings` | `PATCH /approval-settings` |
| `markNotificationsRead` | `POST /notifications/read` |

Time photos go to the private `time-photos` bucket in the person's own folder. `POST /time-records` accepts only a path in that folder with a real JPG, PNG or WebP under 2 MB stored there (finding L1), and migration `0020_time_photos.sql` holds the same shape in the database. Larger photo views ask `GET /time-records/{id}/photo` for a one-minute link; small thumbnails stay placeholders, to keep the number of calls down.

### Done: employee records, onboarding and documents

| Store function | API call |
| --- | --- |
| `createEmployee` | `POST /employees` |
| `updateEmployee` | `PATCH /employees/{id}` with the fields it takes. `status` can be active, onboarding or on leave; the server sets `regularized_on` when someone is made regular |
| `regularize`, `separateEmployee` | `POST /employees/{id}/regularize`, `POST /employees/{id}/separation` |
| `setTaskDone`, `setBuddy` | `POST /onboarding-tasks/{id}/done`, `PATCH /onboarding-cases/{id}` (new) |
| `addDocument` | `POST /employees/{id}/documents/uploads`, upload the file to the signed URL, then `POST /employees/{id}/documents` with the `upload_id` |
| `reviewDocument`, `saveDocumentType` | `POST /documents/{id}/review`, `POST` or `PATCH /document-types` |

Signed in, documents show a Download button that asks `GET /documents/{id}/download` for a one-minute link, including in the review dialog so HR can check the file before verifying it.

Onboarding tasks: admin, HR and the new hire's manager can tick any task and choose the buddy. The new hire ticks their own tasks, the buddy ticks buddy tasks, and anyone a task is assigned to ticks that task.

### Done: payroll, loans and leave setup

| Store function | API call |
| --- | --- |
| `finalizePayroll` | `POST /payroll-periods/{id}/finalize` |
| `updatePayrollSettings` | `PATCH /payroll-settings` (new) |
| `setEmployeePayrollSettings`, `updateCompensation` | `PATCH /employees/{id}/payroll-settings`, `PATCH /employees/{id}/compensation` (new) |
| `addPayItem`, `endPayItem` | `POST /pay-items`, `POST /pay-items/{id}/end` (new) |
| `savePayItemType` | `POST` or `PATCH /pay-item-types` (new) |
| `saveLeaveType`, `adjustLeave` | `POST` or `PATCH /leave-types`, `POST /leave-adjustments` (new) |
| `saveLoan`, `requestLoan`, `decideLoan`, `cancelLoanRequest`, `updateLoan`, `recordLoanPayment`, `updateLoanSettings` | the `/loans`, `/loan-requests` and `/loan-settings` endpoints |

Payslips and year-end figures are read-only in the web app, so nothing moves there. The new setup endpoints are admin and HR only and keep the screens' rules on the server: earnings and deductions take their own categories, statutory pay item types keep their legal fields, and statutory leave can be made more generous but never less (fewer days, a longer wait, unpaid or off).

### Done: schedule, discipline, performance, recruitment, benefits and offboarding

Every write in these modules calls its existing endpoint: `PUT` and `DELETE /schedule` and `PATCH /schedule/settings`; `/cases` and its steps, `/offense-types`; `/review-cycles` (with a new `PATCH /review-cycles/{id}` to rename or move dates until the cycle closes), `/competencies`, `/goals`, `/reviews` and their steps; `/openings` (a requested opening is opened through `/approve`), `/applications`, `/referrals`, `/interviews/{id}/feedback`, offers, hiring and `/candidates/anonymize`; `/hmo-plans`, `/hmo-enrollments`, `/dependents`, `/claim-types`, `/claims`; `/resignations`, `/offboarding` and its steps, `/assets`, `/coe-requests`. Hiring from recruitment and accepting a resignation now save as one call each, so the employee, the onboarding or the offboarding case are made on the server.

Signed in, the store's dates come from the clock in Manila, not the sample company's fixed day.

### How the saves are tested

`tests/web-saves.test.ts` runs the store's write functions as signed-in people, with the API handler in place of the network (`setTransport` in `lib/web-api.ts`). Each save must be accepted by the API and land in the server's data, so a store function that sends the wrong body fails the test.

### Done: company settings, shift codes, organization, announcements and billing

| Store function | API call |
| --- | --- |
| `addShiftCodes`, `setDefaultShift`, `archiveShiftCode`, `assignShift` | `POST /shift-codes`, `POST /shift-codes/{id}/default`, `PATCH /shift-codes/{id}`, `POST /shift-codes/{id}/members` (new); clearing a shift is `PATCH /employees/{id}` |
| `saveDepartment`, `saveBranch`, `saveClient`, `archiveClient`, `deleteOrgUnit` | `/departments`, `/branches`, `/clients` |
| `assignPeople` | `POST /{departments,branches,clients}/{id}/members`; off a client is `DELETE /clients/{id}/members` |
| `updateCompany`, `saveSso`, `choosePlan` | `PATCH /organization`, `PUT /organization/sso`, `PUT /billing/plan` |
| `addSsoDomain`, `verifySsoDomain`, `removeSsoDomain` | `POST /organization/sso/domains`, `POST …/{domain}/verify` (the server checks the TXT record), `DELETE …/{domain}` (new) |
| `saveAnnouncement`, `markAnnouncementsRead`, `acknowledgeAnnouncement` | `POST` or `PATCH /announcements`, `POST /announcements/{id}/read`, `…/acknowledge` |

Every write in the store now saves through the API when signed in. The "nothing was saved" banner stays as a safety net for any write added later without a save.

### Done: reports run on the server

Signed in, the reports screen calls `GET /api/v1/reports/{key}` with the same filters, so executives see company totals computed on the server without the browser getting everyone's pay. The prototype still runs reports in the browser.

## Configuration

Set `PINOYHRIS_DATA=supabase` when building as well as at runtime, so the pages are rendered for each request. You also need the Supabase variables in [api.md](api.md#configuration). In Supabase Auth, turn on the email provider plus whichever of Google, Azure and SAML companies use, and add `<app>/auth/callback` and `<app>/signup/confirm` to the redirect URLs.
