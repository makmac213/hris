# Philippine labor law compliance review

December 4, 2026. A review of PinoyHRIS against Philippine labor, social security, tax and data privacy rules in force today. Rates were re-checked against current sources and compared with the code (`lib/payroll.ts`, `lib/regions.ts`, `lib/leave.ts`, `lib/mock-data.ts`, `lib/filings.ts`, `lib/schedule.ts`, `lib/discipline.ts`) and the existing docs ([payroll rules](payroll-rules.md), [payroll compliance audit](payroll-compliance-audit.md), [leave rules](leave-rules.md), [employment terms](employment-rules.md), [final pay](final-pay.md), [year-end tax](year-end-tax.md)).

No code was changed in this review. Each finding has a severity and a proposed fix.

> **Bottom line.** The rates and formulas are right: SSS, PhilHealth, Pag-IBIG, the TRAIN tax tables, de minimis ceilings, premium pay, night differential, 13th month, final pay and due process all match current rules. The gaps are in **data that goes stale**. Holidays exist only for 2026 and HR can't add any, so every holiday from January 1, 2027 will be paid as an ordinary day. The regional minimum wage table holds one figure per region, so wage tranches that started on December 1, 2026 aren't applied. Fix those two before the first 2027 payroll.
>
> This is research, not legal advice. Have a Philippine labor lawyer and payroll accountant sign off before real payroll runs.

## Severity

| Level | Meaning |
| --- | --- |
| Critical | Wrong pay for many people soon, or a violation that is hard to undo |
| High | Wrong pay or a refused legal entitlement in common cases, or a clear legal duty not met |
| Medium | Wrong in specific cases, or a filing or report the app should produce |
| Low | Edge cases, documentation, or risks to manage by policy |

## Summary

| # | Severity | Area | Finding |
| --- | --- | --- | --- |
| C1 | Critical | Holidays | Only 2026 holidays exist, two 2026 regular holidays are missing, and HR has no way to add holidays |
| C2 | Critical | Minimum wage | One wage figure per region, with no effective dates, so new tranches are missed |
| H1 | High | Maternity and paternity | Maternity leave is capped at 105 days for everyone; the 120-day solo parent case and the days given to the father can't be filed |
| H2 | High | Night shifts | Hours after midnight that fall on a rest day are paid as ordinary time |
| H3 | High | Data privacy | No privacy notice where time photos and GPS are collected, and no in-app privacy notice |
| M1 | Medium | Overtime | Time outside the schedule without an approved request is never paid, even when the company let it happen |
| M2 | Medium | 13th month | The DOLE 13th month compliance report (due January 15) isn't produced |
| M3 | Medium | SSS | The R-3 file puts regular SS and MPF in one column; confirm the current SSS layout |
| M4 | Medium | Data privacy | Breach notification timeline in the docs needs the NPC 2026 clarification; NPC registration and DPO are still open |
| L1 | Low | Holidays | Double regular holidays (300%) aren't modelled |
| L2 | Low | Special days | Paying unworked special days by default can become a company practice that can't be withdrawn |
| L3 | Low | Authorized causes | The DOLE termination report (30 days before) is checked but not generated |
| L4 | Low | Leave | SIL exemptions for small establishments and field personnel aren't modelled (the app errs on the generous side) |
| L5 | Low | Verify list | Open "verify" items carried over from the payroll audit |

## Critical

### C1. Holidays stop at December 31, 2026

**Status: fixed** in PR #29: holidays screen, local holidays, the 2027 list, the 2026 Eid holidays, the missing-year warning and the finalize block.

**What the law says.** Regular holidays pay 100% when not worked (if present or on paid leave the workday before) and 200% when worked; special non-working days pay 130% when worked (Labor Code Arts. 93 and 94, as amended by RA 9849; DOLE holiday pay advisories). The holidays for 2027 are set by **Proclamation No. 1427**: 10 regular holidays, 4 special non-working days, 1 special working day, plus 4 additional special non-working days (February 6, March 27, November 2 and December 24, 2027). Eid'l Fitr and Eid'l Adha are regular holidays declared by separate proclamations each year. Local special days (city and province founding days) are declared by proclamation for those places only.

