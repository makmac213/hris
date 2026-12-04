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
| 14 | Payroll completeness: SSS R-3, PhilHealth RF-1 and Pag-IBIG MCRF files; BIR 1601-C worksheet, 1604-C alphalist DAT and 2316 PDFs; bank credit file; payslip PDF; government numbers and bank accounts per person, and the employer registration | [filings.md](filings.md) |
| 15 | Leave: half days as morning or afternoon (payroll excuses the right half); team leave calendar (team, reports, everyone; teammates see dates only); SSS maternity benefit tracking with the advance, reimbursement and salary differential | [leave-calendar.md](leave-calendar.md), [maternity.md](maternity.md) |
| 16 | Scheduling: default rest days per person other than the weekend; shift rotations applied to a team over a date range, staggered, skipping leave and finalized payroll; holidays by branch (local special days) used by payroll, leave, attendance and the schedule | [scheduling-rotations.md](scheduling-rotations.md) |
| 17 | Timekeeping: office geofence per branch (flag or refuse punches away from the office, weak GPS flagged, work-anywhere people); face matching with consent and a reference photo (Amazon Rekognition, or by eye); punch review for managers and HR | [geofence-and-face.md](geofence-and-face.md) |
| 18 | Imports: employees and pay from a CSV, checked row by row with a preview before saving; matched by work email; new departments, managers inside the file, government numbers and bank accounts; the same checks on the API | [imports.md](imports.md) |

## Next

Checked against `main` on December 4, 2026. Built in this order, one pull request each:

1. **Payroll completeness** (done, phase 14, [filings.md](filings.md)): remittance files for SSS, PhilHealth and Pag-IBIG; BIR 1601-C, 1604-C alphalist DAT and 2316 PDF; bank file export; payslip PDF.
2. **Leave** (done, phase 15): a team leave calendar; half-day leave as morning or afternoon (half days exist, without the choice); maternity leave SSS reimbursement tracking.
3. **Scheduling** (done, phase 16, [scheduling-rotations.md](scheduling-rotations.md)): shift rotations; default rest days other than the weekend; holiday calendars by branch.
4. **Timekeeping** (done, phase 17, [geofence-and-face.md](geofence-and-face.md)): geofencing against office locations; face match on the time photo.
5. **Imports** (done, phase 18, [imports.md](imports.md)): employees and compensation from CSV.

Still open after these, not scheduled yet:

- **Payroll:** double holidays, hazard pay and service charges, a go-live import screen for year-to-date figures, eFPS and eBIRForms XML, per-bank fixed-width bank layouts ([compliance audit](payroll-compliance-audit.md#not-covered-yet)).
- **Scheduling:** shift swaps, headcount targets per client and hour, email or push notifications ([scheduling](scheduling.md#not-yet)); wage order tiers below the regional maximum.
- **Imports:** leave balances carried over from the old system, and Excel files directly ([imports](imports.md#not-yet)).
- **Reports:** scheduled email delivery and saved filters ([reports](reports.md#not-yet)).
- **Sign-off:** the payroll rules and the filing layouts need a Philippine payroll accountant's review before real use.

Done since the last update: the REST API runs on Supabase, the web screens save through it ([web sign-in](web-sign-in.md)), and phases 6 to 13.

## Known gaps in the prototype

The prototype (`PINOYHRIS_DATA=memory`) has no persistence and uses the view-as switcher; the signed-in app uses Supabase. The payroll rules and filing layouts need sign-off from a Philippine payroll accountant before real use (see [payroll rules](payroll-rules.md)).
