# Demo company

A company people can sign in to and click through without an account: the prototype's sample company, Halden, loaded into Supabase with nine people to sign in as. It runs on the same deployment as real companies and is kept apart from them like any other company.

## What's in it

Everything in the prototype's sample data (`lib/mock-data.ts`): 53 people across 10 departments and 6 branches, a month of time records, two payroll periods with payslips, leave, overtime and corrections, loans, 201 file documents, discipline cases, reviews and goals, recruitment, benefits and claims, offboarding, announcements and the audit trail. About 2,700 rows.

On the way in, the script:

- gives every row a new id, and changes every reference, link and rating to match;
- moves every work email to the demo domain (`marisol.delacruz@halden.co` becomes `marisol.delacruz@<demo domain>`), so no sign-in email can reach a real inbox;
- turns off single sign-on: demo people sign in with a password, and the company claims no domain;
- names the company "Halden (demo)" and marks it `is_demo`;
- changes the few sample rows the database refuses, to the nearest state it takes: Bea Lim's project contract gets an end date, documents HR uploaded for themselves are verified by the admin, and the placeholder time photos show as already removed.

Document files and time photos aren't loaded, so downloading a demo document finds no file.

## Who you can be

| Person | Role |
| --- | --- |
| Marisol Dela Cruz | Admin |
| Amara Okafor | Executive |
| Leah Santos | HR |
| Jerome Tolentino | Operations |
| Angelica Santiago | Team lead |
| Priya Raman | Manager |
| Miguel Ramos | Employee |
| Paolo Mendoza | Employee on a half-day, fixed-term schedule |
| Noel Pascual | Employee with a notice to explain |

The list is `lib/demo-people.ts`, the same people as "view as" in the prototype.

## Signing in

`/demo` lists the nine people. Choosing one signs in as them: the server signs in with the demo password, which never reaches the browser, and opens the dashboard. The sign-in page links to it.

`/demo` and the link only appear when the deployment has both settings below. Without them, `/demo` is a 404.

| Variable | What | Where |
| --- | --- | --- |
| `PINOYHRIS_DEMO_DOMAIN` | The demo people's email domain, for example `demo.example.com`. Use a domain nobody receives email at; `example.com` and its subdomains are reserved for that | Vercel and `.env.local` |
| `PINOYHRIS_DEMO_PASSWORD` | The demo people's password, at least 12 characters. Secret: a Sensitive variable on Vercel | Vercel and `.env.local` |

Everyone trying the demo shares the one company, so what one visitor changes, the next one sees. Reset it whenever it gets messy.

## Creating and resetting it

Once: apply migration `0032_demo_company.sql`. It adds `organizations.is_demo` and two functions only the service role can call:

- `load_demo_company(plan)` loads the whole company in one transaction, or nothing if any row fails.
- `delete_demo_company(org)` deletes a company marked `is_demo`, with its payslips and audit log. It refuses any other company.

Payslips and the audit log normally refuse deletes, and every write leaves an audit row. These two functions set `app.demo_company` for their own transaction, and the audit, audit log and payslip triggers let only that company through. Real companies keep every protection.

Then, with `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and the two demo variables in the environment or `.env.local`:

```sh
npm run demo              # create the demo company, or wipe it and create it again
npm run demo -- --delete  # delete the demo company and its sign-ins
npm run demo -- --sql     # print the load as SQL, to try against a local database
```

`npm run demo`:

1. Stops if a real company already has one of the demo emails.
2. Deletes any earlier "Halden (demo)" company marked `is_demo`, and the Supabase sign-ins on the demo emails.
3. Loads the company with `load_demo_company`.
4. Creates a confirmed Supabase sign-in for each of the nine people with the demo password, and links it to their employee.
5. Prints the emails.

The sample data is dated around November 27, 2026, the prototype's "today". The demo keeps those dates.

## Checks

`tests/demo-company.test.ts` checks the plan: every row carries the demo company and a new id, nothing still points at a sample id or `@halden.co`, every sample row is there, forward references are filled in last, and each demo person's email matches their employee. Loading was checked against a local Postgres 16 with migrations 0001 to 0032 applied: every row loads, deleting and loading again works, and `delete_demo_company` refuses a company that isn't a demo.
