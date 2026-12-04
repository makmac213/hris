# Discipline and incidents

How PinoyHRIS handles a breach of the code of conduct, from the first incident report to the decision, so that every penalty follows due process. Philippine law calls this the two-notice rule: a notice to explain (NTE), a real chance to be heard, then a written notice of decision.

## Code of conduct

The company keeps a list of offenses. Each one has a gravity and a penalty ladder: what the first, second and later offenses lead to. PinoyHRIS ships with a common Philippine list, and HR changes it under **Discipline, Code of conduct**.

| Code | Offense | Gravity | 1st | 2nd | 3rd | 4th | Just cause (Art. 297) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A-1 | Habitual tardiness | Minor | Written warning | 1-day suspension | 3-day suspension | Dismissal | Gross and habitual neglect |
| A-2 | Absence without leave | Less serious | Written warning | 3-day suspension | 7-day suspension | Dismissal | Gross and habitual neglect |
| A-3 | Sleeping on duty | Less serious | Written warning | 3-day suspension | Dismissal | | Gross and habitual neglect |
| B-1 | Discourtesy to co-workers or customers | Minor | Verbal warning | Written warning | 3-day suspension | 7-day suspension | |
| B-2 | Refusing a lawful order | Serious | 7-day suspension | Dismissal | | | Willful disobedience |
| B-3 | Fighting or assault at work | Grave | Dismissal | | | | Serious misconduct |
| B-4 | Sexual harassment (RA 7877, RA 11313) | Grave | Dismissal | | | | Serious misconduct |
| C-1 | Falsifying time records | Serious | 15-day suspension | Dismissal | | | Fraud |
| C-2 | Theft or fraud | Grave | Dismissal | | | | Fraud |
| C-3 | Sharing customer or personal data without authority | Serious | 15-day suspension | Dismissal | | | Breach of trust |
| D-1 | Breaking a safety rule | Less serious | Written warning | 3-day suspension | 7-day suspension | Dismissal | Gross and habitual neglect |

- **Penalties:** verbal warning, written warning, suspension of a number of workdays, or dismissal. Past the last step, the last step repeats.
- **Dismissal** can only be on the ladder of an offense tied to a just cause under Labor Code Art. 297 (serious misconduct, willful disobedience, gross and habitual neglect, fraud, breach of trust, a crime against the employer or family, or an analogous cause).
- **Counting:** an offense counts toward the next step if the person was found liable for the same offense within the reset period, 12 months by default. Older ones are kept on record but don't count.
- **Suspension** is at most 30 days per offense.

## A case, step by step

| Step | Who | What PinoyHRIS checks |
| --- | --- | --- |
| 1. Report | The person's manager (anyone up the line), admin or HR | Who, which offense, when, what happened, witnesses. The employee isn't told yet. |
| 2. Notice to explain | Admin or HR | The specific acts, the rule broken, and the heaviest penalty it can lead to, including dismissal if it can. At least 5 calendar days to answer (King of Kings Transport v. Mamac, G.R. 166208, 2007). The employee gets a notification. |
| 3. Explanation | The employee, or HR records a paper one | Written answer, and whether they want a hearing. After the due date with no answer, HR can go on to a decision, and the record says no explanation came in. HR can extend the due date. |
| 4. Hearing | Admin or HR | Required when the employee asks for one (Perez v. PT&T, G.R. 152048, 2009). PinoyHRIS suggests one whenever dismissal is possible. Date, place, who attended, notes. |
| 5. Decision | Admin or HR | Not before the explanation is in or its due date has passed, and not before a requested hearing is held. Either cleared, or liable with a penalty no heavier than the ladder allows, and the reasons. The employee gets the notice of decision. |

HR can also close a case before the decision ("Dropped") with a reason, for example when the report turns out to be a misunderstanding.

### States

| State | Meaning |
| --- | --- |
| Reported | Waiting for HR to issue the notice to explain |
| Waiting for explanation | Notice issued, explanation not yet due |
| No explanation | The due date passed with no answer; ready for a decision |
| Explained | Answer in; ready for a decision |
| Hearing | Hearing asked for or scheduled, not yet held |
| Decided | Notice of decision issued |
| Dropped | Closed without a decision |