**What the app does.**

- Holidays are a seed list for 2026 only (`lib/mock-data.ts`, "Proclamation No. 1006, s. 2025"). New companies copy it at sign-up (`lib/tenants.ts`).
- **Eid'l Fitr (March 20, 2026, Proclamation No. 1189) and Eid'l Adha (May 27, 2026, Proclamation No. 1264) are missing.** Any 2026 payroll run in the app that covered those dates underpaid people who worked them and people who were entitled to them unworked.
- There is no holiday screen or API. HR can't add next year's list, the Eid holidays, or local holidays.

**Effect.** From January 1, 2027 every holiday will be treated as an ordinary day: no holiday pay for unworked regular holidays (monthly-paid staff would be docked as absent if they have no time record), and no premiums for people who work them. In a BPO that works through holidays, this underpays most of the floor.

**Fix.**

1. Add a **Holidays** screen under Payroll settings (admin and HR): date, name, kind (regular, special non-working, special working), legal basis, and scope (national, or specific work locations for local holidays). Same in the API.
2. Ship the 2027 national list from Proclamation No. 1427, including the 4 additional special days, as the default for every company, and add Eid'l Fitr and Eid'l Adha when they are proclaimed.
3. Add the two missing 2026 Eid holidays to the seed and flag any finalized 2026 payroll that crossed March 20 or May 27 for a pay adjustment.
4. Warn on the Payroll page from December 1 when next year has no regular holidays on file, and block finalizing a period that has none in a year with no list.
5. Use the work location of the person (as minimum wage already does) to apply local holidays.

### C2. Minimum wage tranches aren't applied

**Status: fixed** in PR #28 ([minimum wage](minimum-wage.md)).

**What the law says.** Each Regional Tripartite Wages and Productivity Board sets the minimum by wage order, often in tranches with their own effective dates, and by sector, establishment size or locality. Paying below it is a violation (RA 6727) and also decides whether someone is a minimum wage earner for tax (RR 11-2018).

**What the app does.** `lib/regions.ts` holds a single daily figure per region. Its own notes show the problem:

- Bicol: ₱455, "rises to ₱480 on December 1, 2026". Today the app still uses ₱455.
- BARMM: "second tranche December 1, 2026". Not applied.
- SOCCSKSARGEN: "rises to ₱501 on January 1, 2027". Will be missed.
- Ranges by province, locality, size and sector (Central Luzon ₱560 to ₱600, CALABARZON ₱550 to ₱645, NCR ₱718 for small retail and service) are only notes; payroll uses one number.

NCR is correct: **₱755 under Wage Order No. NCR-28, from September 26, 2026**.

**Effect.** The below-minimum check (which blocks finalizing) and the minimum wage earner tax exemption use the wrong figure. A company in Bicol could finalize pay below the new minimum, and the app would tax people who are now minimum wage earners, or exempt people who no longer are.

**Fix.**

1. Make wage rows effective-dated: `region, category, daily, wage_order, effective_from`. Pick the row in force on each day of the cutoff (a tranche can start mid-cutoff).
2. Let each work location choose its category (province or locality, sector, establishment size) so the right row applies.
3. Load Bicol and BARMM December 2026 tranches and SOCCSKSARGEN January 2027 now, and re-check every region against the wage orders on the NWPC site.
4. Show "wage order updates" as a recurring admin task, since boards issue orders through the year.

## High

### H1. Maternity and paternity leave variants are refused

**Status: fixed** (migration 0028). The case, days given to the father or caregiver, allocated maternity leave and the unpaid extension are built. See [leave rules](leave-rules.md#maternity-cases).

**What the law says.** RA 11210 and its IRR: 105 days with full pay for live birth regardless of delivery type; **an extra 15 days (120 in all) for a solo parent** under RA 8972 as amended by RA 11861; 60 days for miscarriage or emergency termination; an optional **30-day unpaid extension**; and up to **7 days can be allocated to the child's father, or an alternate caregiver**, on top of his own paternity leave (RA 8187, 7 days; still 7 in 2026, bills to extend it were filed in June 2026 but haven't passed).

