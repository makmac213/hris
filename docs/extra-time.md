# Time outside the schedule

Fixes finding M1 of the [Philippine labor compliance review](ph-labor-compliance-review.md#m1-unapproved-time-outside-the-schedule-is-never-paid).

The principle stays: **pay follows the shift code, and time outside it is paid only as approved overtime.** A written policy requiring prior approval is valid. But hours the company "suffered or permitted" someone to work are hours worked (Labor Code Art. 84; IRR Book III Rule I Sec. 4), and NLRC money claims rely on time records. So unpaid time outside the schedule can't just sit there: someone with authority has to look at it and decide, and the decision has to be on file.

## What counts

`computeDay` in `lib/payroll.ts` already measured `unapprovedExtraMin`: time recorded outside the schedule, less approved and pending overtime and less arriving early, when it's 30 minutes or more. For managerial staff it's always zero (Art. 82). Each such day now also carries the stretch it falls in (`extraFrom`, `extraTo`): from the end of the schedule (or the first time in on a rest day without a schedule), past any overtime already filed, to the last time out.

A day needs a decision when it has unapproved time and none of these:

- an approved overtime request covering it (then it's paid and isn't unapproved any more),
- a **rejected** overtime request for that day (the approver already said no; the payslip shows "overtime request rejected" with the note),
- a "not work" decision covering at least that many minutes. If more time is recorded later (a correction), the day needs a new decision.

## Deciding

**Approvals > Outside schedule** lists each undecided day to the person's direct supervisor and the approver roles, never to the person. For each day:

| Choice | What's saved |
| --- | --- |
| **Pay as overtime** | An approved overtime request for the stretch, filed and decided by the approver ("Time recorded outside the schedule, approved at payroll review"). Paid like any overtime, only for minutes the records show. Not offered over 12 hours, which the overtime table refuses. |
| **Not work** | An `extra_time_reviews` row: minutes, reason, who decided and when. Reasons offered: stayed for personal reasons, forgot to time out, waiting for a ride or the rain to stop, or something else (5 characters or more). |

The payslip's day-by-day table shows either "Approved OT" or "N outside schedule, not work: reason".

API: `GET /api/v1/extra-time` and `POST /api/v1/extra-time/decision` with `{ employee_id, work_date, decision: "overtime", note? }` or `{ employee_id, work_date, decision: "not_work", reason }`. Nobody decides their own time; a finalized period can't be changed.

## Finalizing

Payroll can't be finalized while any day in the period is undecided: the Payroll screen says "Decide N days of time outside the schedule in Approvals first", and the API answers 409. Each payslip has `extraToReview`, the number of such days.

## Written overtime policy

The File overtime dialog has an "Overtime policy" section (`OVERTIME_POLICY` in `lib/extratime.ts`): approval first, only recorded time is paid at the legal rates, unfiled time goes to the approver before payroll closes and the payslip shows the decision, and overtime can be required only in the cases Art. 89 allows.

## Database (migration 0030)

`extra_time_reviews`: id, organization_id, employee_id, work_date, minutes (> 0), reason (5 to 500 characters), decided_by (never the employee), decided_at. Same row-level security, company guard and audit trigger as other tables.
