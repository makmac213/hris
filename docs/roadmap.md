# Roadmap

## Built

| Phase | Scope | Where |
| --- | --- | --- |
| 1 | Employee directory, profiles, org chart, onboarding | `main` |
| 2 | Shift codes, Record Time (time, live photo, GPS), attendance | PR #1 |
| 3 | Payroll (PH rules), overtime requests, time correction requests, approvals, payslips, payroll settings, allowances and deductions, 13th month, compliance audit with tests | PR #2 |
| 3b | Company-defined pay types; leave (statutory floor plus company policies); employment terms and alerts; regional minimum wages; year-end annualization, 2316 and 1601-C figures; final pay with separation and retirement pay | PR #2 |
| 3c | REST API `/api/v1` | PR #3 |
| 4 | Departments, branches and clients; operations schedule with rotating rest days, leave gaps, cover and notifications; schedule drives attendance, leave days and payroll; approvals by direct supervisor plus configurable approver roles | `feature/scheduling` |
| 5 | Reports: HR (headcount, turnover, attendance, tardiness, leave, probation), executive dashboard, payroll (register, SSS, PhilHealth and Pag-IBIG contributions, withholding, alphalist, 13th month), audit (audit trail, approvals, corrections); CSV and PDF export; the reports API | `feature/reports` |
| 6 | Loans and advances: SSS and Pag-IBIG loans, company loans and cash advances with a balance and ledger; employee requests within company policy; balances in final pay; loan balance and remittance reports | [loans.md](loans.md) |
| 7 | Employee documents (201 file): document types with due dates and validity, uploads reviewed by HR, expiry and missing-document alerts, private documents kept from managers, signed probation standards recorded | [documents.md](documents.md) |
| 8 | Discipline under due process: code of conduct with penalty ladders, incident reports, notice to explain, explanation, hearing, decision; suspensions in payroll; preventive suspension; dismissal into final pay | [discipline.md](discipline.md) |
| 9 | Performance: review cycles with goals and competencies, self and manager reviews, sharing and acknowledgement; probationary evaluations at day 90 and before probation ends, with the regularization decision | [performance.md](performance.md) |
| 10 | Recruitment: openings (requested by managers, approved by HR) with RA 10911 age checks and minimum-wage pay ranges; applicants by stage; interviews with feedback; offers inside the range; Hire creates the employee, their pay and onboarding; referrals and the job board; applicant data anonymized after 12 months (RA 10173) | [recruitment.md](recruitment.md) |
| 11 | Benefits and claims: HMO plans with eligibility, enrollment and dependents (spouse, children, and parents or siblings for single employees, with age limits); extra dependents as a consented payroll deduction; expense claims with limits and receipts, decided by the usual approvers and paid untaxed with the next payroll; allowances shown with the rest | [benefits.md](benefits.md) |
| 12 | Offboarding: resignations with 30 days' notice or an agreed waiver; a case per separation with clearance by area (team, IT, finance, admin, HR) and a return item per company asset; the final pay deadline (30 days) and the 2316, never held by clearance; the asset register; certificates of employment within 3 days, without the reason for leaving | [offboarding.md](offboarding.md) |
| 13 | SaaS basics: companies as tenants with sign-up and the Philippine defaults; single sign-on with Google, Microsoft or SAML on verified domains, optionally required; per-employee plans with monthly invoices, 12% VAT and a read-only state when unpaid; announcements by branch, department or client, with read and acknowledgement tracking | [saas.md](saas.md) |

## Next

The remaining gaps, built in this order, one pull request each:

1. Loans and deductions (done, phase 6)
2. Employee documents (201 file) with expiry alerts (done, phase 7)
3. Discipline and incidents: notices to explain, hearings and sanctions under due process (done, phase 8)
4. Performance: goals, reviews and probationary evaluations before regularization (done, phase 9)
5. Recruitment: openings, applicants and offers into onboarding (done, phase 10)
6. Benefits and claims: HMO and dependents, reimbursements, allowances (done, phase 11)
7. Offboarding: clearance, asset return and the certificate of employment (done, phase 12)
8. SaaS basics: multi-company tenants, single sign-on, subscription billing and announcements (done, phase 13)

- **REST API** (`/api/v1`): built against the in-memory store. Next, connect Supabase, then move the web screens onto the same services. See [api.md](api.md).

- **Supabase:** auth, persistence, RLS, storage for photos, server-side payroll. See [architecture](architecture.md#moving-to-supabase).
- **Payroll completeness:** official remittance file formats for SSS, PhilHealth and Pag-IBIG; BIR file formats (1601-C, alphalist DAT files, 2316 PDF); double holidays; hazard pay and service charges; a go-live import screen for year-to-date figures; bank file export; payslip PDF. Full list in the [compliance audit](payroll-compliance-audit.md#not-covered-yet).
- **Leave:** maternity leave SSS reimbursement tracking; leave calendars for teams; half-day morning or afternoon choice.
- **Scheduling:** shift templates and swaps, headcount targets per client and hour, email or push notifications ([scheduling](scheduling.md#not-yet)); per-employee holiday calendars by location (local special days); wage order tiers below the regional maximum (by sector and establishment size).
- **Timekeeping:** geofencing against office locations, liveness or face match on the photo.
- **Reports:** official SSS R-3, PhilHealth RF-1 and Pag-IBIG MCRF files, BIR alphalist DAT files, scheduled email delivery, saved filters ([reports](reports.md#not-yet)).
- **Imports:** employees and compensation from CSV.

## Known gaps in the prototype

No persistence (a reload resets the data), no real sign-in (roles come from the switcher), and the payroll rules need sign-off from a Philippine payroll accountant before real use (see [payroll rules](payroll-rules.md)).
