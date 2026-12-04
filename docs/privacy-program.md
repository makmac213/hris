# Data privacy program

Fixes finding M4 of the [Philippine labor compliance review](ph-labor-compliance-review.md#m4-data-privacy-duties-still-open). It's the plan for PinoyHRIS's own duties under the Data Privacy Act (RA 10173) and the National Privacy Commission (NPC) rules, and what to tell each customer about theirs. The in-app privacy notice, acknowledgement and photo retention are in [privacy.md](privacy.md). The technical controls are in the [security checkpoint](security-audit.md).

This is a working plan, not legal advice. Have a Philippine privacy lawyer review it, and the processing agreement in particular, before the first paying customer.

## Who is who

| Party | Role under the Act | What it means |
| --- | --- | --- |
| Each customer company | Personal information controller (PIC) | Decides why and how its people's data is processed. Answers to its employees and to the NPC, gives the privacy notice, and notifies breaches. |
| PinoyHRIS | Personal information processor (PIP) | Processes only on the customer's instructions, under a written agreement. Has to keep the data secure and tell the customer about a breach fast enough for the customer to meet its own deadlines. |
| Supabase, Vercel, AWS (face matching, when on) | Subprocessors | Listed in every processing agreement, with where the data is (Singapore). |

The app holds **sensitive personal information** as the Act defines it (Sec. 3(l)): government ids (TIN, SSS, PhilHealth, Pag-IBIG), health (medical certificates, maternity), and discipline records. It also holds time photos, GPS and, when turned on, face comparisons. That puts most breach scenarios inside the notification rules.

## Registration and the Data Protection Officer

NPC Circular 2022-04 requires a PIC or PIP to **register its DPO and its data processing systems** with the NPC if it meets any one of these:

- 250 or more employees,
- processes sensitive personal information of 1,000 or more people, or
- is in a sector the NPC lists, which includes business process outsourcing, financial, medical and educational institutions, and government.

| Who | Registers? | To do |
| --- | --- | --- |
| PinoyHRIS | **Yes**, once its customers' employees with government ids pass 1,000 people, which a handful of mid-size customers will reach | Appoint a DPO (a named person, with a dpo@ mailbox), register through the NPC's online registration system, and renew each year. Do it before the first paying customer, since the threshold counts people, not customers. |
| Each customer | If it meets a threshold. Every BPO customer does, whatever its size | The app's privacy notice already names the customer's DPO ([privacy.md](privacy.md)). Onboarding should ask for the DPO and remind BPO customers, and customers with 250 or more people, to register. |

Every PIC needs a DPO whether or not it registers. The Act requires one.

## Breach response runbook

The clocks run from **discovery**, meaning the moment someone at PinoyHRIS knows, or reasonably believes, that personal data was exposed. They don't run from the moment the investigation finishes.

| When | Who | What |
| --- | --- | --- |
| Hour 0 | Whoever notices | Tell the incident lead and the DPO at once, on the incident channel. Write down the time. |
| Hours 0 to 4 | Incident lead, engineering | Contain it: revoke keys or sessions, block the path, take the affected service offline if needed. Keep the evidence, including logs, the audit log and storage access logs. |
| Within 24 hours | DPO | **Tell each affected customer** in writing what happened, which of their people and which data, what's been done, and who to call. PinoyHRIS is the processor, so this is what lets each customer meet its 72-hour deadline. The processing agreement commits to it. |
| Within 72 hours | Each customer (PinoyHRIS drafts for them) | **Notify the NPC** and **the affected people** when all three apply: sensitive personal information, or information that could enable identity fraud, is involved; there's reason to believe an unauthorized person got it; and it's likely to cause real risk of serious harm. Name a contact person. Notify both the child and a parent or guardian when the person is a minor. |
| Within 5 days of discovery | Each customer | **The full breach report to the NPC.** Under NPC Advisory No. 2026-02 this deadline doesn't move. A pending request for an extension, a postponement of notifying people, an exemption, or an alternative way to notify doesn't pause it. Silence from the NPC isn't approval, because only written approval counts. Don't ask for an exemption together with a postponement, since they contradict each other and risk both being denied. |
| After | Incident lead, DPO | Fix the cause, update the [security checkpoint](security-audit.md), and record the incident in the yearly incident summary the NPC asks for under Circular 16-03, even if it didn't need notification. |

What a notification says: what happened and when, the data and the people involved, the likely consequences, what was done to contain it and to help the people affected, what they can do to protect themselves, and who to contact.

Keep this short list ready before launch: the incident lead and a backup, the DPO, each customer's DPO and admin contacts (Company settings), and the NPC's breach reporting channel.

## Security measures (NPC Circular 2023-06)

Circular 2023-06 sets minimum organizational, physical and technical measures for anyone processing personal data. It took effect March 30, 2024. Here is how PinoyHRIS stands against it.

| Area | Where it stands |
| --- | --- |
| Privacy management program, DPO, policies | DPO and registration still to do (above). This page and the security checkpoint are the start of the written program. |
| Privacy by design and by default | Built: the privacy notice and acknowledgement, consent for face matching, managers never see pay, sensitive records behind their own API scopes, and the audit log recording that private text changed without keeping its values. |
| Access control | Built: sign-in on every page, single sign-on per company, roles, row-level security and a company guard on every table, and no self-approval or self-edits for admin and HR. Still to do: multi-factor authentication for admin and HR when they don't sign in with single sign-on. |
| Encryption | In transit: HTTPS everywhere, with HSTS. At rest: Supabase encrypts disks. Still to do: column encryption for government id numbers and bank accounts (Supabase Vault), as the security checkpoint plans. |
| Logs and monitoring | Built: the audit log, append only and kept 5 years. Still to do: alerts on unusual exports and failed sign-ins. |
| Retention and disposal | Built: time photos are deleted after the company's period, recruitment data per its setting, and `purge_expired()` runs nightly. Still to do: a retention schedule for every record type, and deletion at the end of a customer's contract. |
| Backups and business continuity | Supabase daily backups. Still to do: point-in-time recovery on the production project, a restore test, and a written continuity plan. |
| Third parties | Supabase, Vercel and AWS listed in the notice and the processing agreement. Still to do: keep their security reports on file. |
| Training | Still to do: yearly privacy and security training for everyone at PinoyHRIS with access to production. |
| Physical | No PinoyHRIS premises hold data, because it's all in the cloud providers' data centers. Laptops with production access need disk encryption and a screen lock. |
| Transfer | Files leave only as downloads by authorized people, through 60-second links. No fax, and no physical media. |

## Processing agreement with each customer

Every customer signs one before real data goes in. It covers:

1. The subject, duration, purpose and kinds of data (the rows of the privacy notice) and of people (employees, applicants, dependents).
2. PinoyHRIS processes only on the customer's documented instructions, which means the app's settings and support requests.
3. Confidentiality of everyone at PinoyHRIS with access.
4. The security measures above.
5. Subprocessors: Supabase (database and storage, Singapore), Vercel (hosting), and AWS (face comparison, Singapore, only when face matching is on). The customer is told before a new one is added and may object.
6. Help with people's requests (access, correction, objection, deletion) and with the customer's own compliance.
7. **Breach notice to the customer within 24 hours of discovery**, with what's known then and updates after.
8. At the end of the contract, return of the data as an export, then deletion within 30 days, except what the law requires to be kept.
9. Audits: PinoyHRIS answers reasonable questions and provides its security documentation.

## Order of work

1. Appoint the DPO and register PinoyHRIS with the NPC.
2. Name the incident lead, set up the incident channel and the dpo@ mailbox, and run a tabletop exercise of the runbook once.
3. Have the processing agreement reviewed and make it part of sign-up.
4. Multi-factor authentication for admin and HR, column encryption for ids and bank accounts, and point-in-time recovery.
5. The retention schedule and end-of-contract deletion.
6. Ask for each customer's DPO at onboarding, with the registration reminder.
