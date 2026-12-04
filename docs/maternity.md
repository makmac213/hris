# Maternity benefits

Tracking the SSS maternity benefit for each maternity leave (RA 11210 and its IRR, SSS Circular 2019-009). Part of the leave group (phase 15).

## How it works in the Philippines

1. The employee tells the company about the pregnancy and files maternity leave.
2. The company submits the maternity notification to SSS.
3. The company **advances the full SSS benefit** to the employee within 30 days of the leave application.
4. After the delivery, the company files for **reimbursement** from SSS, which pays the company.
5. The company also pays the **salary differential**: full pay for the leave less the SSS benefit. Distressed employers, retail and service businesses with 10 or fewer workers, and micro enterprises are exempt.

## The benefit

Daily benefit = the six highest monthly salary credits in the 12 months before the semester of the delivery ÷ 180. Only the regular SS credit counts, up to ₱20,000 (the part above goes to the MPF). Times:

| Kind | Days | Most |
| --- | --- | --- |
| Live birth | 105 | ₱70,000 |
| Live birth, solo parent | 120 | ₱80,000 |
| Miscarriage or emergency termination | 60 | ₱40,000 |

The app suggests the salary credit from current pay; HR confirms it against the employee's SSS record, because it depends on contributions before the current pay.

The salary differential uses the monthly rate over 30 days (maternity leave counts calendar days), times the days, less the benefit.

## In the app

- **Maternity benefits** (`/leave/maternity`, admin and HR): approved maternity leave not tracked yet (**Start tracking**), then each benefit with the delivery date, the SSS benefit, the salary differential and the next step with its due date. Overdue steps are red, and the menu shows how many need attention. Totals: advanced, reimbursed, still to collect and differential owed.
- **Update** records each step in order: SSS notified (due 5 days after the leave was filed), benefit advanced with the amount (due 30 days after), reimbursement claim filed (needs the actual delivery date), and the reimbursement received with the amount. A reimbursement below the advance is flagged.
- **My leave** shows the employee their own benefit: the amount, when it's paid, and the differential.
- Admin and HR never record their own.

API: `GET`, `POST /maternity-claims`, `PATCH /maternity-claims/{id}`.

## Not yet

- Payroll doesn't yet split the leave pay into the SSS benefit (not taxable) and the differential (taxable). Today maternity leave is paid as ordinary paid leave days. Confirm the treatment with the payroll accountant before the first real case.
- Uploading the SSS forms and proof of delivery (use the 201 file meanwhile).
- The father's 7 days transferred from the mother's leave.

## Sources

- RA 11210 (105-Day Expanded Maternity Leave Law) and its IRR.
- SSS Circular 2019-009 and the SSS maternity benefit page for the salary credit and the reimbursement steps.