### Suspension and payroll

A suspension covers the person's next scheduled workdays from its start date: a 3-day suspension starting on a Wednesday, for someone who works Monday to Friday, covers Wednesday, Thursday and Friday. Those days are unpaid, and the payslip shows them on their own line, "Suspension", not as absences.

### Preventive suspension

While a case is open, HR can keep the person away from work when their presence is a serious and imminent threat to the life or property of the company or co-workers, for example in a theft or data breach case (Omnibus Rules, Book V, Rule XIV, Secs. 8 and 9). PinoyHRIS asks for the reason.

- Up to 30 calendar days are unpaid.
- Days past the 30th are paid: the law lets the company extend it only if it pays the person. PinoyHRIS pays them automatically.
- Preventive suspension isn't a penalty, and it ends when the case is decided or dropped. HR can weigh the days already served when choosing the penalty.

### Dismissal

A decision of dismissal sets the person's last day and the separation reason "Dismissal for just cause", which brings up their final pay. The final pay check for just cause turns green once a decided case with a dismissal is on file.

## Who sees what

| | Employee | Their manager | Admin, HR |
| --- | --- | --- | --- |
| A case about them | From the notice to explain on: the notice, their explanation, the hearing date and the decision | Cases they reported: the state only | Everything |
| Report an incident | | About their team | About anyone |
| Issue a notice, record a hearing, decide | | | Yes, never in their own case |

Who reported the incident is shown to HR, not the employee. Cases are personal information under the Data Privacy Act: nobody else sees them, and the audit trail records every step.

## Notifications

| When | Who | Says |
| --- | --- | --- |
| Notice to explain issued | The employee | The offense and the date the explanation is due |
| Explanation submitted | The person who issued the notice | Who explained and whether they asked for a hearing |
| Hearing scheduled | The employee | Date, time and place |
| Decision issued | The employee | Cleared, or the penalty and when it takes effect |

## Screens

- **Discipline** (admin and HR): "Needs action" lists what's waiting on HR (new reports, explanations to decide on, overdue answers, hearings to hold, preventive suspensions near 30 days). "All cases" lists every case with filters. "Code of conduct" lists the offenses and their ladders.
- **A case** shows the steps as a timeline with the next action.
- **Report an incident**: from the Discipline page, and for managers from a team member's profile.
- **Profile, Conduct tab** (the person, admin, HR): their cases and record.
- **My cases** (the employee): their open notice, where they write the explanation, and their record.

## API

| Method and path | What | Who |
| --- | --- | --- |
| `GET`, `POST /offense-types`, `PATCH /offense-types/{id}` | The code of conduct | Read: anyone. Write: admin, HR |
| `GET /cases` | Cases. Filters: `employee_id`, `state`. HR sees all; an employee sees their own from the notice on; a manager sees the state of cases they reported | As described |
| `POST /cases` | Report an incident | The person's manager, admin, HR |
| `GET /cases/{id}` | One case with its steps | As above |
| `POST /cases/{id}/nte` | Issue the notice to explain | Admin, HR |
| `POST /cases/{id}/explanation` | Submit the explanation | The employee; admin and HR record a paper one |
| `POST /cases/{id}/hearing` | Schedule a hearing, or record that it was held | Admin, HR |
| `POST /cases/{id}/extend` | Move the explanation due date later | Admin, HR |
| `POST /cases/{id}/preventive-suspension` | Start a preventive suspension | Admin, HR |
| `POST /cases/{id}/decision` | Issue the notice of decision | Admin, HR, never in their own case |
| `POST /cases/{id}/drop` | Close without a decision | Admin, HR |

## Data

Migration `0013_discipline.sql`: `offense_types` (code, name, category, gravity, just cause, ladder as JSON, reset months, active) and `disciplinary_cases` (the report, the notice, the explanation, the hearing, preventive suspension, the decision, each with who and when). Both are audited.

## Not yet

- Appeals to a higher officer.
- Printing the notices as letters on company letterhead.
- A discipline report (cases by offense, department and outcome).
