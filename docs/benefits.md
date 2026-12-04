# Benefits and claims

HMO coverage for employees and their dependents, expense claims paid back through payroll, and a single place where a person sees everything they get on top of their salary. Allowances stay what they are today, pay items ([payroll](modules/payroll.md)); this module only shows them alongside the rest.

## HMO plans

A plan is what the company bought from an HMO provider: the provider (Maxicare, Intellicare, Medicard and so on), the plan name, the room type, the maximum benefit limit a year, and what it costs.

| Field | Meaning |
| --- | --- |
| Provider, plan name | As on the HMO contract |
| Room | Ward, semi-private or private |
| Annual limit | Maximum benefit limit per person per year (MBL) |
| Premium per member | What the company pays the HMO a month for each covered person, employee or dependent |
| Free dependents | How many dependents the company pays for. Each one past that is charged to the employee |
| Eligible | Everyone from hire, or regular employees only (after probation). Contractors and interns are never eligible. Plans cover people in Philippine branches; health insurance elsewhere is out of scope |
| Active | Inactive plans take no new enrollments; people already on one stay until moved |

The employee's share for extra dependents is a payroll deduction. It's an insurance premium advanced by the employer, so it needs the employee's written consent (Labor Code Art. 113, DO 195-18). PinoyHRIS won't enroll an extra dependent without a reference to the signed consent, and it adds the deduction as a pay item split across both cutoffs, starting with the coverage date.

## Enrollment

Admin or HR enrolls a person in a plan from a date. PinoyHRIS refuses:

- a person the plan isn't for (wrong type, or still on probation when the plan is for regular employees),
- a second active enrollment for the same person. Moving to another plan ends the old one the day before.

Coverage ends on the person's last day when they're separated, and the dependents with it. The Benefits screen lists eligible people who aren't enrolled, so nobody is missed after regularization.

## Dependents

Dependents are the people an employee declares: name, relationship, birth date, and for a spouse the marriage date. They're kept on the employee's record, and an enrollment covers some or all of them.

Who can be covered follows the usual HMO rules in the Philippines:

| Relationship | Who | Age |
| --- | --- | --- |
| Spouse | Legal spouse, for married employees | Any |
| Child | Unmarried, legitimate, illegitimate, adopted or step-child | Under 21 |
| Parent | Only for single employees (no spouse declared) | Under 65 |
| Sibling | Only for single employees (no spouse declared) | Under 21 |

An employee asks to add a dependent from **My benefits**, with the proof they'll submit (marriage or birth certificate). HR approves or returns the request; approved dependents join the coverage from the date HR sets. A dependent who turns 21 (child, sibling) or 65 (parent) drops off at the next renewal; the Benefits screen lists who ages out in the next 60 days.

## Claims

A claim is an expense the company pays back: medical not covered by the HMO, transport for client visits, internet for remote work, training fees, and so on. Each claim type has:

| Field | Meaning |
| --- | --- |
| Name | "Medical reimbursement", "Transportation", "Internet" |
| Limit | A peso amount a year or a month per person, or none |
| Receipt | Required or not. With a receipt, the claim is a liquidated reimbursement, not compensation, so it isn't taxed (RR 2-98, Sec. 2.78.1(A)(7)) |
| Filed within | Days after the expense date a claim can be filed (default 60) |
| Eligible | Everyone, or regular employees only |
| Active | Inactive types take no new claims |

An employee files a claim with the type, the expense date, the amount, what it was for, and the receipt (number and file). PinoyHRIS refuses a claim:

- past the filing window, or dated in the future,
- above what's left of the limit for the year or month. Pending and approved claims count against it,
- with a receipt number already used on another claim of the same type,
- without a receipt where the type needs one.

The person's direct supervisor or an approver role decides ([approvals.md](approvals.md)), never their own. They approve the full amount, approve less with a reason (part of the receipt isn't covered), or reject with a reason. The employee can cancel a claim until it's decided.

An approved claim is paid with the next payroll as a one-time reimbursement earning on the payslip, not taxed. Once that payslip is issued the claim shows as paid, with the period.

| State | Meaning |
| --- | --- |
| Submitted | Waiting for a decision |
| Approved | Will be paid with the next payroll |
| Paid | On an issued payslip |
| Rejected | With a reason |
| Cancelled | Withdrawn by the employee before a decision |

## Allowances

Rice, laundry, meal, transport and the like are pay items with their legal treatment (de minimis up to the RR 29-2025 ceilings, or taxable). Nothing about them changes. **My benefits** lists the person's current allowances with the amount per cutoff and whether they're taxed.

## Who sees what

| | Employee | Approver (supervisor, approver roles) | Admin, HR |
| --- | --- | --- | --- |
| Plans and claim types | Read | Read | Read and write |
| Their own enrollment, dependents, claims and allowances | Yes | | Everyone's |
| Others' claims | | The people they approve for | Everyone's |
| Others' dependents | | | Yes |
| Decide claims | | Yes, never their own | Yes, never their own |
| Enroll, approve dependents | | | Yes |

Dependents' details are personal information under RA 10173: only the employee and admin and HR see them, never managers.

## Screens

- **Benefits** (admin, HR): HMO (plans, who's enrolled, eligible people not enrolled, dependents aging out), Dependent requests, Claims (all claims, filter by state), Claim types.
- **Approvals**: claims join leave, overtime and corrections, for whoever approves the person.
- **My benefits** (everyone): my HMO coverage and dependents (with "Add a dependent"), my claims with what's left of each limit (with "File a claim"), my allowances.
- **Profile**, Benefits tab (admin, HR): the same for one person.

## API

| Method and path | What | Who |
| --- | --- | --- |
| `GET`, `POST /hmo-plans`, `PATCH /hmo-plans/{id}` | HMO plans | Read: anyone. Write: admin, HR |
| `GET`, `POST /hmo-enrollments`, `POST /hmo-enrollments/{id}/end` | Enroll a person; end coverage | Admin, HR; the person reads theirs |
| `GET`, `POST /dependents`, `POST /dependents/{id}/decision` | Declare a dependent; approve or return | The person files and reads theirs; admin, HR decide |
| `GET`, `POST /claim-types`, `PATCH /claim-types/{id}` | Claim types | Read: anyone. Write: admin, HR |
| `GET`, `POST /claims`, `GET /claims/{id}`, `POST /claims/{id}/decision`, `POST /claims/{id}/cancel` | File, decide and cancel claims | The person; their approvers; admin, HR |
| `GET /benefits/{employee_id}` | One person's coverage, dependents, claims, limits left and allowances | The person, admin, HR |

## Data

Migration `0016_benefits.sql`: `hmo_plans`, `hmo_enrollments`, `dependents`, `claim_types`, `claims`. All audited. An approved claim also writes a one-time `pay_items` row (category `reimbursement`), and an enrollment with extra dependents writes an `insurance` deduction.

## Not yet

- HMO provider files: the monthly enrollment and billing list in each provider's format.
- Receipt scanning and reading the amount from the photo.
- Flexible benefit credits (a budget the employee spends across categories).
- Group life insurance and retirement plans.
