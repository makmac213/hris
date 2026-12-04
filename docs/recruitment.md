# Recruitment

From an approved opening to a signed offer and a new employee with an onboarding checklist. Built for a company that hires agents in batches for client accounts as well as one-off roles.

## Openings

An opening is a role the company is hiring for: title, department, branch, client account (for agent roles), hiring manager, headcount, employment type, monthly salary range, target start date and a description.

| State | Meaning |
| --- | --- |
| Requested | A manager asked for it; admin or HR approves it |
| Open | Taking applicants |
| On hold | Paused; applicants stay where they are |
| Filled | As many hires as the headcount |
| Closed | Stopped without filling it |

Admin and HR create openings that start open. A manager can request one for their own team; it opens when admin or HR approves it. Admin and HR put an opening on hold, reopen it or close it (`PATCH /openings/{id}` with `status`). Employees see open roles without the salary range.

PinoyHRIS checks the description and title against the Anti-Age Discrimination in Employment Act (RA 10911): a posting can't state an age range or an age limit ("18 to 35 years old", "not over 30"). It refuses to save one that does.

## Candidates and applications

A candidate is a person, with their name, email, phone, where they came from (career site, job board, referral, walk-in, agency) and their resume. An application is that person applying for one opening. The same person can apply for several openings; PinoyHRIS matches them by email.

| Stage | Meaning |
| --- | --- |
| Applied | New |
| Screening | HR is checking the resume or calling them |
| Interview | One or more interviews scheduled or done |
| Offer | An offer was made |
| Hired | They accepted and are now an employee |
| Rejected | Not moving forward, with a reason |
| Withdrawn | They pulled out |

Admin, HR and the opening's hiring manager move applications between Applied, Screening and Interview, and reject them. Only admin and HR make offers and hire.

## Interviews

Each interview has a kind (phone screen, skills test, panel, final), a time, a place or link, and one interviewer. After it, the interviewer gives a rating from 1 to 5, a recommendation (strong yes, yes, no, strong no) and notes. Interviewers see the candidate's details and their own interviews, nothing else.

## Offers

Admin or HR makes an offer: monthly salary, start date and the date the offer expires. An offer can't be made until at least one interview has feedback. PinoyHRIS refuses a salary:

- below the regional minimum wage for the opening's branch (daily rate × 261 ÷ 12), or
- outside the opening's approved range. Change the opening first if the range has to move.

The offer is then marked sent, and later accepted or declined. An offer past its expiry date without an answer shows as expired.

## Hiring

When an offer is accepted, admin or HR clicks Hire. PinoyHRIS creates the employee from the opening (title, department, branch, client, manager, employment type) and the offer (start date, and their monthly pay from the offered salary), starts their onboarding checklist, and links the application to the new profile. In a Philippine branch they start on probation, and their 201 file asks for the usual documents. When hires reach the headcount, the opening is filled.

## Referrals and the job board

Every employee sees the open roles under **Jobs** and can refer someone: name, email, phone and a note. The candidate starts at Applied with the source "Referral" and the referrer's name. The referrer sees the stage of the people they referred, and nothing else about them.

## Applicant data (Data Privacy Act)

Applicant data is personal information under RA 10173, kept only as long as needed. A candidate who wasn't hired and didn't agree to be considered for future openings is anonymized 12 months after their last application closed: name, email, phone, resume and interview notes are removed, and the counts stay for reporting. Admin and HR can run it any time; the daily job does it too.

## Who sees what

| | Employee | Referrer | Interviewer | Hiring manager | Admin, HR |
| --- | --- | --- | --- | --- | --- |
| Open roles | Yes | Yes | Yes | Yes | Yes |
| An application | | The stage only | Details and their own interviews | Everything except salary in offers they didn't make | Everything |
| Move stages, reject | | | | Their openings, up to Interview | Yes |
| Offers and hiring | | | | | Yes |

## Screens

- **Recruitment** (admin, HR, hiring managers): Openings with counts by stage; each opening as a board of its applications by stage; Interviews (upcoming and waiting for feedback).
- **An application**: the candidate, the stage history, interviews and feedback, the offer, and the next action.
- **Jobs** (everyone): open roles, refer someone, and my referrals.

## API

| Method and path | What | Who |
| --- | --- | --- |
| `GET`, `POST /openings`, `PATCH /openings/{id}`, `POST /openings/{id}/approve` | Openings | Read: anyone sees open ones; HR and hiring managers see theirs. Write: admin, HR; managers request |
| `GET /applications`, `POST /applications`, `GET /applications/{id}` | Applications; adding a candidate to an opening | Admin, HR, the hiring manager; interviewers read theirs |
| `POST /applications/{id}/stage` | Move or reject | Admin, HR, the hiring manager |
| `POST /applications/{id}/interviews`, `POST /interviews/{id}/feedback` | Schedule an interview; the interviewer's feedback | Admin, HR, the hiring manager; the interviewer |
| `POST /applications/{id}/offer`, `POST /applications/{id}/offer-response`, `POST /applications/{id}/hire` | Offer, answer, hire | Admin, HR |
| `POST /referrals`, `GET /referrals` | Refer someone; my referrals. A referral always answers "Thanks for the referral. HR will follow up.", so it never shows whether someone already applied, and it never changes an existing candidate's details | Anyone |
| `POST /candidates/anonymize` | Anonymize applicant data past retention (daily job) | Admin, HR |

## Data

Migration `0015_recruitment.sql`: `job_openings`, `candidates`, `applications` (with the offer columns and the stage history as JSON) and `interviews`. All audited.

## Not yet

- Publishing openings to job boards and a public careers page.
- Candidate self-service: applying online, uploading documents, signing the offer.
- Assessments and scheduling links.
