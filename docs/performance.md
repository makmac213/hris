# Performance and probation reviews

How PinoyHRIS runs performance reviews: goals for the year, a self review, the manager's review, and the conversation after. And how it handles the probationary evaluation that decides whether someone becomes regular, which Philippine law makes time-bound.

## Rating scale

| Rating | Label |
| --- | --- |
| 5 | Outstanding |
| 4 | Exceeds expectations |
| 3 | Meets expectations |
| 2 | Needs improvement |
| 1 | Unsatisfactory |

## What's rated

- **Competencies:** the company's list, the same for everyone. PinoyHRIS ships with Quality of work, Productivity, Teamwork, Communication, Initiative and Reliability. HR changes them under **Performance, Standards**.
- **Goals:** each person's goals for the review period, with a weight. Weights add up to 100. The person or their manager adds them; both see them. Each goal has a due date and progress.
- **Probation standards:** a separate list used only for probationary evaluations. These are the standards the person signed on day one (see [documents.md](documents.md#probation-standards)). PinoyHRIS ships with Attendance and punctuality, Quality of work, Meets targets, Follows company policies, and Completes training.

The overall rating is a weighted average: goals count for the cycle's goal weight (60% by default) and competencies for the rest. If the person has no goals, competencies count for everything. A probationary evaluation is the plain average of the standards.

## Review cycles

HR creates a cycle with a name, the period it covers, a self review due date and a manager review due date, then launches it. Launching creates a review for everyone who is active, started before the period ended, and has a manager. People still on probation are left out: they get probationary evaluations instead.

## A review, step by step

| Step | Who | What happens |
| --- | --- | --- |
| 1. Self review | The person | Rates each goal and competency, and writes what went well and what to work on. Probationary evaluations skip it. |
| 2. Manager review | The direct manager at launch | Rates each goal and competency, writes strengths and areas to improve, and sees the self review while doing it. |
| 3. Share | The manager | After talking it through, the manager shares it, and the person can now see it. |
| 4. Acknowledge | The person | Confirms they've seen it, and can add a comment. Acknowledging isn't agreeing. |

Admin and HR see every review. A manager sees the reviews of their direct reports. The person sees their own self review, and the manager's review once it's shared. Nobody reviews themselves.

The manager can submit without the self review once its due date has passed.

## Probationary evaluations

Labor Code Art. 296: a probationary employee becomes regular if they meet the reasonable standards made known at hiring, and probation can't go past six months. If they work past the end of probation without a decision, they're regular. So PinoyHRIS schedules two evaluations for each probationary employee in a Philippine office:

| Evaluation | Due |
| --- | --- |
| Mid-probation | Day 90 |
| Final | 15 days before probation ends, so a decision and notice can go out in time |

The manager rates each probation standard and recommends: **regularize** or **don't regularize**. A recommendation not to regularize must name the standards not met.

Then admin or HR decides:

- **Regularize:** they become regular the day after probation ends, or an earlier date HR picks. Their employment terms change and the history shows it.
- **Don't regularize:** PinoyHRIS sets their last day, no later than the probation end date, with the separation reason "Didn't meet the standards for regularization", and records the date of the written notice. It refuses if the standards weren't given in writing at hiring, because then the person is already regular (Art. 296), and if the last day is after the probation end.

PinoyHRIS shows the people on probation, their evaluation dates and what's overdue under **Performance, Probation**.

## Alerts

| When | Who |
| --- | --- |
| A probationary evaluation is due within 14 days, or overdue | The manager and HR, on the Performance page |
| A final evaluation is done and needs a decision | HR |
| A cycle's self review is due within 7 days and not submitted | The person, on My reviews |
| A manager review is overdue | The manager and HR |

## Screens

- **Performance** (admin, HR and managers): Probation, Reviews (the current cycle's progress by person and state), Cycles (HR), Standards (HR).
- **A review**: the form for whoever's step it is, and the finished review for everyone who may see it.
- **My reviews** (everyone): my goals for the current cycle, my reviews, and what's waiting on me.
- **Profile, Performance tab** (the person, their manager, admin, HR): reviews and goals.

## API

| Method and path | What | Who |
| --- | --- | --- |
| `GET`, `POST /review-cycles`, `POST /review-cycles/{id}/launch`, `…/close` | Cycles | Read: anyone. Write: admin, HR |
| `GET`, `POST /competencies`, `PATCH /competencies/{id}` | Competencies and probation standards | Read: anyone. Write: admin, HR |
| `GET`, `POST /goals`, `PATCH /goals/{id}` | Goals. Filter: `employee_id`, `cycle_id` | The person, their manager, admin, HR |
| `GET /reviews`, `GET /reviews/{id}` | Reviews, as each viewer may see them. Filters: `employee_id`, `cycle_id`, `kind`, `status` | As above |
| `POST /reviews` | Start a probationary evaluation | The manager, admin, HR |
| `POST /reviews/{id}/self`, `…/manager`, `…/share`, `…/acknowledge` | The steps | The person, the reviewer |
| `POST /reviews/{id}/probation-decision` | Regularize, or not | Admin, HR, never their own |
| `GET /probation` | People on probation with their evaluation dates and state | The manager (their team), admin, HR |

## Data

Migration `0014_performance.sql`: `competencies`, `review_cycles`, `goals`, `performance_reviews` (ratings as JSON keyed by competency or goal id). All audited.

## Not yet

- 360 feedback from peers.
- Calibration across teams.
- Linking ratings to pay increases.