**What the app does.** `lt-maternity` is a single per-event type of 105 days and `validateLeave` refuses anything longer ("Maternity leave is up to 105 days each time"). The description mentions 120 days and the allocation, but a solo parent can't file 120 days, the extension can't be filed, and a father can't file paternity leave plus allocated days because paternity is capped at 7.

**Fix.** Give maternity leave a case on the request (live birth, live birth as a solo parent, miscarriage or emergency termination) that sets the limit (105, 120, 60), an optional unpaid extension of up to 30 days, and a field for days allocated to the father or caregiver. Let the receiving employee file an "allocated maternity leave" of up to the days allocated, paid by the company and linked to the mother's case. Keep the SSS reimbursement notes.

### H2. Night shifts that run into a rest day

**Status: fixed.** Every part of a shift after midnight takes the type of its own date, including the person's own rest days. Tests in `tests/rest-day-midnight.test.ts`.

**What the law says.** Work on a rest day is paid at least 130% (Art. 93), and hours are classified by the calendar date they fall on, the same rule the app already applies to holidays.

**What the app does.** Shifts are split at midnight only for holidays. A Friday 10 PM to 7 AM shift where Saturday is the rest day pays the hours after midnight as ordinary time plus night differential, not at the rest day rate. This is listed as a known gap in the payroll audit; for a BPO with night shifts and rotating rest days it affects most agents every week, so it belongs before go-live.

**Fix.** Split every shift at midnight and classify each part by its own date (rest day, special day, regular holiday, or combinations). Add tests for Friday night into a Saturday rest day, a rest day night into a workday, and a rest day night into a holiday. Confirm with the payroll accountant whether the company uses the "shift start date" convention instead, which some DOLE opinions allow when written in a policy or CBA.

### H3. No privacy notice where personal data is collected

**Status: fixed** (migration 0029), except "download my data", which is still open. The record-time dialog says what is captured and for how long, and links to the company's privacy notice; everyone is asked to read and acknowledge it; time photos are deleted after a period the company sets (180 days by default). See [privacy](privacy.md).

**What the law says.** The Data Privacy Act (RA 10173) Sec. 16 and its IRR give every data subject the right to be informed of the purpose, scope, retention and recipients **before or at the time** their data is collected. Photos and location are personal information; government ids, health and discipline records are sensitive personal information (Sec. 3(l)), which needs a lawful basis under Sec. 13.

**What the app does.** Time in and time out captures a live photo and GPS position (`features/time/RecordTimeDialog.tsx`) without telling the person why, who sees it or how long it's kept. There is no privacy notice page in the app. The security checkpoint already lists the duties, but they aren't built.

**Fix.**

1. Add a short notice in the record-time dialog: what is captured, why (proof of attendance), who can see it, and how long it's kept. Link to the full notice.
2. Add a company privacy notice page each company can edit, shown at first sign-in and from the profile menu, with an acknowledgement record.
3. Set and enforce a retention period for time photos and GPS, much shorter than payroll records (payroll records are kept at least 3 years, IRR Book III Rule X).
4. Add "download my data" to the profile for the right to access and portability.

## Medium

### M1. Unapproved time outside the schedule is never paid

**Status: fixed** (migration 0030). Each day is decided by the approver before payroll can be finalized, and the overtime policy is shown when filing overtime. See [time outside the schedule](extra-time.md).

**What the law says.** Overtime needs the employer's authorization to be claimed, and a written policy requiring prior approval is valid. But hours the employee is "suffered or permitted" to work are hours worked (Art. 84; IRR Book III Rule I Sec. 4), so time the company knowingly allowed can still be claimed, and NLRC money claims commonly rely on time records.

**What the app does.** Mark's principle: pay follows the shift code, and time outside it is paid only with an approved overtime request. The app records the extra minutes (`unapprovedExtraMin`) and shows a flag, but nobody has to act on them.

**Fix.** Keep the principle, and make it defensible. Before a period is finalized, list each person's unapproved extra time to their approver, who either approves it as overtime or records why it wasn't work (stayed for personal reasons, forgot to time out). Keep that decision on the record. Show the written overtime policy to employees in the app.

