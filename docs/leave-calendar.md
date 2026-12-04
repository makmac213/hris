# Leave calendar and half days

Part of the leave group (phase 15), with [maternity benefits](maternity.md).

## Half days: morning or afternoon

A half day is now the morning or the afternoon. Request leave asks **How long**: whole days, morning only or afternoon only. The API takes `half_day_part: "am" | "pm"` with `half_day: true` and refuses a half day without it.

| | Morning (AM) | Afternoon (PM) |
| --- | --- | --- |
| The person | Comes in for the second half of their shift | Leaves after the first half |
| Payroll | Excuses arriving late, up to half the schedule, then the grace period applies from the afternoon start | Excuses leaving early, up to half the schedule. Arriving late is still late |
| Same day | The other half is still free to request | The same |

A morning and an afternoon on the same day count as a whole day of leave. Half days filed before this change have no part; payroll treats them as before (either half).

The schedule cell shows the part (`½ VL AM`), and approvals, My leave and the calendar say morning or afternoon.

## The team leave calendar

**Leave calendar** (`/leave-calendar`, in everyone's menu and linked from My leave and Leave policies) shows a month: one row per person, one column per day, with weekends and holidays shaded. Approved leave is filled in; leave waiting for approval is outlined and doesn't count in the **Away** row at the bottom. Maternity and other calendar-day leave covers every day; other leave covers workdays only.

| View | Who has it | People | What it shows |
| --- | --- | --- | --- |
| My team | Anyone with a manager | Themselves and everyone with the same manager | Teammates: approved leave as dates only ("Off"), never the type or reason |
| My reports | Managers | Their direct reports | Type, status, half days, pending leave |
| Everyone | Admin, HR, operations | Everyone, filtered by department; by default only people with leave that month | Type and status (operations: approved leave without the reason, as before) |

Teammates' approved leave reaches the browser with the leave type and reason removed (`lib/visibility.ts`), so the dates are all a colleague can learn.

API: `GET /leave-calendar?month=2026-12&scope=team|reports|everyone&department_id=`.

## Code

- `lib/leave-calendar.ts`: scopes, people, the month's cells, counts.
- `lib/leave.ts`: `validateLeave` takes the part; `leaveByDate` merges two halves.
- `lib/payroll.ts`: the half-day cover by part.
- `features/leave/LeaveCalendarView.tsx`.
- Migration `0024_leave_calendar_and_maternity.sql`: `leave_requests.half_day_part`.
