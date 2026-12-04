# Offboarding, clearance and the certificate of employment

From a resignation letter, or any other separation, to a cleared employee, released final pay and a certificate of employment. Final pay itself is calculated as before ([final-pay.md](final-pay.md)); this module tracks the work around it and the deadlines the law sets.

## Resignation

An employee resigns from **My employment** with the date of their letter, the last day they propose and, if they want, a reason. The law asks for at least 30 days' notice (Labor Code Art. 300), so PinoyHRIS refuses a proposed last day sooner than 30 days after the letter, unless the employee asks for a shorter notice. Then HR decides whether to waive it.

Admin or HR accepts the resignation and confirms the last day. A last day sooner than 30 days needs a waiver note: the company agreed to release them early. The employee can withdraw the resignation until it's accepted; after that, only HR can undo it.

Accepting records the separation (reason "resignation", the notice date is the letter date) and opens the offboarding case. The other reasons, like end of contract, dismissal after a discipline case, failed probation, authorized causes, retirement or death, are recorded by HR on the profile as before, and that opens the case too. Separations recorded elsewhere without a case, such as a dismissal decided in a discipline case, are listed so HR can start one.

## The offboarding case

One per separation: the person, the last day, the reason, and three deadlines from DOLE Labor Advisory 06-20 and the BIR:

| What | When | Basis |
| --- | --- | --- |
| Final pay released | Within 30 days of the last day | LA 06-20 |
| BIR Form 2316 given | On the last day | RR 2-98, as amended |
| Certificate of employment | Within 3 days of the request | LA 06-20 |

HR records the final pay as released with the date and the amount (prefilled from the final pay statement), and the 2316 as given with the date. The case closes when final pay is released, the 2316 is given and every clearance item is done.

**Clearance never holds final pay.** A company may require clearance, but it can't keep final pay past the 30 days. PinoyHRIS shows the final pay deadline from the day the case opens, whatever the clearance says, and flags it 7 days ahead and when overdue.

## Clearance

The case starts with a checklist. Each item belongs to an area and has an owner who ticks it off:

| Area | Owner | Items |
| --- | --- | --- |
| Team | Their manager | Turn over work and open tickets. Take them off the client's roster (agents on a client account) |
| IT | Admin | Disable accounts and email on the last day. Return each company device on record |
| Finance | HR | Settle loans and cash advances (shows the balances). Liquidate open claims (shows them) |
| Admin | Admin | Return the company ID and access card |
| HR | HR | Exit interview |

Each company asset on record for the person (laptop, phone, ID, access card, headset, and so on) becomes its own "Return" item. Ticking it records the asset as returned on that date.

An unreturned asset is not taken from final pay by itself. Deducting its value needs the employee's written authorization (Art. 113), and for loss or damage the steps in Arts. 114 and 115: they're heard and it's proven. The item shows the asset's value and says so.

## Assets

Admin and HR keep a register of company assets: kind, name, serial number, value, who has it and since when. Issuing an asset to someone and recording its return keep the history. The profile shows a person's assets, and the register lists everything with who holds it.

## Certificate of employment

Anyone, current or former, can ask for a COE. Current employees ask from **My employment** with the purpose (a loan, a visa, a new job) and whether to include their pay. HR records requests from former employees, who no longer sign in.

HR issues it within 3 days of the request (LA 06-20). The certificate states the person's name, their positions and the dates of employment, and the pay only when asked. It never states the reason for leaving. It's issued whether or not clearance is done. PinoyHRIS numbers each one and keeps the text as issued.

## Who sees what

| | Employee | Manager | Admin, HR |
| --- | --- | --- | --- |
| Their resignation | File, withdraw before it's accepted | See their team's | Accept, all |
| Offboarding case | Their last day, deadlines and what's left | Their team's, and tick Team items | Everything; tick HR, Finance, IT and Admin items |
| Assets | Their own | | Register |
| COE | Request, see their own | | Issue, record requests |

## Screens

- **Offboarding** (admin, HR, and managers for their team): open cases with the last day, clearance progress and the final pay deadline; resignations waiting; COE requests; separations without a case.
- **An offboarding case**: clearance by area, assets, final pay and 2316, exit interview notes, and the timeline.
- **Assets** (admin, HR): the register.
- **My employment** (everyone): my positions and dates, request a COE and see my certificates, resign or see my resignation and last day.

## API

| Method and path | What | Who |
| --- | --- | --- |
| `GET`, `POST /resignations`, `POST /resignations/{id}/accept`, `…/withdraw` | File, accept and withdraw resignations | The person files and withdraws; admin, HR accept |
| `GET /offboarding`, `POST /offboarding`, `GET /offboarding/{id}` | Cases; start one for a separation recorded without one | Admin, HR; managers read their team's |
| `POST /offboarding/{id}/items/{item_id}` | Tick or untick a clearance item | The item's owner |
| `POST /offboarding/{id}/final-pay`, `…/form-2316`, `…/exit-interview` | Record final pay released, 2316 given, exit interview notes | Admin, HR; never on their own case, which they see as the person does |
| `GET`, `POST /assets`, `PATCH /assets/{id}` | The asset register; issue and return | Admin, HR; people read their own |
| `GET`, `POST /coe-requests`, `POST /coe-requests/{id}/issue` | Request and issue certificates | The person requests; admin, HR issue |

## Data

Migration `0017_offboarding.sql`: `resignations`, `offboarding_cases`, `clearance_items`, `assets`, `coe_requests`. All audited.

## Not yet

- A signed PDF of the certificate, and a quitclaim and release form.
- Rehire eligibility and alumni.
- Turning off accounts in Google Workspace or Microsoft 365 directly.
