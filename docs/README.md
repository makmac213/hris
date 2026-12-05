# PinoyHRIS docs

All planning and documentation for the project lives here. Start with the roadmap if you want to know what's next, or a module page if you want to know how something works.

| Doc | What it covers |
| --- | --- |
| [Roadmap](roadmap.md) | What's built, what's next and the known gaps |
| [Architecture](architecture.md) | Code structure, the data layer and the plan for moving to Supabase |
| [REST API](api.md) | `/api/v1`: auth, API keys, conventions, resources and the rollout plan |
| [Design system](design-system.md) | Type, colour, shape, spacing and motion |
| [Design critique](design-critique.md) | Each review against impeccable.style, with the findings and fixes |
| [Payroll rules](payroll-rules.md) | Philippine labor and tax rules the payroll follows, with sources |
| [Payroll compliance audit](payroll-compliance-audit.md) | What was checked, what was fixed, company settings, edge cases tested, and what's still missing |
| [Regional minimum wage](minimum-wage.md) | Wage order rates by region and category, tranches by start date, and how payroll and recruitment use them |
| [Leave rules](leave-rules.md) | Statutory leave as the floor, company leave on top, and how leave reaches payroll |
| [Employment terms](employment-rules.md) | Probationary, regular, project, seasonal, casual and fixed-term rules, and separation reasons |
| [Final pay](final-pay.md) | What's in final pay, separation and retirement pay, tax, notice and timing |
| [Year-end tax](year-end-tax.md) | Annualization, BIR 2316, 1601-C, 1604-C and substituted filing |
| [Time in and time out edge cases](time-punches.md) | Double taps, repeated punches, breaks, forgotten time outs, overnight shifts, offline devices, and how payroll counts each |
| [Time outside the schedule](extra-time.md) | Unapproved time past the schedule: the approver pays it as overtime or records why it wasn't work, before payroll is finalized |
| [Payslips](payslips.md) | What employees see under My pay, printing, and why issued payslips never change |
| [Who approves requests](approvals.md) | Direct supervisor plus approver roles, for leave, overtime and corrections |
| [Organization and scheduling](scheduling.md) | Departments, branches, clients; the operations schedule, leave gaps, cover and notifications |
| [Loans and advances](loans.md) | SSS and Pag-IBIG loans, company loans and cash advances: balances, the ledger, requests, final pay and remittance |
| [Employee documents (201 file)](documents.md) | Document types, uploads and HR review, due dates, expiry alerts, privacy, probation standards |
| [Discipline and incidents](discipline.md) | Code of conduct, notice to explain, hearing, decision, suspensions in payroll, dismissal |
| [Performance and probation reviews](performance.md) | Review cycles, goals, self and manager reviews, probationary evaluations and the regularization decision |
| [Benefits and claims](benefits.md) | HMO plans, enrollment and dependents, expense claims paid through payroll, allowances in one place |
| [Demo company](demo-company.md) | The sample company on Supabase, the nine people to sign in as, `/demo`, and `npm run demo` to create or reset it |
| [SaaS basics](saas.md) | Companies and sign-up, single sign-on, plans and invoices, announcements |
| [Offboarding](offboarding.md) | Resignations, clearance by area, asset returns, final pay and 2316 deadlines, certificates of employment |
| [Recruitment](recruitment.md) | Openings, applicants, interviews and feedback, offers, hiring into onboarding, referrals, applicant data retention |
| [Leave calendar and half days](leave-calendar.md) | Morning or afternoon half days, and who's away each day by team, reports or everyone |
| [Maternity benefits](maternity.md) | The SSS maternity benefit: notification, advance, reimbursement and the salary differential |
| [Rotations, rest days and branch holidays](scheduling-rotations.md) | Default rest days per person, shift rotations applied to a team, and local holidays by branch |
| [Office geofence and face matching](geofence-and-face.md) | Checking where and by whom time is recorded, and reviewing what's flagged |
| [Privacy notice](privacy.md) | The notice each company shows its people, the acknowledgement, the Data Protection Officer, and how long time photos are kept |
| [Importing employees](imports.md) | Adding or updating people and their pay from a CSV, with a checked preview |
| [Government filings](filings.md) | SSS, PhilHealth and Pag-IBIG remittance files, BIR 1601-C, alphalist and 2316, the bank file, payslip PDFs, and the government numbers behind them |
| [Reports and audit trail](reports.md) | HR, executive, payroll and audit reports; who sees which; filters, CSV and PDF export, the API, and the audit log |
| [PH labor compliance review](ph-labor-compliance-review.md) | December 2026 review against Philippine labor, contribution, tax and privacy rules, with severity, fixes and sources |
| [Data privacy program](privacy-program.md) | PinoyHRIS's own Data Privacy Act duties: who registers with the NPC, the breach runbook and its clocks, security measures against NPC Circular 2023-06, and the processing agreement |
| [Security checkpoint](security-audit.md) | Exploits and vulnerabilities found across the whole HRIS, with severity, fixes, Data Privacy Act duties and the order of work |
| [Web sign-in](web-sign-in.md) | Signing in, which pages need a session, what each person's browser receives, and the plan for saving through the server |
| [Deployment](deployment.md) | Vercel and Supabase setup, environment variables, auth redirect URLs, and creating the first company |

Modules:

| Module | Status |
| --- | --- |
| [Employee management](modules/employee-management.md) | Built (on `main`) |
| [Timekeeping](modules/timekeeping.md) | Built (PR #1) |
| [Payroll, overtime and corrections](modules/payroll.md) | Built (PR #2) |
| [Leave, employment terms, final pay and year-end tax](modules/leave-and-separation.md) | Built (PR #2) |
| [REST API](api.md) | Built (PR #3) |
| [Organization and scheduling](scheduling.md) | Built (`feature/scheduling`) |
| [Reports and audit trail](reports.md) | Built (`feature/reports`) |
| [Loans and advances](loans.md) | Built (PR #8) |
| [Employee documents (201 file)](documents.md) | Built |
| [Discipline and incidents](discipline.md) | Built |
| [Performance and probation reviews](performance.md) | Built |
| [Recruitment](recruitment.md) | Built |
| [Benefits and claims](benefits.md) | Built |
| [Offboarding](offboarding.md) | Built |
| [Demo company](demo-company.md) | The sample company on Supabase, the nine people to sign in as, `/demo`, and `npm run demo` to create or reset it |
| [SaaS basics](saas.md) | Built |
| [Government filings](filings.md) | Built |
| [Leave calendar](leave-calendar.md) and [maternity benefits](maternity.md) | Built |
| [Rotations, rest days and branch holidays](scheduling-rotations.md) | Built |
| [Office geofence and face matching](geofence-and-face.md) | Built |
| [Privacy notice](privacy.md) | Built |
| [Importing employees](imports.md) | Built |

Write new planning docs here too: one file per topic, linked from this page.
