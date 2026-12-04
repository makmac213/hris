# Government filings, bank file and payslip PDF

Payroll completeness, phase 14. HR builds every file the month and the year need from the payslips: the SSS, PhilHealth and Pag-IBIG remittance files, the BIR 1601-C, the 1604-C alphalist and each 2316, the bank credit file for pay day, and a payslip PDF for each employee.

## Where it is

- **Payroll, Government filings** (`/payroll/filings`, admin and HR): what's due for a month and a year, with the due date and what each file is still missing, and a download button for each. The bank file for any pay day is on the same page.
- **Employer registration** (a button on that page): the company's TIN, branch and RDO codes, registered address, SSS, PhilHealth and Pag-IBIG employer numbers, payroll bank and account, and the person who signs the 2316 and 1601-C.
- **Profile, Pay tab** (admin and HR): each person's TIN, SSS, PhilHealth and Pag-IBIG numbers, middle name and sex as on government records, and payroll bank account. Admin and HR never edit their own, because a changed bank account moves someone's pay.
- **My pay**: Download PDF for each issued payslip, and the person's own numbers, read only.

The browser builds each file from the same data the API uses (`lib/filings.ts`), so the prototype and the signed-in app give the same bytes. The API has the same files for integrations.

## The files

| File | Agency | Format | Due |
| --- | --- | --- | --- |
| R-3 contribution collection list | SSS | Fixed-width text | Last day of the month after (RA 11199) |
| RF-1 employer remittance report | PhilHealth | CSV for EPRS | The 15th (PEN ending 0 to 4) or 20th (5 to 9) of the month after |
| MCRF membership contribution remittance | Pag-IBIG | CSV for eSRS | A window in the month after by the employer name's first letter: A to D by the 14th, E to L by the 19th, M to Q by the 24th, R to Z by month end |
| 1601-C worksheet | BIR | PDF | The 10th of the month after; December's by January 15 |
| 1604-C alphalist, Schedules 1 and 2 | BIR | DAT | January 31 |
| 2316 certificates | BIR | PDF, one page each | January 31 to employees; duplicates to the BIR by February 28 |
| 13th month pay compliance report | DOLE | CSV, to copy into reports.dole.gov.ph | January 15 |
| Bank credit file | Payroll bank | CSV | Before pay day |
| Payslip | Employee | PDF | With each payroll |

Every amount comes from the payslips: issued ones for finalized periods, the estimate for an open one. A file for an open period says so in the page.

### SSS R-3

```
00 | employer name (30) | MMYYYY | SSS employer number (10)
20 | last name (15) | first name (15) | middle initial (1) | SSS number (10) | SS month 1, 2, 3 (7 each, 2 decimals) | EC month 1, 2, 3 (5 each) | remark (1) and date MMDDYYYY (8)
99 | total SS month 1, 2, 3 (12 each) | total EC month 1, 2, 3 (10 each) | member count (6)
```

SS is the employee and employer shares together (MPF included), EC is the employer's compensation contribution (₱10 below a ₱15,000 salary credit, ₱30 from there). The month's amounts go in its column of the quarter. The remark is `1` for a new hire, `2` for a separation, `N` otherwise.

**Regular SS and the MPF.** Under RA 11199 and the 2025 schedule, contributions on the first ₱20,000 of the salary credit are regular SS, and those on the rest (up to ₱35,000) go to the member's Mandatory Provident Fund (MPF, formerly WISP). At a ₱35,000 credit: regular SS ₱1,000 employee and ₱2,000 employer, MPF ₱750 and ₱1,500, EC ₱30, ₱5,280 in all. `sssSplit` in `lib/payroll.ts` computes it, each remittance row carries `mpfEe` and `mpfEr`, and the payslip says how much goes to MPF.

The R-3 keeps them in one SS column, because the total is what the payment reference (PRN) bills. We couldn't find an official SSS layout that gives MPF its own column: SSS's published contribution collection list (R-3) form predates the MPF, and the payroll vendors we found also show MPF next to the SS amount rather than in the upload. So **SS and MPF** next to the R-3 download gives a CSV per member with regular SS and MPF apart, both shares, EC and the total, for checking against the PRN and the members' records. If SSS's R-3 validator or the employer portal asks for MPF in its own column, the split is already computed: only the line in `sssR3` changes.

### PhilHealth RF-1

Four employer lines (PEN, name, address, applicable period MMYYYY), a header row, then per member: PIN, surname, suffix, given name, middle name, birth date (MMDDYYYY), sex, monthly basic salary, personal share, employer share, status (`A` active, `NH` new hire, `S` separated) and its effective date. The last row has the share totals and the member count.

### Pag-IBIG MCRF

Four employer lines (employer ID, name, address, period YYYYMM), a header row, then per member: MID, employee ID, last, first and middle name, period, monthly compensation, employee share, employer share, voluntary savings (MP1 above the mandatory share) and remarks for new hires and separations. The last row has the totals and count.

### BIR 1601-C

A one-page worksheet with the return's compensation items for the month: total compensation (14), the minimum wage of minimum wage earners with their holiday, overtime and night pay (15 to 16), 13th month and other benefits within ₱90,000 with de minimis benefits (17 to 18), employee contributions (19), total non-taxable (21), taxable (22) and tax withheld (25). HR copies them into eFPS or eBIRForms: the return itself is filed there. Penalties and adjustments from earlier months (26 to 29) aren't included.

### BIR 1604-C alphalist (DAT)

Schedule 1 lists employees other than minimum wage earners; Schedule 2 lists minimum wage earners. Each file is named `<TIN><branch>1231<year>1604C<S1|S2>.DAT` and has:

