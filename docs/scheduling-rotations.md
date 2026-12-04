# Rotations, default rest days and holidays by branch

Phase 16. Builds on [scheduling.md](scheduling.md). Three things operations and HR asked for after the first schedule:

1. **Default rest days other than the weekend.** A Bluefin Health agent who always rests on Friday and Saturday shouldn't need every Friday scheduled by hand to be paid right.
2. **Shift rotations.** Paint a repeating pattern (five mornings and two off, a week of days then a week of nights) over a team for weeks in one go.
3. **Holidays by branch.** Local special days declared for a city or province (a charter day, a fiesta) apply to that branch's people only.

## Default rest days

Each person has `rest_days`: the weekdays they rest on when operations hasn't scheduled the day (0 Sunday to 6 Saturday). Empty means Saturday and Sunday, so nothing changes for anyone who isn't set.

- They are used everywhere a day isn't scheduled: the schedule grid, attendance (no absence on a rest day), leave day counts, the rest day premium in payroll (130%, Art. 93), the Art. 94 "workday before a holiday" check, and the joiner or leaver share of monthly basic pay.
- Days operations scheduled keep what was scheduled. Changing someone's rest days doesn't touch published days.
- One to six rest days. At least one, because the Labor Code gives a rest day after six workdays (Art. 91).
- The change applies to days in the open payroll period too, so set it before the cutoff closes. Finalized periods keep their payslips.

Set them on **Schedule > Rotations and rest days > Default rest days**: pick people, pick the days, **Set rest days**. **Use Sat and Sun** puts them back on the default.

## Rotations

A rotation is a named cycle of 1 to 28 days, each a shift code or a rest day. It needs at least one workday and one rest day. A cycle with more than six workdays in a row is allowed (Art. 92 lists when rest days can be worked) but warned about, as hand scheduling does.

**Apply to people** asks for the people, the first and last day, and a stagger:

- Person 1 starts on day 1 of the cycle on the first day. With a stagger of N, person 2 starts on day N + 1, person 3 on day 2N + 1, and so on, so a team spreads across the rotation and not everyone is off on the same days.
- The preview shows the first two weeks for up to eight people, how many shifts and rest days will be written, and which days are kept as they are and why.
- Days that can't be scheduled are **skipped, not refused**: past days, days past the scheduling window, approved leave, finalized payroll, before someone starts or after they leave, and days the person is already covering for someone. One person's leave doesn't block the rest of the team.
- Everything else becomes an ordinary shift assignment, with the note "Rotation: name". It replaces what was scheduled on those days. Coverage gaps, leave notifications and payroll then work as for days assigned by hand.

Editing or archiving a rotation doesn't change days it already scheduled. Apply it again to change them.

## Holidays by branch

Holidays now have an id and `location_ids`. Empty means nationwide; otherwise only people whose branch is listed get the holiday.

- **Who gets it:** `holidayFor(db, person, date)` in `lib/holidays.ts` returns the holiday that applies to a person. Payroll (premiums, unworked holiday pay, Art. 94), leave day counts, attendance reports, the overtime request form, the schedule and the leave calendar all use it.
- **Two on one day:** the stronger applies: regular, then special non-working, then special working. A Cebu special non-working day beats a nationwide special working day for Cebu people.
- **Clashes:** one nationwide holiday per date. A local holiday can't overlap a nationwide one or another local one for the same branch. Two branches can each have their own on the same date.
- **Finalized payroll:** holidays on dates in a finalized period can't be added, changed, moved or removed.
- **The page:** **Time and pay > Holidays** lists the year, filterable by branch. Admin and HR add, edit and remove. The schedule header shows "Local holiday" when one applies to a branch on screen, and the person's cell says so.
- New companies get the nationwide holidays only. Their branches are their own.
- **Where it comes from:** each holiday has a `legal_basis`, shown on the Holidays page as "Declared by".

### The national lists on file

- **2026:** Proclamation No. 1006, s. 2025, plus the two regular holidays proclaimed separately: Eid'l Fitr on March 20 (Proclamation No. 1189, s. 2026) and Eid'l Adha on May 27 (Proclamation No. 1264, s. 2026).
- **2027:** Proclamation No. 1427, including its special non-working days on February 6, March 27, November 2 and December 24. Eid'l Fitr and Eid'l Adha are added when they're proclaimed.

Migration 0025 adds both lists to every company and to the template new companies copy, skipping dates a company already has, and fills in the legal basis of rows that lack one.

### When a year's list is missing

Without a year's regular holidays, payroll pays them as ordinary days. So:

- The Payroll page warns when this year has no nationwide regular holidays on file, and from December 1 also when next year has none, with a link to the Holidays page.
- A period whose year has none can't be finalized (the button is disabled, and the API answers 409).

The sample data adds Cebu City Charter Day (February 24, special non-working) for the Cebu branch. Check each year's local proclamations for your branches; the list here is an example, not a source.

## API

| Method | Path | Who |
| --- | --- | --- |
| GET | `/shift-patterns` (`?archived=true` for all) | Anyone who can read the schedule |
| POST | `/shift-patterns` `{ name, days: [shift_code_id or null] }` | Operations, admin, HR |
| PATCH | `/shift-patterns/{id}` `{ name?, days?, archived? }` | Operations, admin, HR |
| POST | `/shift-patterns/{id}/apply` `{ employee_ids, start_date, end_date, stagger_days, dry_run? }` | Operations, admin, HR |
| PUT | `/schedule/rest-days` `{ employee_ids, rest_days: [0..6] or null }` | Operations, admin, HR |
| GET | `/holidays?year=&branch_id=` | Anyone signed in |
| POST | `/holidays` `{ date, name, kind, location_ids? }` | Admin, HR |
| PATCH, DELETE | `/holidays/{id}` | Admin, HR |

Apply answers `{ days, shifts, rest_days, skipped: [{ employee_id, date, reason }], skipped_by_reason, warnings, dry_run }`. With `dry_run: true` nothing is saved.

## Data

Migration `0025_rotations_rest_days_local_holidays.sql`, additive:

- `employees.rest_days smallint[]`, checked to 1 to 6 values from 0 to 6.
- `holidays.id` (new primary key) and `holidays.location_ids uuid[]`. The old key was `(organization_id, date)`; a partial unique index keeps one nationwide holiday per date.
- `shift_patterns` with the standard protections from 0019: no browser privileges, restrictive `org_isolation`, `org_guard` and `audit_row` triggers.

Rest days are a directory field (everyone sees them, as they see the shift code). Rotations reach operations, admin and HR only.

## Code

- `lib/schedule.ts`: `restDaysOf`, `isDefaultRest`, `validateRestDays`, `restDaysText`; `scheduleFor` uses the person's rest days.
- `lib/patterns.ts`: `validatePattern`, `patternSummary`, `cycleIndex`, `planPattern`.
- `lib/holidays.ts`: `holidayFor`, `isDayOff`, `holidaysOn`, `validateHoliday`.
- `lib/server/services/rotations.ts`: the API above.
- `features/schedule/RotationsView.tsx`, `features/time/HolidaysView.tsx`.
- Tests: `tests/rotations.test.ts`.

## Not yet

- Rest days that change over time (effective dates). Today a change applies from the open payroll period on.
- Rotations that follow a person automatically past the scheduling window. Apply again for the next weeks.
- A yearly import of the holiday proclamation. Holidays are added by hand or seeded.
