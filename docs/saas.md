# SaaS basics: companies, sign-in, billing and announcements

PinoyHRIS runs many companies on one deployment. Each company signs up on its own, signs its people in with their work Google or Microsoft account if it wants, pays per employee each month, and tells its people things through announcements. This page covers those four pieces.

## Companies (tenants)

Every row belongs to one company (`organization_id`), and every query is scoped to the caller's company: by the repository, which adds the company to every query and write, and by a company isolation policy on every table as a second wall (migration 0019). A person belongs to one company. Someone who works for two companies has two accounts.

**Sign-up.** Anyone can start a company from the sign-up page: the company's name and the first admin's name, work email and job title. PinoyHRIS creates:

- the company, on a 30-day trial of the Plus plan, with nothing to pay and no card;
- the admin as its first employee, with the admin role;
- the defaults every company starts with: the Philippine payroll settings, statutory leave types, the nine default shift codes, document types, the code of conduct, competencies, approval and scheduling rules.

The admin then adds branches, departments and people as usual. Sign-up refuses a work email already used by another company's employee, and a free email domain (gmail.com, yahoo.com, outlook.com and the like) is accepted for the admin but can't be used for single sign-on.

**Company profile.** Admin keeps the company's display name, registered name, TIN and the billing email. The registered name is the one on certificates of employment.

## Single sign-on

Admin chooses how people sign in: with a password (the default), Google Workspace, Microsoft Entra ID, or any SAML 2.0 identity provider. Supabase Auth runs the sign-in itself; PinoyHRIS decides which company and which employee the account belongs to.

1. **Claim the domain.** Admin adds the company's email domain. PinoyHRIS gives a TXT record (`pinoyhris-verify=…`) to add at the domain's DNS. Once PinoyHRIS sees it, the domain is verified. A domain belongs to one company only, and free email domains can't be claimed.
2. **Choose the provider.** Google or Microsoft need nothing else. SAML needs the provider's metadata URL.
3. **Turn it on.** People whose work email is on a verified domain see "Continue with Google" (or Microsoft, or their company's sign-in) after typing their email. PinoyHRIS links the account to the employee whose work email matches, the first time they sign in.
4. **Require it** (Plus plan). Password sign-in is turned off for every email on the company's verified domains. Admin can require it only while signed in with an email on a verified domain, so they don't lock themselves out.

Someone who left (offboarded) can't sign in, whatever the identity provider says. An email that matches no employee is refused: SSO never creates people. HR adds them first.

`POST /auth/discover` takes an email and answers how to sign in: single sign-on with the provider, or a password. It doesn't say whether the email belongs to anyone.

## Plans and billing

Two plans, priced per employee per month, before 12% VAT:

| Plan | Per employee | Monthly minimum | What it adds |
| --- | --- | --- | --- |
| Standard | ₱150 | ₱3,000 | Everything in PinoyHRIS |
| Plus | ₱220 | ₱10,000 | Requiring single sign-on, priority support |

**Who counts.** Each month bills everyone employed on at least one day of it: from their start date to their last day, whatever their status, contractors included. Someone hired for the 28th counts that month; someone who left on the 2nd counts too. People who haven't started yet don't.

**Invoices.** On the 1st, PinoyHRIS issues the invoice for the month before: the seats, the plan's price (or the minimum, if higher), 12% VAT and the total. It's due in 15 days. Months inside the trial aren't billed, and the month the trial ends in bills only the days after it. A plan change takes effect from the next month's invoice; the month it changes in bills at the plan in force at its end.

**The account's state.**

| State | When | What happens |
| --- | --- | --- |
| Trial | The first 30 days | Everything works. Admins see the days left. |
| Active | A plan is chosen after the trial | Everything works. |
| Past due | An invoice is unpaid after its due date | Everything works. Admins see a banner with the amount. |
| Read-only | An invoice is unpaid 30 days after its due date, or the trial ended without a plan | People can still view everything, record their time and download their payslips. Nothing else changes until it's paid. |
| Cancelled | Admin cancelled | Read-only for 90 days to export everything, then deleted. |

The payroll records stay available in every state: employers must keep them for at least three years (the Labor Code's implementing rules, Book III, Rule X) and longer for the BIR, so PinoyHRIS never blocks reading or exporting them.

## Announcements

Admin and HR post announcements: a title, the text, and who it's for (everyone, or chosen branches, departments or client accounts). An announcement can:

- wait until a publish date,
- expire on a date, after which it leaves the feed,
- be pinned to the top,
- ask people to acknowledge it, for a policy change or a memo people must confirm they've read.

Everyone sees the announcements for them under **Announcements**, newest first and pinned on top, with a count of unread ones in the menu. Opening the feed marks them read. Acknowledging is a button on the announcement.

Admin and HR see, for each announcement, how many of its audience have read it and acknowledged it, and who hasn't. The audience is the people it was for when it was published, plus anyone who joins it while it's live.

## Who sees what

| | Employee | Admin | HR |
| --- | --- | --- | --- |
| Company profile | | Edit | See |
| Sign-in and SSO | | Edit | |
| Plan and invoices | | Edit | |
| Announcements | Theirs; read and acknowledge | Post, edit, see who read | Post, edit, see who read |

## Screens

- **Company settings** (admin): Profile, Sign-in (domains, provider, require SSO), Billing (plan, this month so far, invoices). In the prototype, checking a domain marks it verified; the API looks up the TXT record.
- **Announcements** (everyone): the feed. Admin and HR also see drafts and scheduled ones, post new ones and see who read them.
- A banner for admins when the trial is ending, an invoice is past due, or the account is read-only.

## API

| Method and path | What | Who |
| --- | --- | --- |
| `POST /signup` | Ask to start a company. Always answers 202 "check your email", whether or not the email is in PinoyHRIS, and creates nothing yet | Anyone; no token |
| `POST /signup/confirm` | `{ token }` from the emailed link, with the session that link signed in: creates the company and links its first admin | The person who opened the link |
| `POST /auth/discover` | How an email signs in | Anyone; no token |
| `GET`, `PATCH /organization` | The company's profile and account state | Read: everyone in it. Write: admin |
| `GET`, `PUT /organization/sso`, `POST /organization/sso/domains`, `…/domains/{domain}/verify` | Sign-in settings and domains | Admin |
| `GET /billing`, `PUT /billing/plan`, `GET /billing/invoices` | Plan, this month so far, invoices | Admin |
| `GET`, `POST /announcements`, `PATCH /announcements/{id}` | Announcements | Everyone reads theirs; admin, HR write |
| `POST /announcements/{id}/read`, `…/acknowledge`, `GET …/receipts` | Read and acknowledge; who has | The person; admin, HR see receipts |

While the account is read-only, every change answers `402 payment_required`, except recording time and the billing endpoints.

## Data

Migration `0018_saas.sql`: columns on `organizations` (registered name, TIN, plan, status, trial end, billing email, SSO provider and settings), `sso_domains` (unique across companies), `invoices`, `announcements`, `announcement_receipts`. All audited.

## Not yet

- The public sign-up page and the sign-in screen with "Continue with Google". The API has both (`POST /signup`, `POST /auth/discover`); the prototype runs one company.
- Paying online by card, GCash or Maya through a payment provider. For now PinoyHRIS's finance team records payments.
- PinoyHRIS's own console for its staff: every company, its plan and its invoices.
- SCIM: adding and removing people from the identity provider automatically.
- One person in several companies with one account.
- Email and push for announcements; for now they show in the app.