### M2. DOLE 13th month compliance report

**Status: fixed** (migration 0031). Government filings has the report for each year, due January 15, with a CSV of the figures. See [filings](filings.md#dole-13th-month-pay-compliance-report).

**What the law says.** PD 851; DOLE Labor Advisory No. 21, s. 2026 (signed November 6, 2026) restates that 13th month pay is due by **December 24, 2026** with no deferments, for every rank-and-file employee who worked at least a month, including those who resigned or were terminated. DOLE asks employers to submit a **13th month pay compliance report by January 15** through its online Establishment Report System.

**What the app does.** Computes and pays the 13th month correctly (December 1 to 15 payroll, paid December 20) and pro-rates it in final pay. It doesn't produce the report.

**Fix.** Add a "13th month report" under Payroll, Filings: establishment details, number of employees covered, total amount paid, with a CSV export in the layout the DOLE system asks for. Add the January 15 deadline to the filings calendar.

### M3. SSS R-3 layout and the MPF portion

**Status: split built; layout still to confirm.** Regular SS and MPF are now computed apart for every member, shown on the payslip, and downloadable as an SS and MPF breakdown next to the R-3. No official SSS source showing a separate MPF column in the R-3 could be found, so the R-3 keeps the combined amount the PRN bills. Run one R-3 through SSS's validator before the first real filing. See [filings](filings.md#sss-r-3).

**What the law says.** Under RA 11199, 2026 contributions are 15% of the monthly salary credit (₱5,000 to ₱35,000), 5% employee and 10% employer, plus EC of ₱10 (MSC below ₱15,000) or ₱30. Contributions on the part of the MSC above ₱20,000 go to the Mandatory Provident Fund (MPF), which SSS accounts for separately.

**What the app does.** Rates and EC are correct. The R-3 file puts regular SS and MPF together in the SS column ([filings.md](filings.md#sss-r-3)).

**Fix.** Confirm the current SSS contribution collection list layout with SSS before the first real filing. If MPF is a separate column, split it: regular SS on the first ₱20,000 of MSC, MPF on the rest, for both shares.

### M4. Data privacy duties still open

**Status: documented** in [data privacy program](privacy-program.md): the breach runbook with the 24-hour, 72-hour and 5-day clocks, who registers with the NPC, the Circular 2023-06 measures with what's built and what's left, and the processing agreement outline. Still for people to do: appoint the DPO, register, and have a lawyer review the agreement.

- **Breach notification.** NPC Circular 16-03: notify the NPC and affected people within 72 hours of knowing about a breach involving sensitive personal information, with the full report within 5 days. NPC Advisory No. 2026-02 (May 2026) makes the 5-day full report unconditional: a pending request to the NPC doesn't stop the clock, and silence from the NPC isn't approval. Update [security-audit.md](security-audit.md#data-privacy-act-ra-10173) and write the incident runbook with these clocks.
- **Registration and DPO.** NPC Circular 2022-04: register with the NPC and name a DPO. As a processor of sensitive personal information for many employers, PinoyHRIS should register, and so should each customer that meets the thresholds.
- **Security measures.** NPC Circular 2023-06 sets minimum organizational, physical and technical measures. Map the security checkpoint items against it.
- **Processing agreements** with every customer, listing Supabase and Vercel as subprocessors and Singapore as the data location.

## Low

### L1. Double regular holidays

Two regular holidays on one date pay 200% unworked (if eligible) and 300% worked (390% on a rest day). No double holiday falls in 2027 under Proclamation No. 1427, but the Eid holidays move every year. When C1 is built, let two holidays share a date and apply the double rates.

### L2. Paying unworked special days by default

The setting "pay unworked special days" is on by default. The law says no work, no pay on special days. A benefit given regularly and deliberately can't later be withdrawn (Art. 100, non-diminution of benefits). Ask each company to choose this explicitly at setup, with a note that turning it off later may not be allowed.

### L3. Authorized-cause termination report to DOLE

Art. 298 needs written notice to the employee and to DOLE at least 30 days before the separation. The app checks the date ([final pay](final-pay.md#notice-checks-shown-on-the-statement)). Add the DOLE report (Establishment Termination Report) as a generated document, with the filing date recorded.

### L4. SIL exemptions

Art. 95 exempts establishments regularly employing fewer than 10 workers, and field personnel. The app gives SIL to everyone after a year unless replaced by 5 or more paid vacation days. That's more generous than the law, so it's not a violation. Add the exemption as a company setting only if customers ask.

### L5. Carried-over "verify" items

Still open from the [payroll compliance audit](payroll-compliance-audit.md#verify-with-a-payroll-accountant):

- tax treatment of employee shares the company pays;
- the SSS basis for partly liquidated allowances;
- the PhilHealth basis for hourly staff;
- unworked regular holidays that fall on a rest day for daily-paid staff;
- whether leave cash conversion counts as SSS compensation.

## Checked and correct

| Area | Rule today | App | Source |
| --- | --- | --- | --- |
| Hours of work | 8 hours; meal break of at least 60 minutes unpaid; managerial staff exempt | Matches | Labor Code Arts. 82, 83, 85 |
| Overtime and premiums | OT 125%; rest day and special day 130%; special on rest day 150%; regular holiday 200%; on rest day 260%; OT on those +30% | Matches | Arts. 87, 93, 94; DOLE holiday pay advisories |
| Night differential | +10% of the applicable rate, 10 PM to 6 AM | Matches | Art. 86 |
| Weekly rest day | 24 hours after 6 consecutive workdays | Scheduling warns | Art. 91 |
| Undertime offset | Not allowed | Kept separate | Art. 88 |
| Wage deductions | Only as allowed; written authorization; loss and damage with due process, capped at 20% | Matches | Arts. 113 to 116; DO 195-18 |
| Pay frequency | At least twice a month, at most 16 days apart | Semi-monthly | Art. 103 |
| NCR minimum wage | ₱755 from September 26, 2026 | Matches | Wage Order No. NCR-28 |
| SSS | 15% of MSC, 5% EE and 10% ER, MSC ₱5,000 to ₱35,000, EC ₱10 or ₱30 | Matches | RA 11199; SSS 2025 schedule, unchanged for 2026 |
| PhilHealth | 5% of basic, floor ₱10,000, ceiling ₱100,000, shared equally | Matches. PhilHealth kept the rate for 2026; Circular 2026-0001 only waives interest on old employer arrears | RA 11223 |
| Pag-IBIG | 2% each on up to ₱10,000 (1% EE at ₱1,500 and below) | Matches | HDMF Circular 460 |
| Withholding tax | TRAIN 2023 onward tables; annualization in December | Matches | RA 10963; RR 11-2018 |
| De minimis | RR 29-2025 ceilings, including 12 days of monetized vacation leave | Matches | RR 29-2025 |
| 13th month and ₱90,000 | Due by December 24; 1/12 of basic; tax-free with other benefits up to ₱90,000 | Matches | PD 851; LA 21-2026; RA 10963 |
| Statutory leave | SIL 5 days, paternity 7 (unchanged in 2026), solo parent 7, VAWC 10, special leave for women 2 months | Matches, except H1 | Arts. 95; RA 8187; RA 11861; RA 9262; RA 9710 |
| Probation | At most 6 months; standards in writing at hiring | Matches | Art. 296 |
| Due process | Notice to explain with at least 5 calendar days; hearing when asked; written decision; preventive suspension up to 30 days | Matches | Art. 292(b); *King of Kings v. Mamac*; *Perez v. PT&T*; Omnibus Rules Book V Rule XIV |
| Separation and retirement pay | Art. 298 and 299 rates; a fraction of 6 months is a year; RA 7641 22.5 days per year | Matches | Arts. 298, 299; RA 7641 |
| Final pay and COE | Final pay within 30 days; COE within 3 days | Matches | Labor Advisory 06-20 |
| Records | Payroll records kept at least 3 years | Never blocked, even for unpaid accounts | IRR Book III Rule X |

## Order of work

1. C1 holidays screen and 2027 list, before the first January 2027 cutoff.
2. C2 effective-dated minimum wages, with the December 2026 and January 2027 tranches.
3. H2 midnight split for rest days, and H1 maternity variants.
4. H3 privacy notices and time photo retention.
5. M2 13th month report, in time for January 15, 2027.
6. M1, M3, M4, then the Low items.

## Couldn't verify

- A Manila Times report from December 3, 2026 that DOLE told employers to report minimum wage compliance. The page couldn't be loaded. Check DOLE's announcements for the form and deadline.
- Each regional wage figure other than NCR. They come from a secondary summary; check each against its wage order.
- The current SSS R-3 or contribution collection list column layout (M3).

## Sources

- [Labor Code of the Philippines (PD 442)](https://lawphil.net/statutes/presdecs/pd1974/pd_442_1974.html)
- [Proclamation No. 1006, s. 2025: 2026 holidays](https://lawphil.net/executive/proc/proc2025/proc_1006_2025.html)
- [Proclamation No. 1189, s. 2026: Eid'l Fitr, March 20, 2026](https://lawphil.net/executive/proc/proc2026/proc_1189_2026.html)
- [Proclamation No. 1264, s. 2026: Eid'l Adha, May 27, 2026](https://lawphil.net/executive/proc/proc2026/proc_1264_2026.html)
- [Proclamation No. 1427: 2027 holidays (NDV Law summary)](https://ndvlaw.com/philippine-holidays-2027-regular-holidays-special-non-working-days-and-special-working-days/)
- [2027 holidays (Inquirer)](https://newsinfo.inquirer.net/2303491/list-holidays-special-non-working-days-for-2027)
- [Wage Order No. NCR-28: ₱755](https://laborcode.ph/755-minimum-wage-ncr-27/)
- [NCR minimum wage 2026 (Sprout)](https://sprout.ph/articles/how-much-is-the-minimum-wage-in-manila/)
- [SSS contribution table 2026 (SweldoPH, updated November 2026)](https://sweldoph.com/guides/sss-contribution)
- [PhilHealth Circular 2026-0001](https://www.philhealth.gov.ph/circulars/2026/PC2026-0001.pdf)
- [Pag-IBIG Circular 460 (Forvis Mazars)](https://www.forvismazars.com/ph/en/insights/hr-payroll-alerts/pag-ibig-circular-460)
- [RR 29-2025 de minimis ceilings (PwC)](https://www.pwc.com/ph/en/tax/tax-publications/tax-alerts/2026/tax-alert-02.html)
- [DOLE Labor Advisory No. 21, s. 2026: 13th month pay (Daily Tribune)](https://tribune.net.ph/2026/11/10/dole-issues-13th-month-pay-rules)
- [13th month compliance report due January 15 (GMA)](https://www.gmanetwork.com/news/money/companies/971215/deadline-for-13th-month-pay-report-set-on-january-15-2026/story)
- [Paternity leave bill filed June 2026 (Daily Tribune)](https://tribune.net.ph/2026/06/19/bill-to-expand-paternity-leave-benefits-filed-at-house)
- [RA 11210, Expanded Maternity Leave Law](https://www.officialgazette.gov.ph/2019/02/20/republic-act-no-11210/)
- [NPC Advisory 2026-02 on breach notification (Baker McKenzie)](https://www.bakermckenzie.com/en/insight/publications/2026/06/philippines-data-breach-notification-procedure-further-clarified)
- [NPC Circular 16-03, personal data breach management](https://privacy.gov.ph/?p=553)
- [NPC Circular 2022-04, registration](https://privacy.gov.ph/wp-content/uploads/2023/05/Circular-2022-04.pdf)
- [NPC Circular 2023-06 FAQ, security of personal data](https://privacy.gov.ph/wp-content/uploads/2024/12/v12-19-2024_FAQ-NPC-Circular-2023-06_NNJ_JDN.pdf)

Several sources are secondary summaries. Confirm against the official DOLE, NWPC, BIR, SSS, PhilHealth, Pag-IBIG and NPC issuances before go-live.