```
H1604C,<employer TIN>,<branch>,12/31/<year>,<RDO>
D1,1604C,<employer TIN>,<branch>,12/31/<year>,<seq>,<employee TIN>,0000,"LAST","FIRST","MIDDLE",<from>,<to>,<gross>,<non-taxable benefits>,<contributions>,<taxable>,<tax due>,<withheld Jan to Dec 15>,<December adjustment>,<total withheld>,<substituted filing Y|N>
C1,1604C,<employer TIN>,<branch>,12/31/<year>,<totals of the same amounts>
```

Figures come from the year-end annualization ([year-end tax](year-end-tax.md)).

### BIR 2316

One page per employee with Part I (employee), Part II (employer), Part IV-A (gross, non-taxable, taxable, tax due, tax withheld) and Part IV-B (non-taxable details), the substituted filing statement where it applies, and signature lines for the signatory and the employee. Before December is paid, each page says it's an estimate.

### DOLE 13th month pay compliance report

PD 851 IRR Sec. 7 and DOLE Labor Advisory No. 21, s. 2026: 13th month pay is due by December 24, and each employer reports it by January 15 through the DOLE online reporting system (reports.dole.gov.ph). The report asks for the establishment's name, address and main line of business, total employment, the number of workers who received it, the amount each received and the total, and the name, position and phone of the person giving the information.

`thirteenthReport` in `lib/filings.ts` builds those figures for a year, and `thirteenthCsv` writes them as a CSV: the establishment block and totals first, then one row per person (employee number, name, rank and file or not, amount, and whether it was paid in the December payroll or in final pay). Everyone on the Philippine payroll at any time in the year counts toward total employment. Amounts come from the "13th month pay" line of the December payslips, and for people who left during the year, from their final pay. The Government filings page shows the figures under the year-end table and lists any rank-and-file employee who worked at least a month and hasn't been paid it. It needs two more registration fields, **Main product or line of business** and **Contact phone** (migration 0031).

DOLE's online form is filled in on the site, so the CSV is for copying the figures and keeping on file; there is no upload format to match.

### Bank file

Four header lines (company, funding account, bank, credit date MMDDYYYY), then per person: account number, account name, net pay, the person's bank, employee number and a reference. The last row has the count and total. People without an account are left out and listed on the page with their net pay, so HR can pay them another way. People whose net pay is zero are left out.

### Payslip PDF

Earnings and additions, time not worked, gross, contributions, tax, other deductions, net pay, then the company's shares and anything carried to the next cutoff. The PDF is A4 and uses PHP for the peso sign, because the standard PDF fonts don't have ₱.

## Checks before a file is ready

The page shows each file as ready, or what's missing:

- **Company:** the numbers that file needs (for example the SSS employer number for the R-3, the RDO and signatory for the 1601-C, the payroll bank and account for the bank file).
- **People:** who has no SSS number, PhilHealth number, Pag-IBIG MID, TIN or bank account, with a link to their profile.

Numbers are cleaned to digits and checked for length when saved: TIN 9 (an employee's branch code is dropped), SSS 10, PhilHealth 12, Pag-IBIG 12, accounts 6 to 20.

## Who sees what

| Data | Who |
| --- | --- |
| A person's numbers and bank account | The person (read only), admin and HR |
| The employer registration | Admin and HR. Others get the company name only |
| Filings and the bank file | Admin and HR, and API keys with `payroll:read` |
| A payslip PDF | The person, admin and HR |

The change log records that a number or account changed, never the number itself (`lib/audit.ts`, and `audit_private()` in migration 0023).

## API

| Method | Path | What |
| --- | --- | --- |
| GET | `/filings?month=&year=` | What's due, with what's missing per file |
| GET | `/filings/{kind}` | The file: `sss-r3`, `sss-breakdown` (month: regular SS and MPF apart), `philhealth-rf1`, `pagibig-mcrf`, `bir-1601c` (month); `bir-alphalist` (year, schedule 1 or 2); `bir-2316` (year, optional employee_id); `bank-file` (period_id); `dole-13th` (year) |
| GET | `/payroll-periods/{id}/bank-summary` | Net pay to credit, and who has no account |
| GET | `/payslips/{id}/pdf` | One payslip as a PDF |
| GET, PATCH | `/employer-registration` | The company's registrations |
| GET, PATCH | `/employees/{id}/statutory` | One person's numbers and account |

## Database

Migration `0023_filings.sql` adds `employee_statutory` (one row per employee) and `employer_registration` (one row per company), with the same protections as every other table: no browser access, the company policy, the company guard on the employee's row, and the change log. It only adds tables.

## Before the first real filing

The layouts above follow each agency's published field list. Agencies change their upload templates from time to time, so run each file through the agency's own checker once before relying on it:

1. The alphalist DAT files through the BIR Alphalist Data Entry and Validation Module, then submit through eSubmission.
2. The R-3 through the SSS R-3 validator (or the contribution upload on My.SSS).
3. The RF-1 through PhilHealth EPRS, and the MCRF through Pag-IBIG eSRS.
4. The bank file with the bank's payroll team: most banks map a CSV like this one, and some want their own fixed-width layout. Tell us the bank and its layout, and the file can be made to match.

If an agency rejects a file, the message usually names the column; the layout for each is in `lib/filings.ts` in one function.

## Not yet

- Per-bank fixed-width layouts (BDO, BPI, Metrobank) once the company's payroll bank confirms theirs.
- eFPS and eBIRForms XML (the 1601-C is a worksheet to copy from).
- Emailing payslips on pay day, and the employee's acknowledgment.
- SSS and Pag-IBIG loan billing reconciliation against the agencies' billing files.
