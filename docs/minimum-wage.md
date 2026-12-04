# Regional minimum wage

Each Regional Tripartite Wages and Productivity Board sets its region's minimum wage by wage order (RA 6727). An order often comes in tranches, each with its own start date, and sets different rates by establishment size, sector or locality. PinoyHRIS keeps every rate with its start date and lets each branch say which category applies.

Code: `lib/regions.ts`. Screens: **Payroll settings** (the table of rates) and **Organization, Branches** (each branch's region and wage category).

## How a rate is picked

- **Region and category.** A Philippine branch has a region and, where the region's order has more than one rate, a wage category. A branch that hasn't picked one uses the region's highest rate, so nobody is under-checked by default.
- **Start dates.** Each row is one category's rate from one start date. Payroll uses the row in force. When a tranche starts inside a cutoff, the higher rate applies to the whole cutoff, because from that day the person must earn at least the new rate.
- **Older periods.** Before the oldest row on file, the oldest row is used. Wage orders older than that aren't loaded.
- **Turned off.** With "Use the regional minimum wage" off in Payroll settings, the company's own figure applies to everyone.

## What uses it

| Where | What happens |
| --- | --- |
| Payroll | A daily rate below the minimum for the cutoff is flagged on the payslip and blocks finalizing. The payslip names the region, category, wage order and start date. |
| Withholding tax | Minimum wage earners are exempt on the minimum wage and its premiums (RR 11-2018). The same rate decides who is one. |
| Recruitment | An opening's pay range and an offer can't start below the monthly equivalent (daily × the divisor ÷ 12), using the rate on the target start date or the offer's start date. |

## Rates on file

As of December 4, 2026, non-agriculture. Source: [laborcode.ph](https://laborcode.ph/minimum-wage-philippines/), checked November 21, 2026.

| Region | Category | Daily | Wage order | From |
| --- | --- | --- | --- | --- |
| NCR | Non-agriculture | ₱695 | NCR-26 | 2025-07-18 |
| NCR | Non-agriculture | ₱755 | NCR-28 | 2026-09-26 |
| NCR | Retail or service with 15 or fewer workers, manufacturing with fewer than 10 | ₱658, then ₱718 | NCR-26, NCR-28 | 2025-07-18, 2026-09-26 |
| CAR | All | ₱505 | CAR-24 | 2025-12-30 |
| I | Larger, smaller establishments | ₱505, ₱480 | RB 1-24 | 2025-11-19 |
| II | All | ₱500 | RTWPB 2-24 | 2025-11-05 |
| III | Highest, lowest category | ₱600, ₱560 | RBIII-26 | 2026-04-16 |
| IV-A | Highest, middle, lowest-rate localities | ₱645, ₱590, ₱550 | IVA-23 | 2026-10-26 |
| IV-B | All | ₱455 | RB-MIMAROPA-13 | 2026-01-01 |
| V | All | ₱455, then ₱480 | RBV-23 | 2026-04-08, 2026-12-01 |
| VI | More than 10 workers, 10 or fewer | ₱590, ₱565 | VI-30 | 2026-11-20 |
| VII | Class A, Class B | ₱582, ₱542 | ROVII-27 | 2026-10-14 |
| VIII | All | ₱470 | RB VIII-25 | 2026-06-01 |
| IX | All | ₱464 | RIX-24 | 2026-06-01 |
| X | Wage Category I, II | ₱500, ₱485 | RX-24 | 2026-05-01 |
| XI | All | ₱540 | RB XI-24 | 2026-09-01 |
| XII | All | ₱460, ₱476, then ₱501 | RB XII-25, XII-26 | 2025-12-15, 2026-11-22, 2027-01-01 |
| XIII | All | ₱475 | RXIII-20 | 2026-05-01 |
| BARMM | Cotabato, Lamitan and Marawi cities | ₱436, then ₱461 | BARMM-05 | 2026-08-06, 2026-12-01 |
| BARMM | Other areas | ₱411, then ₱436 | BARMM-05 | 2026-08-06, 2026-12-01 |

Not loaded: agriculture and kasambahay rates, and the NCR-27 second tranche (₱780 from January 20, 2027), which is under litigation and not in effect.

## Keeping it current

- Add a row to `WAGE_ROWS` whenever a board issues an order or announces a tranche, and a category to `REGIONS` if the order adds one. Rows never change once a payroll has used them; a new rate is a new row.
- The Central Luzon, CALABARZON, Ilocos and Northern Mindanao categories come from a summary that doesn't map each rate to a place. Check the wage order before picking one for a branch.
- Verify every figure against the order on the [NWPC site](https://nwpc.dole.gov.ph/) before running real payroll.

## Data

`locations.wage_category` (migration 0025): the category key, or null for the region's highest rate. It needs a region. The API refuses a category the region doesn't have (`POST` and `PATCH /branches`).
