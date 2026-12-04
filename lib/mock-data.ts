import type {
  EmployeeStatutory, EmployerRegistration, MaternityClaim,
  Announcement,
  Asset,
  Loan,
  LoanPayment,
  Database,
  Department,
  Employee,
  EmploymentStatus,
  EmploymentType,
  EmploymentEvent,
  EmployeeDocument,
  Location,
  OnboardingCase,
  OnboardingTask,
  OnboardingTemplateTask,
  AppRole,
  ShiftCode,
  SeparationReason,
  TimeRecord,
  Compensation,
  CorrectionRequest,
  Holiday,
  HolidayKind,
  OvertimeRequest,
  PayrollPeriod,
  EmployeePayrollSettings,
  PayItem,
  PayItemType,
  LeaveType,
  LeaveRequest,
  LeaveAdjustment,
  PayrollOpening,
  Client,
  ShiftAssignment,
  ShiftPattern,
  AppNotification,
  DisciplinaryCase,
  Application,
  Candidate,
  Interview,
  JobOpening,
  Goal,
  PerformanceReview,
  ReviewCycle,
  ClaimType,
  Dependent,
  HmoPlan,
} from "./types";
import { DEFAULT_SETTINGS, monthlyContributions, periodFor, withholdingSemiMonthly } from "./payroll";
import { addDays } from "./format";
import { probationEndFor } from "./employment";
import { STATUTORY_LEAVES } from "./leave";
import { isWeekend, localToIso, phDefaultCodes, spanMinutes, zoned } from "./time";
import { DEFAULT_APPROVAL_SETTINGS } from "./approvals";
import { DEFAULT_LOAN_SETTINGS } from "./loans";
import { DEFAULT_TIMEKEEPING, checkLocation } from "./geofence";
import { DEFAULT_DOCUMENT_TYPES, documentNotifications } from "./documents";
import { DEFAULT_COMPETENCIES, blankReview, launchReviews, managerReviewed, selfReviewed, probationReview } from "./performance";
import { buildApplication, buildInterview, buildOpening, hiredApplication, movedApplication, offeredApplication, respondedApplication } from "./recruitment";
import { buildCase, decidedCase, DEFAULT_OFFENSE_TYPES, explainedCase, explainedNotice, decisionNotice, hearingNotice, heardCase, issuedNte, nteNotice, preventiveCase, droppedCase } from "./discipline";
import { issuePayslips } from "./payslips";
import { buildCase as buildOffboardingCase, clearanceFor, coeText } from "./offboarding";
import { buildInvoice } from "./saas";
import { seedAuditLog } from "./audit";
import { assignmentId, DEFAULT_SCHEDULE_SETTINGS, leaveNotifications, normalizeRestDays, restDaysOf } from "./schedule";

// Sample company for the prototype. All people are fictional.
export const ORG_ID = "org-halden";
export const TODAY = "2026-11-27";
export const TEMPLATE_ID = "tpl-standard";

const departments: Department[] = [
  ["dep-exec", "Executive", "e01"],
  ["dep-eng", "Engineering", "e02"],
  ["dep-product", "Product", "e03"],
  ["dep-design", "Design", "e09"],
  ["dep-people", "People", "e04"],
  ["dep-finance", "Finance", "e05"],
  ["dep-sales", "Sales", "e11"],
  ["dep-cs", "Customer Success", "e28"],
  ["dep-marketing", "Marketing", "e31"],
  ["dep-ops", "Client Operations", "e39"],
].map(([id, name, head]) => ({ id, organization_id: ORG_ID, name, head_id: head }));

// Branches. Client Operations runs from Manila and Cebu.
const locations: Location[] = [
  { id: "loc-mnl", organization_id: ORG_ID, name: "Manila", city: "Makati", country_code: "PH", timezone: "Asia/Manila", is_remote: false, ph_region: "NCR", latitude: 14.5547, longitude: 121.0244, geofence_radius_m: 150 },
  { id: "loc-ceb", organization_id: ORG_ID, name: "Cebu", city: "Cebu City", country_code: "PH", timezone: "Asia/Manila", is_remote: false, ph_region: "VII", latitude: 10.3181, longitude: 123.905, geofence_radius_m: 200 },
  { id: "loc-sin", organization_id: ORG_ID, name: "Singapore", city: "Singapore", country_code: "SG", timezone: "Asia/Singapore", is_remote: false, ph_region: null, latitude: 1.283, longitude: 103.851, geofence_radius_m: null },
  { id: "loc-syd", organization_id: ORG_ID, name: "Sydney", city: "Sydney", country_code: "AU", timezone: "Australia/Sydney", is_remote: false, ph_region: null, latitude: -33.8688, longitude: 151.2093, geofence_radius_m: null },
  { id: "loc-sfo", organization_id: ORG_ID, name: "San Francisco", city: "San Francisco", country_code: "US", timezone: "America/Los_Angeles", is_remote: false, ph_region: null },
  { id: "loc-remote", organization_id: ORG_ID, name: "Remote", city: null, country_code: null, timezone: "UTC", is_remote: true, ph_region: null },
];

type Row = [
  id: string, first: string, last: string, title: string, dep: string, loc: string,
  manager: string | null, start: string, status?: EmploymentStatus, type?: EmploymentType, pronouns?: string,
];

const rows: Row[] = [
  ["e01", "Amara", "Okafor", "Chief Executive Officer", "dep-exec", "loc-sfo", null, "2019-03-04", "active", "full_time", "she/her"],
  ["e02", "Daniel", "Reyes", "Chief Technology Officer", "dep-eng", "loc-mnl", "e01", "2019-05-13", "active", "full_time", "he/him"],
  ["e03", "Hannah", "Cho", "VP of Product", "dep-product", "loc-sin", "e01", "2020-01-20"],
  ["e04", "Marisol", "Dela Cruz", "VP of People", "dep-people", "loc-mnl", "e01", "2020-06-01", "active", "full_time", "she/her"],
  ["e05", "Robert", "Adeyemi", "Chief Financial Officer", "dep-finance", "loc-sfo", "e01", "2021-02-15"],
  ["e06", "Priya", "Raman", "Engineering Manager, Platform", "dep-eng", "loc-sin", "e02", "2020-09-07"],
  ["e07", "Tomás", "Lindqvist", "Engineering Manager, Product", "dep-eng", "loc-remote", "e02", "2021-04-12"],
  ["e08", "Jasmine", "Villanueva", "Senior Product Manager", "dep-product", "loc-mnl", "e03", "2021-08-02"],
  ["e09", "Kenji", "Watanabe", "Head of Design", "dep-design", "loc-syd", "e03", "2021-01-11"],
  ["e10", "Leah", "Santos", "People Operations Manager", "dep-people", "loc-mnl", "e04", "2021-10-18"],
  ["e11", "Siobhan", "Murphy", "VP of Sales", "dep-sales", "loc-sfo", "e01", "2022-03-07"],
  ["e12", "Arjun", "Mehta", "Senior Software Engineer", "dep-eng", "loc-sin", "e06", "2021-06-14"],
  ["e13", "Carlo", "Bautista", "Software Engineer", "dep-eng", "loc-mnl", "e06", "2023-02-06"],
  ["e14", "Maximilian Alexander", "von Hohenberg-Castellanos", "Site Reliability Engineer", "dep-eng", "loc-remote", "e06", "2022-11-21"],
  ["e15", "Nadia", "Haddad", "Staff Software Engineer", "dep-eng", "loc-remote", "e07", "2021-05-03"],
  ["e16", "Miguel", "Ramos", "Software Engineer", "dep-eng", "loc-mnl", "e07", "2023-07-17"],
  ["e17", "Grace", "Liu", "Software Engineer", "dep-eng", "loc-syd", "e07", "2024-01-08", "on_leave"],
  ["e18", "Owen", "Fitzgerald", "QA Engineer", "dep-eng", "loc-sfo", "e07", "2022-08-29", "active", "contractor"],
  ["e19", "Isabel", "Navarro", "Product Manager", "dep-product", "loc-mnl", "e08", "2023-03-13"],
  ["e20", "Theo", "Bergström", "Senior Product Designer", "dep-design", "loc-remote", "e09", "2022-02-14"],
  ["e21", "Ana", "Castillo", "Product Designer", "dep-design", "loc-mnl", "e09", "2024-04-01"],
  ["e22", "Rafael", "Aquino", "People Partner", "dep-people", "loc-mnl", "e10", "2022-05-23"],
  ["e23", "Mei", "Tan", "Talent Acquisition Lead", "dep-people", "loc-sin", "e10", "2022-09-12"],
  ["e24", "Julia", "Novak", "Financial Controller", "dep-finance", "loc-sfo", "e05", "2021-11-01"],
  ["e25", "Paolo", "Mendoza", "Payroll Specialist", "dep-finance", "loc-mnl", "e24", "2023-01-16", "active", "part_time"],
  ["e26", "Ethan", "Brooks", "Account Executive", "dep-sales", "loc-sfo", "e11", "2022-10-03"],
  ["e27", "Zara", "Ahmed", "Account Executive", "dep-sales", "loc-sin", "e11", "2023-05-08"],
  ["e28", "Lucía", "Fernández", "Head of Customer Success", "dep-cs", "loc-syd", "e11", "2022-01-24"],
  ["e29", "Nathan", "Cruz", "Customer Success Manager", "dep-cs", "loc-ceb", "e28", "2023-09-04"],
  ["e30", "Chloe", "Martin", "Support Specialist", "dep-cs", "loc-syd", "e28", "2024-06-17"],
  ["e31", "Samuel", "Osei", "Head of Marketing", "dep-marketing", "loc-remote", "e01", "2022-07-11"],
  ["e32", "Bea", "Lim", "Content Lead", "dep-marketing", "loc-mnl", "e31", "2023-04-24"],
  ["e33", "Ivan", "Petrov", "Growth Marketer", "dep-marketing", "loc-remote", "e31", "2024-02-19"],
  // New hires in onboarding
  ["e34", "Diego", "Salazar", "Software Engineer", "dep-eng", "loc-mnl", "e06", "2026-12-01", "onboarding"],
  ["e35", "Rina", "Kobayashi", "Product Designer", "dep-design", "loc-syd", "e09", "2026-11-17", "onboarding"],
  ["e36", "Marcus", "Webb", "Account Executive", "dep-sales", "loc-sfo", "e11", "2026-12-08", "onboarding"],
  ["e37", "Kat", "Gonzales", "Payroll Analyst", "dep-finance", "loc-mnl", "e24", "2026-11-03", "onboarding", "full_time", "she/her"],
  // Former
  ["e38", "Victor", "Hale", "Account Executive", "dep-sales", "loc-sfo", "e11", "2022-04-04", "offboarded"],
  // Client Operations (BPO): agents on client accounts in Manila and Cebu
  ["e39", "Rowena", "Garcia", "Head of Client Operations", "dep-ops", "loc-mnl", "e01", "2021-07-05", "active", "full_time", "she/her"],
  ["e40", "Jerome", "Tolentino", "Workforce Scheduler", "dep-ops", "loc-mnl", "e39", "2022-09-19", "active", "full_time", "he/him"],
  ["e41", "Angelica", "Santiago", "Team Lead, Northwind Mobile", "dep-ops", "loc-mnl", "e39", "2022-02-07"],
  ["e42", "Kristine", "Dizon", "Customer Service Representative", "dep-ops", "loc-mnl", "e41", "2024-03-11"],
  ["e43", "Paul", "Ignacio", "Customer Service Representative", "dep-ops", "loc-mnl", "e41", "2024-08-05"],
  ["e44", "Joanna", "Lopez", "Patient Support Representative", "dep-ops", "loc-ceb", "e45", "2023-11-13"],
  ["e45", "Ramon", "Villareal", "Team Lead, Kestrel Bank and Bluefin Health", "dep-ops", "loc-ceb", "e39", "2022-06-20"],
  ["e46", "Cherry Mae", "Uy", "Banking Support Representative", "dep-ops", "loc-ceb", "e45", "2024-01-22"],
  ["e47", "Liza", "Manalo", "Patient Support Representative", "dep-ops", "loc-mnl", "e41", "2025-02-03"],
  ["e48", "Noel", "Pascual", "Technical Support Representative", "dep-ops", "loc-ceb", "e45", "2025-04-14"],
  ["e53", "Bianca", "Flores", "Customer Service Representative", "dep-ops", "loc-mnl", "e41", "2026-06-15", "active", "full_time", "she/her"],
  // Former Client Operations and engineering staff, for turnover reporting
  ["e49", "Mark Anthony", "Bautista", "Customer Service Representative", "dep-ops", "loc-mnl", "e41", "2024-06-03", "offboarded"],
  ["e50", "Grace", "Navarro", "Patient Support Representative", "dep-ops", "loc-ceb", "e45", "2025-08-18", "offboarded"],
  ["e51", "Jomar", "Castillo", "Technical Support Representative", "dep-ops", "loc-ceb", "e45", "2025-01-13", "offboarded"],
  ["e52", "Bea", "Robles", "QA Engineer", "dep-eng", "loc-mnl", "e06", "2023-02-06", "offboarded"],
];

/** When and why former employees left. Everyone else offboarded left on Sep 30 after resigning. */
const EXITS: Record<string, { end: string; reason: SeparationReason; notice: string | null }> = {
  e49: { end: "2026-03-31", reason: "resignation", notice: "2026-03-01" },
  e50: { end: "2026-02-13", reason: "failed_probation", notice: null },
  e51: { end: "2026-07-15", reason: "resignation", notice: "2026-06-15" },
  e52: { end: "2026-11-14", reason: "redundancy", notice: "2026-10-14" },
};

// Client accounts (fictional). People not on an account have no client.
const clients: Client[] = [
  { id: "cl-northwind", organization_id: ORG_ID, name: "Northwind Mobile", code: "NWM", industry: "Telecommunications", archived_at: null },
  { id: "cl-bluefin", organization_id: ORG_ID, name: "Bluefin Health", code: "BFH", industry: "Healthcare", archived_at: null },
  { id: "cl-kestrel", organization_id: ORG_ID, name: "Kestrel Bank", code: "KSB", industry: "Banking", archived_at: null },
];
const CLIENT_OF: Record<string, string> = {
  e41: "cl-northwind", e42: "cl-northwind", e43: "cl-northwind",
  e44: "cl-bluefin", e47: "cl-bluefin", e53: "cl-northwind",
  e45: "cl-kestrel", e46: "cl-kestrel", e48: "cl-kestrel",
  e29: "cl-northwind", // Customer Success manager for the account
};

const ROLES: Record<string, AppRole> = { e01: "executive", e04: "admin", e10: "hr", e22: "hr", e39: "operations", e40: "operations" };

// ---- Shift codes -------------------------------------------------------------
// The nine Philippine defaults, plus two codes an admin uploaded for the Singapore and Sydney offices.
const shift_codes: ShiftCode[] = [
  ...phDefaultCodes(ORG_ID),
  { id: "sc-sg-d0900", organization_id: ORG_ID, code: "SG-D0900", name: "Singapore office day shift", kind: "whole_day", start_time: "09:00", end_time: "18:00", break_minutes: 60, timezone: "Asia/Singapore", grace_minutes: 10, source: "uploaded", is_default: false, archived_at: null },
  { id: "sc-syd-d0830", organization_id: ORG_ID, code: "SYD-D0830", name: "Sydney office day shift", kind: "whole_day", start_time: "08:30", end_time: "17:30", break_minutes: 60, timezone: "Australia/Sydney", grace_minutes: 10, source: "uploaded", is_default: false, archived_at: null },
];

const SHIFT_ASSIGNMENTS: Record<string, string> = {
  // Manila
  e02: "sc-ph-d0900", e04: "sc-ph-d0800", e08: "sc-ph-d0900", e10: "sc-ph-d0800", e13: "sc-ph-d1000",
  e16: "sc-ph-d1000", e19: "sc-ph-d0900", e21: "sc-ph-d0800", e22: "sc-ph-d0800", e25: "sc-ph-h0800",
  e29: "sc-ph-d2200", e32: "sc-ph-d0900", e34: "sc-ph-d0900", e37: "sc-ph-d0800",
  // Client Operations: US accounts on the night shift, Kestrel Bank in the morning
  e39: "sc-ph-d0900", e40: "sc-ph-d0900", e41: "sc-ph-d2200", e42: "sc-ph-d2200", e43: "sc-ph-d2200", e47: "sc-ph-d2200", e53: "sc-ph-d2200",
  e44: "sc-ph-d0700", e45: "sc-ph-d0700", e46: "sc-ph-d0700", e48: "sc-ph-d0700",
  // Singapore
  e03: "sc-sg-d0900", e06: "sc-sg-d0900", e12: "sc-sg-d0900", e23: "sc-sg-d0900", e27: "sc-sg-d0900",
  // Sydney
  e09: "sc-syd-d0830", e17: "sc-syd-d0830", e28: "sc-syd-d0830", e30: "sc-syd-d0830", e35: "sc-syd-d0830",
};

const slug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]+/g, "");

// Philippine employment terms. Everyone in a Philippine office is regular after a six-month probation,
// except the scripted cases below so each rule shows up somewhere.
const separationNote: Partial<Record<SeparationReason, string>> = { resignation: "Resigned", failed_probation: "Didn't meet the standards for regularization", redundancy: "Position made redundant" };

const PH_TERMS: Record<string, Partial<Employee>> = {
  e50: { employment_status_ph: "probationary", regularized_on: null }, // let go before regularization
  e02: { birth_date: "1964-03-10" }, // 62: eligible for retirement pay (RA 7641)
  e04: { birth_date: "1979-08-22" },
  e25: { employment_status_ph: "fixed_term", contract_end_date: "2026-12-15", regularized_on: null, probation_end_date: null }, // part-time, one-year contract
  e32: { employment_status_ph: "project", contract_end_date: null, regularized_on: null, probation_end_date: null }, // project with no end date: flagged
  e34: { employment_status_ph: "probationary", standards_given_on: null, regularized_on: null }, // starts Dec 1, standards not yet given
  e37: { employment_status_ph: "probationary", standards_given_on: "2026-11-03", regularized_on: null }, // on probation until May 1, 2027
  e53: { employment_status_ph: "probationary", regularized_on: null }, // probation ends Dec 11, 2026: final evaluation due
};

// Client Operations keeps each account's rest days as the people's default rest days:
// Bluefin Health works Sunday to Thursday, Kestrel Bank Tuesday to Saturday, Northwind Mobile weekdays.
const REST_DAYS: Record<string, number[]> = {
  "cl-northwind": [0, 6], "cl-bluefin": [5, 6], "cl-kestrel": [0, 1],
};

const isPhLocation = (loc: string) => loc === "loc-mnl" || loc === "loc-ceb";

const employees: Employee[] = rows.map(([id, first, last, title, dep, loc, manager, start, status = "active", type = "full_time", pronouns]) => ({
  id,
  organization_id: ORG_ID,
  employee_number: `HLD-${id.slice(1).padStart(4, "0")}`,
  first_name: first,
  last_name: last,
  preferred_name: first === "Maximilian Alexander" ? "Max" : null,
  pronouns: pronouns ?? null,
  work_email: `${slug(first.split(" ")[0])}.${slug(last)}@halden.co`,
  phone: `+63 917 ${String(1000 + Number(id.slice(1)) * 37).slice(-4)} ${String(2000 + Number(id.slice(1)) * 53).slice(-4)}`,
  job_title: title,
  department_id: dep,
  location_id: loc,
  client_id: CLIENT_OF[id] ?? null,
  manager_id: manager,
  employment_type: type,
  status,
  start_date: start,
  end_date: status === "offboarded" ? EXITS[id]?.end ?? "2026-09-30" : null,
  avatar_url: null,
  role: (ROLES[id] ?? "employee") as AppRole,
  shift_code_id: SHIFT_ASSIGNMENTS[id] ?? null,
  punch_anywhere: id === "e29", // visits client sites
  face_consent_at: ["e13", "e41", "e42", "e43", "e44", "e45", "e46", "e47", "e48", "e53"].includes(id) ? "2026-10-01T01:00:00.000Z" : null,
  face_reference_path: ["e13", "e41", "e42", "e43", "e44", "e45", "e46", "e47", "e48", "e53"].includes(id) ? `mock:${id}` : null,
  rest_days: dep === "dep-ops" && CLIENT_OF[id] ? normalizeRestDays(REST_DAYS[CLIENT_OF[id]] ?? null) : null,
  employment_status_ph: isPhLocation(loc) ? "regular" : null,
  probation_end_date: isPhLocation(loc) ? probationEndFor(start) : null,
  standards_given_on: isPhLocation(loc) ? start : null,
  contract_end_date: null,
  regularized_on: isPhLocation(loc) ? addDays(probationEndFor(start), 1) : null,
  birth_date: null,
  separation_reason: status === "offboarded" ? EXITS[id]?.reason ?? "resignation" : null,
  separation_notice_date: status === "offboarded" ? (EXITS[id] ? EXITS[id].notice : "2026-08-31") : null,
  ...(PH_TERMS[id] ?? {}),
}));

const employment_events: EmploymentEvent[] = [];
for (const e of employees) {
  employment_events.push({
    id: `ev-${e.id}-hire`, employee_id: e.id, effective_date: e.start_date, kind: "hired",
    job_title: e.job_title.replace(/^Senior |^Staff /, ""), department_id: e.department_id, note: null,
  });
  if (/^(Senior|Staff|Head|VP|Chief|Engineering Manager)/.test(e.job_title) && e.start_date < "2023-01-01") {
    employment_events.push({
      id: `ev-${e.id}-promo`, employee_id: e.id, effective_date: addDays(e.start_date, 540), kind: "promotion",
      job_title: e.job_title, department_id: e.department_id, note: "Annual review cycle",
    });
  }
}
for (const e of employees.filter((x) => x.end_date && EXITS[x.id])) {
  employment_events.push({ id: `ev-${e.id}-exit`, employee_id: e.id, effective_date: e.end_date!, kind: "separated", job_title: null, department_id: null, note: separationNote[e.separation_reason!] ?? null });
}
employment_events.push(
  { id: "ev-e17-leave", employee_id: "e17", effective_date: "2026-10-12", kind: "leave", job_title: null, department_id: null, note: "Parental leave, returning 2027-01-11" },
  { id: "ev-e38-exit", employee_id: "e38", effective_date: "2026-09-30", kind: "transfer", job_title: null, department_id: null, note: "Resigned" },
);

// The 201 file (lib/documents.ts). Most files are complete; a few show each state HR deals with.
const document_types = DEFAULT_DOCUMENT_TYPES.map((t) => ({ ...t, organization_id: ORG_ID }));
const hashOf = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7);
const employee_documents: EmployeeDocument[] = employees.flatMap((e) => {
  const ph = !!locations.find((l) => l.id === e.location_id)?.ph_region;
  const D = (n: number, typeId: string | null, name: string, category: EmployeeDocument["category"], extra: Partial<EmployeeDocument> = {}): EmployeeDocument => ({
    id: `doc-${e.id}-${n}`, employee_id: e.id, type_id: typeId, name, category, storage_path: `${ORG_ID}/${e.id}/doc-${e.id}-${n}`, size_bytes: 80_000 + hashOf(e.id + n) * 40,
    uploaded_at: `${e.start_date}T09:00:00+08:00`, uploaded_by: "e10", status: "verified", issued_on: null, expires_on: null, reference_no: null,
    reviewed_by: "e10", reviewed_at: `${e.start_date}T10:00:00+08:00`, review_note: null, ...extra,
  });
  const docs: EmployeeDocument[] = [D(1, "dt-contract", "Employment contract.pdf", "contract", { uploaded_at: `${addDays(e.start_date, -14)}T09:00:00+08:00` })];
  if (e.status === "onboarding") return docs; // the rest is due on or after day one
  docs.push(D(2, "dt-conduct", "Code of conduct acknowledgement.pdf", "policy"));
  docs.push(D(3, null, "Tax declaration 2026.pdf", "tax", { uploaded_at: "2026-01-20T09:00:00+08:00", reviewed_at: "2026-01-20T10:00:00+08:00" }));
  const h = hashOf(e.id);
  docs.push(D(4, "dt-gov-id", h % 2 ? "Passport.pdf" : "Drivers license.pdf", "identity", { issued_on: addDays(TODAY, -400 - (h % 900)), expires_on: addDays(TODAY, 200 + (h % 1500)) }));
  if (!ph) return docs;
  if (e.standards_given_on) docs.push(D(5, "dt-probation", "Probation standards, signed.pdf", "contract", { issued_on: e.standards_given_on }));
  docs.push(D(6, "dt-psa", "PSA birth certificate.pdf", "identity"));
  docs.push(D(7, "dt-sss", "SSS E-1.pdf", "government"));
  docs.push(D(8, "dt-tin", "BIR 1902.pdf", "government"));
  docs.push(D(9, "dt-philhealth", "PhilHealth MDR.pdf", "government"));
  docs.push(D(10, "dt-pagibig", "Pag-IBIG MID.pdf", "government"));
  // NBI clearance and medical are renewed every year.
  const nbi = addDays(TODAY, -20 - (h % 320));
  docs.push(D(11, "dt-nbi", "NBI clearance.pdf", "clearance", { issued_on: nbi, uploaded_at: `${nbi}T09:00:00+08:00`, reviewed_at: `${nbi}T10:00:00+08:00` }));
  const med = addDays(TODAY, -15 - ((h * 7) % 330));
  docs.push(D(12, "dt-medical", "Annual medical exam.pdf", "medical", { issued_on: med, uploaded_at: `${med}T09:00:00+08:00`, reviewed_at: `${med}T10:00:00+08:00` }));
  return docs;
});
{
  // A few files that need HR, so each state shows up.
  const doc = (id: string) => {
    const d = employee_documents.find((x) => x.id === id);
    if (!d) throw new Error(`Seed document ${id} is missing`);
    return d;
  };
  const set = (id: string, patch: Partial<EmployeeDocument>) => Object.assign(doc(id), patch);
  const recent = (days: number, hm = "09:30") => `${addDays(TODAY, -days)}T${hm}:00+08:00`;
  set("doc-e22-11", { issued_on: addDays(TODAY, -380), uploaded_at: recent(380), reviewed_at: recent(380) }); // NBI expired
  set("doc-e19-12", { issued_on: addDays(TODAY, -350), uploaded_at: recent(350), reviewed_at: recent(350) }); // medical expiring
  set("doc-e31-4", { expires_on: addDays(TODAY, 12) }); // passport expiring
  // Uploaded by the employee, waiting for HR.
  employee_documents.push({ ...doc("doc-e16-4"), id: "doc-e16-4b", name: "Passport, renewed.pdf", issued_on: addDays(TODAY, -9), expires_on: addDays(TODAY, 3650 - 9), uploaded_at: recent(1, "20:15"), uploaded_by: "e16", status: "submitted", reviewed_by: null, reviewed_at: null, storage_path: `${ORG_ID}/e16/4b-passport.pdf` });
  employee_documents.splice(employee_documents.indexOf(doc("doc-e25-11")), 1);
  employee_documents.push({ ...doc("doc-e25-12"), id: "doc-e25-11", type_id: "dt-nbi", name: "NBI clearance 2026.jpg", category: "clearance", issued_on: addDays(TODAY, -4), uploaded_at: recent(0, "07:55"), uploaded_by: "e25", status: "submitted", reviewed_by: null, reviewed_at: null, storage_path: `${ORG_ID}/e25/11-nbi.jpg` });
  // Returned: unreadable photo.
  set("doc-e29-6", { name: "Birth certificate photo.jpg", uploaded_by: "e29", status: "rejected", review_note: "The photo is blurry and the registry number can't be read. Please scan the PSA copy.", uploaded_at: recent(6), reviewed_at: recent(5) });
  // Never submitted: Pag-IBIG MID, past its 30 days.
  employee_documents.splice(employee_documents.indexOf(doc("doc-e21-10")), 1);
}

export const onboarding_template_tasks: OnboardingTemplateTask[] = (
  [
    ["Send contract and offer packet", "before_start", "people_team", -14],
    ["Collect signed contract and ID", "before_start", "new_hire", -10],
    ["Order and set up laptop", "before_start", "it", -5],
    ["Create email, Slack and HRIS accounts", "before_start", "it", -3],
    ["Choose an onboarding buddy", "before_start", "manager", -3],
    ["Welcome and team lunch", "first_day", "buddy", 0],
    ["Walk through benefits enrollment", "first_day", "people_team", 0],
    ["Complete security and privacy training", "first_day", "new_hire", 0],
    ["Set expectations in first 1:1", "first_week", "manager", 2],
    ["Submit payroll and tax forms", "first_week", "new_hire", 4],
    ["Introduce to cross-functional partners", "first_week", "manager", 4],
    ["Hold 30-day check-in", "first_90_days", "manager", 30],
    ["Hold 60-day check-in", "first_90_days", "manager", 60],
    ["Complete 90-day review", "first_90_days", "manager", 90],
  ] as const
).map(([title, phase, owner_role, due_offset_days], i) => ({
  id: `tt-${i + 1}`, template_id: TEMPLATE_ID, title, phase, owner_role, due_offset_days, position: i,
}));

export function buildOnboardingTasks(caseId: string, startDate: string, doneBefore: string | null): OnboardingTask[] {
  return onboarding_template_tasks.map((t) => {
    const due = addDays(startDate, t.due_offset_days);
    return {
      id: `${caseId}-t${t.position + 1}`,
      case_id: caseId,
      title: t.title,
      phase: t.phase,
      owner_role: t.owner_role,
      assignee_id: null,
      due_date: due,
      completed_at: doneBefore && due < doneBefore ? `${due}T09:00:00Z` : null,
      position: t.position,
    };
  });
}

const onboarding_cases: OnboardingCase[] = [
  { id: "ob-e37", employee_id: "e37", template_id: TEMPLATE_ID, buddy_id: "e25", status: "in_progress", created_at: "2026-10-15" },
  { id: "ob-e35", employee_id: "e35", template_id: TEMPLATE_ID, buddy_id: "e21", status: "in_progress", created_at: "2026-10-28" },
  { id: "ob-e34", employee_id: "e34", template_id: TEMPLATE_ID, buddy_id: "e13", status: "in_progress", created_at: "2026-11-10" },
  { id: "ob-e36", employee_id: "e36", template_id: TEMPLATE_ID, buddy_id: null, status: "in_progress", created_at: "2026-11-20" },
];

const onboarding_tasks: OnboardingTask[] = [
  ...buildOnboardingTasks("ob-e37", "2026-11-03", TODAY),
  // Rina: one first-week task slipped, so it shows as overdue.
  ...buildOnboardingTasks("ob-e35", "2026-11-17", TODAY).map((t) =>
    t.title === "Submit payroll and tax forms" ? { ...t, completed_at: null } : t),
  // Diego: IT setup is late.
  ...buildOnboardingTasks("ob-e34", "2026-12-01", "2026-11-22"),
  ...buildOnboardingTasks("ob-e36", "2026-12-08", "2026-11-25"),
];

// ---- Holidays ----------------------------------------------------------------------
// 2026: Proclamation No. 1006, s. 2025, plus Eid'l Fitr and Eid'l Adha, proclaimed separately. 2027: Proclamation
// No. 1427 (Eid'l Fitr and Eid'l Adha are added when proclaimed). See docs/scheduling-rotations.md.

const P1006 = "Proclamation No. 1006, s. 2025", P1427 = "Proclamation No. 1427";
const holidays: Holiday[] = ([
  ["2026-01-01", "New Year’s Day", "regular", P1006], ["2026-02-17", "Chinese New Year", "special_non_working", P1006],
  ["2026-02-25", "EDSA People Power Anniversary", "special_working", P1006], ["2026-03-20", "Eid’l Fitr", "regular", "Proclamation No. 1189, s. 2026"],
  ["2026-04-02", "Maundy Thursday", "regular", P1006], ["2026-04-03", "Good Friday", "regular", P1006],
  ["2026-04-04", "Black Saturday", "special_non_working", P1006], ["2026-04-09", "Araw ng Kagitingan", "regular", P1006],
  ["2026-05-01", "Labor Day", "regular", P1006], ["2026-05-27", "Eid’l Adha", "regular", "Proclamation No. 1264, s. 2026"],
  ["2026-06-12", "Independence Day", "regular", P1006], ["2026-08-21", "Ninoy Aquino Day", "special_non_working", P1006],
  ["2026-08-31", "National Heroes Day", "regular", P1006], ["2026-11-01", "All Saints’ Day", "special_non_working", P1006],
  ["2026-11-02", "All Souls’ Day", "special_non_working", P1006], ["2026-11-30", "Bonifacio Day", "regular", P1006],
  ["2026-12-08", "Feast of the Immaculate Conception", "special_non_working", P1006], ["2026-12-24", "Christmas Eve", "special_non_working", P1006],
  ["2026-12-25", "Christmas Day", "regular", P1006], ["2026-12-30", "Rizal Day", "regular", P1006],
  ["2026-12-31", "Last Day of the Year", "special_non_working", P1006],
  ["2027-01-01", "New Year’s Day", "regular", P1427], ["2027-02-06", "Chinese New Year", "special_non_working", P1427],
  ["2027-02-25", "EDSA People Power Anniversary", "special_working", P1427], ["2027-03-25", "Maundy Thursday", "regular", P1427],
  ["2027-03-26", "Good Friday", "regular", P1427], ["2027-03-27", "Black Saturday", "special_non_working", P1427],
  ["2027-04-09", "Araw ng Kagitingan", "regular", P1427], ["2027-05-01", "Labor Day", "regular", P1427],
  ["2027-06-12", "Independence Day", "regular", P1427], ["2027-08-21", "Ninoy Aquino Day", "special_non_working", P1427],
  ["2027-08-30", "National Heroes Day", "regular", P1427], ["2027-11-01", "All Saints’ Day", "special_non_working", P1427],
  ["2027-11-02", "All Souls’ Day", "special_non_working", P1427], ["2027-11-30", "Bonifacio Day", "regular", P1427],
  ["2027-12-08", "Feast of the Immaculate Conception", "special_non_working", P1427], ["2027-12-24", "Christmas Eve", "special_non_working", P1427],
  ["2027-12-25", "Christmas Day", "regular", P1427], ["2027-12-30", "Rizal Day", "regular", P1427],
  ["2027-12-31", "Last Day of the Year", "special_non_working", P1427],
] as [string, string, HolidayKind, string][]).map(([date, name, kind, legal_basis]) => ({ id: `hol-${date}`, date, name, kind, legal_basis, location_ids: null as string[] | null }));
// A local holiday: only the Cebu branch gets it (docs/scheduling-rotations.md).
holidays.push({ id: "hol-2026-02-24-ceb", date: "2026-02-24", name: "Cebu City Charter Day", kind: "special_non_working", legal_basis: "Local special day (sample)", location_ids: ["loc-ceb"] });
holidays.sort((a, b) => a.date.localeCompare(b.date));

const isHoliday = (d: string) => holidays.some((h) => h.date === d && h.kind !== "special_working" && !h.location_ids);

// ---- Compensation (Philippine payroll: Manila staff) -------------------------------

const COMP: Record<string, [basis: "monthly" | "hourly", rate: number, managerial?: boolean]> = {
  e02: ["monthly", 380000, true], e04: ["monthly", 260000, true], e08: ["monthly", 120000], e10: ["monthly", 95000, true],
  e13: ["monthly", 70000], e16: ["monthly", 68000], e19: ["monthly", 85000], e21: ["monthly", 60000],
  e22: ["monthly", 52000], e25: ["hourly", 150], e29: ["monthly", 45000], e32: ["monthly", 58000],
  e34: ["monthly", 72000], e37: ["monthly", 32000],
  e39: ["monthly", 150000, true], e40: ["monthly", 45000], e41: ["monthly", 38000], e42: ["monthly", 24000], e43: ["monthly", 23000],
  e44: ["monthly", 22000], e45: ["monthly", 36000], e46: ["monthly", 21000], e47: ["monthly", 23500], e48: ["monthly", 25000], e53: ["monthly", 21500],
};
const compensation: Compensation[] = Object.entries(COMP).map(([id, [basis, rate, managerial]]) => ({
  id: `comp-${id}`, employee_id: id, pay_basis: basis, rate, is_managerial: !!managerial, on_ph_payroll: true,
  effective_from: employees.find((e) => e.id === id)!.start_date,
}));

// ---- Time records -----------------------------------------------------------------
// Generated relative to the seed's clock: 1:30 PM in Manila on TODAY. One fixed clock keeps the
// seed the same whatever the real date or time, so time records, periods and leave agree with TODAY.

export const SEED_NOW = `${TODAY}T05:30:00.000Z`;

const OFFICE_GPS: Record<string, [number, number]> = {
  "loc-mnl": [14.5547, 121.0244],
  "loc-ceb": [10.3181, 123.9050],
  "loc-sin": [1.283, 103.851],
  "loc-syd": [-33.8688, 151.2093],
};
const DEVICES = ["iPhone · Safari", "Android · Chrome", "Windows · Chrome", "Mac · Safari"];

function rand(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

const TODAY_LOCAL = zoned(SEED_NOW).date;
const CURRENT_PERIOD = periodFor(TODAY_LOCAL);
const PREVIOUS_PERIOD = periodFor(addDays(CURRENT_PERIOD.start_date, -1));

/** Ordinary workdays (no weekends, no holidays) from the previous period's start through today. */
const WORKDAYS: string[] = [];
for (let d = PREVIOUS_PERIOD.start_date; d <= TODAY_LOCAL; d = addDays(d, 1)) if (!isWeekend(d) && !isHoliday(d)) WORKDAYS.push(d);
const workdaysOf = (rest: number[]) => {
  const out: string[] = [];
  for (let d = PREVIOUS_PERIOD.start_date; d <= TODAY_LOCAL; d = addDays(d, 1)) if (!rest.includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && !isHoliday(d)) out.push(d);
  return out;
};
const W = (fromEnd: number) => WORKDAYS[Math.max(0, WORKDAYS.length - 1 - fromEnd)];
const LAST_SATURDAY = (() => { let d = addDays(TODAY_LOCAL, -1); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) d = addDays(d, -1); return d; })();
const SPECIAL_DAY_WORKED = holidays.find((h) => h.kind === "special_non_working" && h.date >= PREVIOUS_PERIOD.start_date && h.date < TODAY_LOCAL && !isWeekend(h.date))?.date;

const at = (day: string, hm: string, tz = "Asia/Manila") => localToIso(day, hm, tz);

function buildTimeRecords(nowIso: string): TimeRecord[] {
  const now = Date.parse(nowIso);
  const out: TimeRecord[] = [];
  const today = TODAY_LOCAL;

  for (const e of employees) {
    const shift = shift_codes.find((s) => s.id === e.shift_code_id);
    if (!shift || e.status === "offboarded" || e.status === "on_leave") continue;
    const gps = OFFICE_GPS[e.location_id ?? ""] ?? OFFICE_GPS["loc-mnl"];
    const mk = (day: string, kind: TimeRecord["kind"], iso: string, r: (k: string) => number): TimeRecord => ({
      id: `tr-${e.id}-${day}-${kind}`,
      organization_id: ORG_ID,
      employee_id: e.id,
      shift_code_id: shift.id,
      kind,
      recorded_at: iso,
      work_date: day,
      source: "device",
      correction_request_id: null,
      photo_path: `mock:${e.id}`,
      latitude: +(gps[0] + (r(kind + "lat") - 0.5) * 0.0016).toFixed(6),
      longitude: +(gps[1] + (r(kind + "lng") - 0.5) * 0.0016).toFixed(6),
      accuracy_m: Math.round(6 + r(kind + "acc") * 30),
      device: DEVICES[Math.floor(r("dev") * DEVICES.length)],
    });

    // Their own default rest days (Client Operations accounts), else weekdays.
    const days = e.rest_days ? workdaysOf(e.rest_days) : [...WORKDAYS];
    if (e.id === "e29") days.push(...holidays.filter((h) => h.date >= PREVIOUS_PERIOD.start_date && h.date < today && h.kind === "special_non_working" && !isWeekend(h.date)).map((h) => h.date));
    if (e.id === "e10" && SPECIAL_DAY_WORKED) days.push(SPECIAL_DAY_WORKED);

    for (const day of days) {
      if (day < e.start_date) continue;
      const r = (k: string) => rand(`${e.id}${day}${k}`);
      // Scripted exceptions so every rule shows up somewhere.
      if (e.id === "e13" && day === W(3)) continue; // absent
      if (e.id === "e08" && (day === W(4) || day === W(3))) continue; // approved vacation leave
      if (e.id === "e29" && day === W(7)) continue; // approved leave without pay
      if (e.id === "e32" && day === today) continue; // hasn't timed in yet
      let inOffset = Math.round(-14 + r("in") * 16); // mostly up to 14 minutes early
      if (e.id === "e16" && (day === W(4) || day === today)) inOffset = 18 + Math.round(r("late") * 10);
      if (e.id === "e27" && day === W(2)) inOffset = 34;
      if (e.id === "e32" && day === W(5)) inOffset = 41; // later corrected
      let outOffset = Math.round(r("out") * 22);
      if (e.id === "e19" && day === W(3)) outOffset = -45;
      if (e.id === "e13" && day === W(5)) outOffset = 152; // stayed for a release (approved OT)
      if (e.id === "e16" && day === W(1)) outOffset = 95; // OT filed, pending
      if (e.id === "e19" && day === W(6)) outOffset = 100; // OT filed, rejected
      if (e.id === "e21" && day === W(4)) outOffset = 75; // stayed late, nothing filed: decided in Approvals (docs/extra-time.md)
      if (e.id === "e22" && day === W(2)) outOffset = 240 - spanMinutes(shift); // half-day sick leave, left at noon

      const startIso = at(day, shift.start_time, shift.timezone);
      const inAt = Date.parse(startIso) + inOffset * 60000;
      const outAt = Date.parse(startIso) + (spanMinutes(shift) + outOffset) * 60000;
      if (inAt < now) out.push(mk(day, "clock_in", new Date(inAt).toISOString(), r));
      const forgotOut = (e.id === "e12" && day === W(2)) || (e.id === "e25" && day === W(2));
      if (outAt < now && !forgotOut) out.push(mk(day, "clock_out", new Date(outAt).toISOString(), r));
    }

    // Rafael worked a Saturday hiring event, with overtime approved in advance.
    if (e.id === "e22") {
      const r = (k: string) => rand(`${e.id}${LAST_SATURDAY}${k}`);
      out.push(mk(LAST_SATURDAY, "clock_in", at(LAST_SATURDAY, "08:56"), r), mk(LAST_SATURDAY, "clock_out", at(LAST_SATURDAY, "14:04"), r));
    }
  }
  return out.map(checkSeedPunch);
}

// Where each punch was against the office, and the face check (docs/geofence-and-face.md). Client Operations and
// Carlo agreed to face matching; their punches matched except the scripted cases below.
const FACE_PEOPLE = new Set(["e13", "e41", "e42", "e43", "e44", "e45", "e46", "e47", "e48", "e53"]);
const PUNCH_SCRIPT: Record<string, Partial<TimeRecord>> = {
  // Paul timed in from about 7 km away, in Pasig: flagged, not reviewed yet.
  [`tr-e43-${W(1)}-clock_in`]: { latitude: 14.5764, longitude: 121.0851, accuracy_m: 14 },
  // Cherry Mae's phone had a poor fix indoors.
  [`tr-e46-${W(0)}-clock_in`]: { accuracy_m: 420, latitude: 10.3232, longitude: 123.9101 },
  // Kristine's photo didn't match her reference: someone should look.
  [`tr-e42-${W(2)}-clock_in`]: { face: "mismatch", face_score: 41.2 },
  // The matcher was down for one of Liza's punches.
  [`tr-e47-${W(1)}-clock_out`]: { face: "review", face_score: null },
  // Carlo timed out at a client's office after a release; his manager checked it.
  [`tr-e13-${W(5)}-clock_out`]: { latitude: 14.5869, longitude: 121.0614, accuracy_m: 9, review: "ok", review_note: "Release support at the client's office in Ortigas.", reviewed_by: "e06" },
};
function checkSeedPunch(rec: TimeRecord): TimeRecord {
  const r: TimeRecord = { ...rec, ...(PUNCH_SCRIPT[rec.id] ?? {}) };
  const e = employees.find((x) => x.id === r.employee_id)!;
  const loc = checkLocation({ locations, timekeeping_settings: { ...DEFAULT_TIMEKEEPING } }, e, { latitude: r.latitude!, longitude: r.longitude!, accuracy_m: r.accuracy_m });
  const face = FACE_PEOPLE.has(e.id) ? r.face ?? "match" : "no_consent";
  return {
    ...r, geofence: loc.status, distance_m: loc.distance_m, face,
    face_score: face === "match" ? r.face_score ?? +(95 + rand(`${r.id}face`) * 4.5).toFixed(1) : r.face_score ?? null,
    review: r.review ?? null, review_note: r.review_note ?? null, reviewed_by: r.reviewed_by ?? null, reviewed_at: r.reviewed_by ? r.recorded_at : null,
  };
}

// ---- Requests ---------------------------------------------------------------------

const overtime_requests: OvertimeRequest[] = [
  { id: "ot-1", employee_id: "e13", work_date: W(5), start_at: at(W(5), "19:00"), end_at: at(W(5), "21:30"), reason: "Production release for the payments service", status: "approved", filed_at: at(W(5), "17:10"), decided_by: "e06", decided_at: at(W(5), "17:45"), decision_note: null },
  { id: "ot-2", employee_id: "e22", work_date: LAST_SATURDAY, start_at: at(LAST_SATURDAY, "09:00"), end_at: at(LAST_SATURDAY, "14:00"), reason: "Campus hiring event at UP Diliman", status: "approved", filed_at: at(addDays(LAST_SATURDAY, -3), "10:00"), decided_by: "e10", decided_at: at(addDays(LAST_SATURDAY, -3), "11:20"), decision_note: null },
  { id: "ot-3", employee_id: "e16", work_date: W(1), start_at: at(W(1), "19:00"), end_at: at(W(1), "20:30"), reason: "Fix for the checkout bug reported by Customer Success", status: "pending", filed_at: at(W(1), "20:40"), decided_by: null, decided_at: null, decision_note: null },
  { id: "ot-4", employee_id: "e19", work_date: W(6), start_at: at(W(6), "18:00"), end_at: at(W(6), "19:30"), reason: "Finishing the roadmap deck", status: "rejected", filed_at: at(W(6), "19:35"), decided_by: "e08", decided_at: at(W(5), "09:15"), decision_note: "The deck isn’t due until next week. Please plan it within your hours." },
];

const correction_requests: CorrectionRequest[] = [
  { id: "cr-1", employee_id: "e32", work_date: W(5), kind: "wrong_in", proposed_at: at(W(5), "08:57"), original_record_id: `tr-e32-${W(5)}-clock_in`, reason: "The app froze at the entrance. I was at my desk before 9.", status: "approved", filed_at: at(W(5), "10:05"), decided_by: "e10", decided_at: at(W(4), "09:30"), decision_note: "Confirmed with the security log." },
  { id: "cr-2", employee_id: "e25", work_date: W(2), kind: "missing_out", proposed_at: at(W(2), "12:02"), original_record_id: null, reason: "My phone died before I could record my time out.", status: "pending", filed_at: at(W(1), "08:15"), decided_by: null, decided_at: null, decision_note: null },
  { id: "cr-3", employee_id: "e12", work_date: W(2), kind: "missing_out", proposed_at: at(W(2), "18:06", "Asia/Singapore"), original_record_id: null, reason: "Forgot to record my time out.", status: "pending", filed_at: at(W(1), "09:00"), decided_by: null, decided_at: null, decision_note: null },
];

const correctionRecords: TimeRecord[] = correction_requests.filter((c) => c.status === "approved").map((c) => ({
  id: `tr-corr-${c.id}`, organization_id: ORG_ID, employee_id: c.employee_id,
  shift_code_id: SHIFT_ASSIGNMENTS[c.employee_id] ?? null,
  kind: c.kind.endsWith("_in") ? "clock_in" : "clock_out", recorded_at: c.proposed_at, work_date: c.work_date,
  source: "correction", correction_request_id: c.id, photo_path: null, latitude: null, longitude: null, accuracy_m: null, device: null,
}));

const payroll_periods: PayrollPeriod[] = [
  { ...PREVIOUS_PERIOD, status: PREVIOUS_PERIOD.pay_date <= TODAY_LOCAL ? "paid" : "finalized", finalized_at: at(PREVIOUS_PERIOD.end_date, "18:00"), finalized_by: "e04" },
  { ...CURRENT_PERIOD, status: "open", finalized_at: null, finalized_by: null },
];

// ---- Payroll settings and pay items -------------------------------------------------

const payroll_settings = { ...DEFAULT_SETTINGS };

// Per-employee exceptions: the CEO's contributions are fully paid by the company; Miguel saves extra in Pag-IBIG.
const employee_payroll_settings: EmployeePayrollSettings[] = [
  { employee_id: "e02", employer_pays_sss: true, employer_pays_philhealth: true, employer_pays_pagibig: true, pagibig_voluntary: 0 },
  { employee_id: "e16", employer_pays_sss: null, employer_pays_philhealth: null, employer_pays_pagibig: null, pagibig_voluntary: 800 },
];

const P0 = PREVIOUS_PERIOD.start_date;
const P1 = CURRENT_PERIOD.start_date;
// Company-defined pay item types. The company names them and sets their rules; the category is the legal treatment.
const T = (id: string, name: string, direction: PayItemType["direction"], category: PayItemType["category"], extra: Partial<PayItemType> = {}): PayItemType => ({
  id, name, direction, category, de_minimis_kind: null, description: null, default_amount: null, default_schedule: "every_cutoff",
  applies_to: "individual", counts_for_13th: false, is_statutory: false, active: true, ...extra,
});
const pay_item_types: PayItemType[] = [
  T("pt-rice", "Rice subsidy", "earning", "de_minimis", { de_minimis_kind: "rice", default_amount: 1250, applies_to: "rank_and_file", description: "₱2,500 a month for all rank-and-file staff, inside the de minimis ceiling." }),
  T("pt-laundry", "Laundry allowance", "earning", "de_minimis", { de_minimis_kind: "laundry", description: "For roles that wear uniforms." }),
  T("pt-uniform", "Uniform allowance", "earning", "de_minimis", { de_minimis_kind: "uniform", default_schedule: "once" }),
  T("pt-xmas", "Christmas gift", "earning", "de_minimis", { de_minimis_kind: "christmas_gift", default_amount: 5000, default_schedule: "once" }),
  T("pt-transpo", "Transportation allowance", "earning", "taxable_allowance", { description: "Fixed monthly allowance, not liquidated, so taxable." }),
  T("pt-comm", "Sales commission", "earning", "commission", { counts_for_13th: true, default_schedule: "once", description: "Halden counts commissions toward the 13th month (company practice)." }),
  T("pt-reimb", "Expense reimbursement", "earning", "reimbursement", { default_schedule: "once", description: "Liquidated with receipts." }),
  T("pt-bonus", "Project completion bonus", "earning", "other_benefit", { default_schedule: "once" }),
  T("pt-midyear", "Mid-year bonus", "earning", "other_benefit", { default_schedule: "once", description: "Half a month's salary, paid with the June 1–15 payroll, at management's discretion." }),
  T("pt-adj", "Pay adjustment", "earning", "adjustment", { default_schedule: "once" }),
  T("pt-sssloan", "SSS salary loan", "deduction", "sss_loan", { is_statutory: true }),
  T("pt-pagloan", "Pag-IBIG loan", "deduction", "pagibig_loan", { is_statutory: true }),
  T("pt-loan", "Company loan", "deduction", "company_loan"),
  T("pt-advance", "Cash advance", "deduction", "company_loan"),
  T("pt-hmo", "HMO dependent premium", "deduction", "insurance"),
  T("pt-coop", "Halden cooperative share", "deduction", "other_authorized", { description: "Voluntary savings in the employees' cooperative." }),
  T("pt-loss", "Loss or damage", "deduction", "loss_damage"),
];
const typeById = new Map(pay_item_types.map((t) => [t.id, t]));

const item = (id: string, employee_id: string, typeId: string, amount: number, extra: Partial<PayItem> = {}): PayItem => {
  const t = typeById.get(typeId)!;
  return {
    id, type_id: typeId, employee_id, direction: t.direction, category: t.category, de_minimis_kind: t.de_minimis_kind, label: t.name, amount,
    schedule: t.default_schedule, start_date: "2026-01-01", end_date: null, installments: null, authorization: null, created_by: "e10", created_at: "2026-01-05T09:00:00+08:00", ...extra,
  };
};
const pay_items: PayItem[] = [
  item("pi-laundry-e29", "e29", "pt-laundry", 250), // ₱500 a month: ₱100 over the ceiling
  item("pi-uniform-e22", "e22", "pt-uniform", 9000, { start_date: P1 }),
  item("pi-transpo-e13", "e13", "pt-transpo", 1500),
  item("pi-comm-e21", "e21", "pt-comm", 6500, { label: "Sales commission, October", start_date: P1 }),
  item("pi-reimb-e08", "e08", "pt-reimb", 2350, { label: "Client visit expenses", start_date: P1 }),
  item("pi-bonus-e19", "e19", "pt-bonus", 25000, { start_date: P0 }),
  item("pi-rice-e25", "e25", "pt-rice", 1000, { label: "Rice subsidy (part-time rate)" }), // overrides the company default
  item("pi-ins-e22", "e22", "pt-hmo", 900, { authorization: "HMO enrolment form with deduction consent" }),
  item("pi-coop-e19", "e19", "pt-coop", 500, { authorization: "Cooperative membership form, Mar 2, 2026" }),
];

// ---- Loans (lib/loans.ts) -------------------------------------------------------------
// Loans that started before PinoyHRIS carry what was already repaid; payroll pays down the rest.

const loan = (id: string, employee_id: string, kind: Loan["kind"], extra: Partial<Loan>): Loan => ({
  id, organization_id: ORG_ID, employee_id, kind, reference_no: null, purpose: null, principal: 0, paid_before: 0, monthly_amortization: 0,
  schedule: "split", first_deduction_on: P0, authorization: null, status: "active", stop_reason: null, requested_at: null, requested_installments: null,
  decided_by: null, decided_at: null, decision_note: null, created_by: "e10", created_at: "2026-10-30T09:00:00+08:00", ...extra,
});
const loans: Loan[] = [
  loan("ln-sss-e16", "e16", "sss_salary", { reference_no: "0426-1187-34", principal: 52800, paid_before: 11000, monthly_amortization: 2200, first_deduction_on: "2026-06-01" }),
  loan("ln-pag-e32", "e32", "pagibig_multi_purpose", { reference_no: "MPL-2025-0098812", principal: 22800, paid_before: 10450, monthly_amortization: 950, schedule: "second_cutoff", first_deduction_on: "2025-12-16" }),
  loan("ln-co-e13", "e13", "company_loan", { purpose: "Laptop", principal: 24000, paid_before: 8000, monthly_amortization: 4000, first_deduction_on: "2026-09-01", authorization: "Signed salary deduction authorization, Aug 28, 2026" }),
  loan("ln-adv-e37", "e37", "cash_advance", {
    purpose: "Hospital bill", principal: 6000, monthly_amortization: 6000, first_deduction_on: P1, authorization: "Signed authorization, Nov 14, 2026",
    requested_at: at(addDays(P1, -3), "10:12"), requested_installments: 2, decided_by: "e10", decided_at: at(addDays(P1, -2), "14:30"), created_by: "e37", created_at: at(addDays(P1, -3), "10:12"),
  }),
  loan("ln-adv-e19", "e19", "cash_advance", { purpose: "Moving costs", principal: 4000, paid_before: 0, monthly_amortization: 4000, first_deduction_on: "2026-08-01", authorization: "Signed authorization, Jul 28, 2026", created_at: "2026-07-28T09:00:00+08:00" }),
  loan("ln-req-e25", "e25", "cash_advance", {
    purpose: "School enrollment", principal: 3000, monthly_amortization: 3000, first_deduction_on: TODAY_LOCAL, status: "requested",
    requested_at: at(TODAY_LOCAL, "08:40"), requested_installments: 2, created_by: "e25", created_at: at(TODAY_LOCAL, "08:40"),
  }),
];
const loan_payments: LoanPayment[] = [
  { id: "lp-e19-1", loan_id: "ln-adv-e19", employee_id: "e19", paid_on: "2026-08-31", amount: 4000, method: "paid_directly", note: "Paid in full at the cashier, OR 004512", recorded_by: "e10", recorded_at: "2026-08-31T16:00:00+08:00" },
];

// ---- Leave ------------------------------------------------------------------------
// Statutory leave is the floor; Halden adds its own on top. Vacation leave (15 days) replaces service incentive leave.

const L = (id: string, name: string, extra: Partial<LeaveType>): LeaveType => ({
  id, name, statutory: false, legal_basis: null, legal_min_days: 0, days: 0, accrual: "annual", calendar_days: false, min_service_months: 0,
  paid: true, convertible: false, carry_over_max: 0, counts_as_sil: false, requires_document: null, who: null, description: null, active: true, ...extra,
});
const leave_types: LeaveType[] = [
  L("lt-vl", "Vacation leave", { days: 15, accrual: "monthly", min_service_months: 6, convertible: true, carry_over_max: 5, counts_as_sil: true, who: "Everyone after six months", description: "1.25 days a month. Up to 5 unused days roll over; the rest are paid in cash in the December 16–31 payroll. Replaces service incentive leave." }),
  L("lt-sl", "Sick leave", { days: 15, accrual: "monthly", min_service_months: 6, requires_document: "Medical certificate for two or more days in a row", who: "Everyone after six months" }),
  L("lt-bereave", "Bereavement leave", { days: 3, accrual: "per_event", requires_document: "Death certificate", who: "Death of a spouse, child, parent or sibling" }),
  L("lt-birthday", "Birthday leave", { days: 1, who: "Everyone, in their birthday month" }),
  L("lt-emergency", "Emergency leave", { days: 3, who: "Everyone", description: "For things that can’t wait: a sick child, an accident, damage at home. File it as soon as you can, even on the day." }),
  L("lt-lwop", "Leave without pay", { days: 30, accrual: "per_event", paid: false, who: "Anyone, with manager approval", description: "Not paid, and not counted toward the 13th month." }),
  ...STATUTORY_LEAVES.map((t) => t.id === "lt-paternity" ? { ...t, days: 10, description: "Halden gives 10 days, 3 more than the law." } : t),
];

const LR = (id: string, employee_id: string, leave_type_id: string, start_date: string, end_date: string, status: LeaveRequest["status"], reason: string, extra: Partial<LeaveRequest> = {}): LeaveRequest => ({
  id, employee_id, leave_type_id, start_date, end_date, half_day: false, reason, status, filed_at: at(addDays(start_date, -10), "09:00"),
  decided_by: status === "pending" ? null : "e10", decided_at: status === "pending" ? null : at(addDays(start_date, -8), "10:00"), decision_note: null, ...extra,
});
const leave_requests: LeaveRequest[] = [
  LR("lv-1", "e08", "lt-vl", W(4), W(3), "approved", "Family trip to Bohol"),
  LR("lv-2", "e22", "lt-sl", W(2), W(2), "approved", "Dental procedure in the afternoon", { half_day: true, half_day_part: "pm" }),
  LR("lv-3", "e29", "lt-lwop", W(7), W(7), "approved", "Moving house; I’ve used my vacation leave"),
  LR("lv-4", "e04", "lt-vl", "2026-08-10", "2026-08-14", "approved", "Vacation"),
  LR("lv-5", "e10", "lt-vl", "2026-04-27", "2026-04-30", "approved", "Holy Week extension"),
  LR("lv-6", "e19", "lt-vl", "2026-10-19", "2026-10-23", "rejected", "Trip to Japan", { decision_note: "That's the product launch week. Can you move it to November?" }),
  LR("lv-7", "e16", "lt-vl", "2026-12-21", "2026-12-23", "pending", "Christmas in Ilocos"),
  LR("lv-8", "e13", "lt-vl", "2026-12-28", "2026-12-29", "pending", "Year-end break"),
  LR("lv-9", "e21", "lt-bereave", addDays(TODAY_LOCAL, 3), addDays(TODAY_LOCAL, 5), "pending", "My grandmother’s wake and burial in Iloilo"),
  // Client Operations: leave landing on the published schedule
  LR("lv-10", "e43", "lt-sl", TODAY_LOCAL, TODAY_LOCAL, "approved", "Fever since last night", { filed_at: at(TODAY_LOCAL, "06:40"), decided_by: "e41", decided_at: at(TODAY_LOCAL, "07:15") }),
  LR("lv-11", "e44", "lt-vl", addDays(TODAY_LOCAL, 6), addDays(TODAY_LOCAL, 7), "pending", "Sister’s wedding in Dumaguete", { filed_at: at(addDays(TODAY_LOCAL, -1), "14:00") }),
  LR("lv-12", "e46", "lt-vl", addDays(TODAY_LOCAL, 11), addDays(TODAY_LOCAL, 12), "approved", "Renewing my passport in Manila", { filed_at: at(addDays(TODAY_LOCAL, -14), "10:00"), decided_by: "e45", decided_at: at(addDays(TODAY_LOCAL, -13), "09:00") }),
  LR("lv-13", "e42", "lt-emergency", TODAY_LOCAL, TODAY_LOCAL, "pending", "My son was admitted to the hospital", { filed_at: at(TODAY_LOCAL, "11:30") }),
  // Maternity leave from mid-December, with the SSS benefit being tracked (maternity_claims below)
  LR("lv-14", "e32", "lt-maternity", addDays(TODAY_LOCAL, 14), addDays(TODAY_LOCAL, 14 + 104), "approved", "Due date in mid-December", { filed_at: at(addDays(TODAY_LOCAL, -20), "10:00"), decided_by: "e31", decided_at: at(addDays(TODAY_LOCAL, -19), "09:00") }),
];

const maternity_claims: MaternityClaim[] = [{
  id: "mat-1", employee_id: "e32", leave_request_id: "lv-14", kind: "live_birth", expected_delivery: addDays(TODAY_LOCAL, 20), actual_delivery: null,
  msc_basis: 20000, notified_sss_on: addDays(TODAY_LOCAL, -17), advanced_on: null, advance_amount: null, claim_filed_on: null, reimbursed_on: null, reimbursed_amount: null,
  differential_exempt: false, note: null, created_at: at(addDays(TODAY_LOCAL, -19), "11:00"),
}];

const leave_adjustments: LeaveAdjustment[] = [
  { id: "la-1", employee_id: "e10", leave_type_id: "lt-vl", year: 2026, days: 2, note: "Five-year service award" },
  { id: "la-2", employee_id: "e13", leave_type_id: "lt-vl", year: 2025, days: 3, note: "Unused 2025 balance at go-live" },
];

// Year-to-date payroll before the company went live on PinoyHRIS on Nov 1, 2026 (from the previous payroll provider).
const payroll_openings: PayrollOpening[] = compensation.filter((c) => c.employee_id !== "e34" && c.employee_id !== "e37").map((c) => {
  const e = employees.find((x) => x.id === c.employee_id)!;
  const monthly = c.pay_basis === "monthly" ? c.rate : c.rate * 4 * 22;
  const k = monthlyContributions(monthly);
  const mandatory = (k.sssEe + k.phEe + k.pagEe) * 10;
  const basic = monthly * 10;
  const taxable = basic - mandatory;
  const tax = withholdingSemiMonthly(taxable / 20) * 20;
  return {
    employee_id: e.id, year: 2026, through_date: "2026-10-31", taxable_compensation: Math.round(taxable * 100) / 100,
    tax_withheld: Math.round(tax * 100) / 100, non_taxable_benefits: e.id === "e19" ? 42500 : 0, mandatory_contributions: Math.round(mandatory * 100) / 100,
    basic_pay: basic, thirteenth_paid: 0,
  };
});

// ---- Published schedule --------------------------------------------------------------
// Operations has published the next three weeks for Client Operations. Accounts keep their own rest days:
// Bluefin Health works Sunday to Thursday, Kestrel Bank Tuesday to Saturday, Northwind Mobile weekdays.

const schedule_settings = { ...DEFAULT_SCHEDULE_SETTINGS };
const shift_assignments: ShiftAssignment[] = [];
for (const e of employees.filter((x) => x.department_id === "dep-ops" && x.client_id)) {
  const rest = restDaysOf(e);
  for (let i = 0; i < 21; i++) {
    const d = addDays(TODAY_LOCAL, i);
    // Ops can't schedule over approved leave, so those days were left alone.
    if (leave_requests.some((r) => r.employee_id === e.id && r.status === "approved" && r.start_date <= d && r.end_date >= d && r.filed_at < at(addDays(TODAY_LOCAL, -7), "09:00"))) continue;
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    shift_assignments.push({
      id: assignmentId(e.id, d), organization_id: ORG_ID, employee_id: e.id, work_date: d,
      shift_code_id: rest.includes(wd) ? null : e.shift_code_id, covers_employee_id: null, note: null,
      assigned_by: "e40", assigned_at: at(addDays(TODAY_LOCAL, -7), "15:00"),
    });
  }
}

// Rotations operations keeps for applying to a team over a few weeks.
const MORNING = "sc-ph-d0700", DAY = "sc-ph-d0900", NIGHT = "sc-ph-d2200";
const shift_patterns: ShiftPattern[] = [
  { id: "pat-5-2-mornings", organization_id: ORG_ID, name: "5 mornings, 2 off", days: [MORNING, MORNING, MORNING, MORNING, MORNING, null, null], created_by: "e40", created_at: at("2026-10-05", "10:00"), archived_at: null },
  { id: "pat-days-nights", organization_id: ORG_ID, name: "Week of days, week of nights", days: [DAY, DAY, DAY, DAY, DAY, null, null, NIGHT, NIGHT, NIGHT, NIGHT, NIGHT, null, null], created_by: "e40", created_at: at("2026-10-05", "10:20"), archived_at: null },
  { id: "pat-4-3", organization_id: ORG_ID, name: "4 nights, 3 off", days: [NIGHT, NIGHT, NIGHT, NIGHT, null, null, null], created_by: "e39", created_at: at("2026-08-12", "14:00"), archived_at: at("2026-10-01", "09:00") },
];

// Government numbers and bank accounts for the sample people (fictional). Two are left without them, so the
// filings page shows what's missing.
const MIDDLE = ["Santos", "Reyes", "Cruz", "Bautista", "Garcia", "Mendoza", "Torres", "Villanueva", "Ramos", "Aquino"];
const BANK_CYCLE = ["BDO", "BDO", "BPI", "MBTC", "BDO", "UBP"];
const employee_statutory: EmployeeStatutory[] = employees.filter((e) => !["e47", "e48"].includes(e.id)).map((e, i) => {
  const n = Number(e.id.slice(1));
  const d = (len: number, seed: number) => String((seed * 7919 + n * 104729) % 10 ** len).padStart(len, "0");
  return {
    employee_id: e.id, middle_name: MIDDLE[n % MIDDLE.length],
    sex: e.pronouns?.startsWith("she") ? "F" : e.pronouns?.startsWith("he") ? "M" : null,
    tin: `4${d(8, 11)}`, sss_no: `34${d(8, 13)}`, philhealth_no: `12${d(10, 17)}`, pagibig_mid: `1211${d(8, 19)}`,
    bank_code: BANK_CYCLE[i % BANK_CYCLE.length], bank_account_no: `00${d(10, 23)}`, bank_account_name: null,
  };
});

const employer_registration: EmployerRegistration = {
  registered_name: "Halden Technologies, Inc.", tin: "009321457", branch_code: "0000", rdo_code: "050",
  address: "28F One Ayala East Tower, Ayala Avenue, Makati City", zip_code: "1226",
  sss_employer_no: "0398765432", philhealth_employer_no: "200012345678", pagibig_employer_no: "201234567890",
  payroll_bank: "BDO", payroll_account_no: "0012345678901", signatory_name: "Marisol Dela Cruz", signatory_title: "VP of People",
  line_of_business: "Software development and IT services", contact_phone: "(02) 8123 4567",
};

export const seed: Database = {
  organization: {
    id: ORG_ID, name: "Halden", legal_name: "Halden Technologies, Inc.", tin: "009-321-457-000", billing_email: "finance@halden.co", plan: "plus", next_plan: null,
    status: "active", trial_ends_on: "2025-02-04", cancelled_on: null, sso_provider: "google", saml_metadata_url: null, sso_idp_id: null, sso_required: false, created_at: "2025-01-05T09:00:00+08:00",
  },
  sso_domains: [{ id: "ssod-halden", organization_id: ORG_ID, domain: "halden.co", token: "7f3a9c2e5b81", verified_at: "2025-01-06T10:12:00+08:00", added_by: "e04", added_at: "2025-01-06T09:40:00+08:00" }],
  invoices: [],
  announcements: [],
  announcement_receipts: [],
  departments,
  locations,
  employees,
  employment_events,
  employee_documents,
  document_types,
  onboarding_template_tasks,
  onboarding_cases,
  onboarding_tasks,
  shift_codes,
  time_records: [...buildTimeRecords(SEED_NOW), ...correctionRecords],
  compensation,
  holidays,
  overtime_requests,
  correction_requests,
  extra_time_reviews: [],
  payroll_periods,
  payslips: [],
  payroll_settings,
  employee_payroll_settings,
  pay_items,
  pay_item_types,
  leave_types,
  leave_requests,
  leave_adjustments,
  payroll_openings,
  clients,
  shift_assignments,
  schedule_settings,
  approval_settings: { ...DEFAULT_APPROVAL_SETTINGS },
  notifications: [] as AppNotification[],
  loans,
  loan_payments,
  loan_settings: { ...DEFAULT_LOAN_SETTINGS },
  employee_statutory,
  employer_registration,
  maternity_claims,
  shift_patterns,
  timekeeping_settings: { ...DEFAULT_TIMEKEEPING, face_match: "on" as const },
  offense_types: DEFAULT_OFFENSE_TYPES.map((t) => ({ ...t, organization_id: ORG_ID })),
  disciplinary_cases: [],
  competencies: DEFAULT_COMPETENCIES.map((c) => ({ ...c, organization_id: ORG_ID })),
  review_cycles: [],
  goals: [],
  performance_reviews: [],
  job_openings: [],
  candidates: [],
  applications: [],
  interviews: [],
  hmo_plans: [],
  hmo_enrollments: [],
  dependents: [],
  claim_types: [],
  claims: [],
  resignations: [],
  offboarding_cases: [],
  clearance_items: [],
  assets: [],
  coe_requests: [],
  audit_log: [],
};

// Notifications that would have gone out: Paul's sick leave approved this morning, Liza's emergency leave filed today.
{
  let n = 0;
  const id = (p: string) => `${p}-seed-${++n}`;
  const lv10 = leave_requests.find((r) => r.id === "lv-10")!;
  const lv13 = leave_requests.find((r) => r.id === "lv-13")!;
  seed.notifications = [
    ...leaveNotifications(seed, lv13, "filed", TODAY_LOCAL, lv13.filed_at, id, null),
    ...leaveNotifications(seed, lv10, "approved", TODAY_LOCAL, lv10.decided_at!, id, lv10.decided_by),
  ];
}

// This morning's 201 file alerts: expiring and expired documents, and HR's weekly summary.
{
  let n = 0;
  seed.notifications = [...documentNotifications(seed, TODAY_LOCAL, at(TODAY_LOCAL, "06:00"), (p) => `${p}-doc-${++n}`, ORG_ID), ...seed.notifications];
}

// Discipline cases (docs/discipline.md), each at a different step. Built in order, so earlier offenses count toward later ones.
{
  const mk = (id: string, employee_id: string, offense_type_id: string, incident_date: string, reporter: string, reportedAt: string, description: string, witnesses: string | null = null) => {
    const c = buildCase({ employee_id, offense_type_id, incident_date, description, witnesses }, reporter, id, ORG_ID, reportedAt);
    seed.disciplinary_cases.push(c);
    return c;
  };
  const put = (c: DisciplinaryCase) => { seed.disciplinary_cases = seed.disciplinary_cases.map((x) => (x.id === c.id ? c : x)); return c; };
  const nte = (c: DisciplinaryCase, iso: string, due: string, text: string) => put(issuedNte(seed, c, "e10", { nte_text: text, explanation_due: due }, iso));
  const explain = (c: DisciplinaryCase, iso: string, text: string, hearing = false) => put(explainedCase(c, c.employee_id, { explanation: text, hearing_requested: hearing }, iso));
  const decide = (c: DisciplinaryCase, iso: string, input: Parameters<typeof decidedCase>[3]) => put(decidedCase(seed, c, "e10", input, iso).case);
  let n = 0;
  const nid = () => `ntf-case-${++n}`;
  const notes: AppNotification[] = [];

  // Kristine: a written warning in May for sleeping on duty, then a 3-day suspension this cutoff for the second time.
  let c = mk("case-e42-1", "e42", "of-sleep", "2026-05-14", "e41", at("2026-05-14", "23:10"), "Found asleep at her station for about 20 minutes during the 9 PM to 6 AM shift, with two customers in queue.", "Angelica Santiago (team lead)");
  c = nte(c, at("2026-05-15", "10:00"), "2026-05-20", "On May 14, 2026 at about 11 PM you were found asleep at your workstation for about 20 minutes while customers waited in queue. This breaks rule A-3, sleeping on duty.");
  c = explain(c, at("2026-05-18", "14:00"), "I had a fever and took medicine before my shift. I should have asked to go home. It won't happen again.");
  decide(c, at("2026-05-22", "11:00"), { finding: "liable", penalty: { action: "written_warning", days: null }, reasons: "The team lead saw it and she admits it. The fever explains it but she didn't report being unwell. First offense: written warning." });
  c = mk("case-e42-2", "e42", "of-sleep", "2026-11-06", "e41", at("2026-11-06", "02:30"), "Asleep at her station from about 2:05 to 2:25 AM. Calls were routed to her and went unanswered.", "Angelica Santiago (team lead); call logs");
  c = nte(c, at("2026-11-07", "10:00"), "2026-11-12", "On November 6, 2026, from about 2:05 to 2:25 AM, you were asleep at your workstation and 3 calls routed to you went unanswered. This breaks rule A-3, sleeping on duty, a second time after the written warning of May 22, 2026.");
  c = explain(c, at("2026-11-11", "16:00"), "I had worked a double shift the day before to cover for a teammate. I know it is no excuse.");
  c = decide(c, at("2026-11-14", "15:00"), { finding: "liable", penalty: { action: "suspension", days: 3 }, suspension_start: "2026-11-18", reasons: "The call logs and the team lead's account show it. Her explanation was considered: the double shift was approved but doesn't excuse it. Second offense within 12 months: 3-day suspension, as the code of conduct sets." });
  notes.push(decisionNotice(seed, c, c.decided_at!, nid(), ORG_ID));

  // Paul: a written warning in September for tardiness; a new report this week, not yet acted on.
  c = mk("case-e43-1", "e43", "of-tardy", "2026-08-29", "e41", at("2026-09-01", "09:00"), "Late 6 times in August, from 8 to 31 minutes.");
  c = nte(c, at("2026-09-02", "10:00"), "2026-09-08", "In August 2026 you were late 6 times (Aug 4, 7, 12, 19, 26 and 29), from 8 to 31 minutes. This breaks rule A-1, habitual tardiness.");
  c = explain(c, at("2026-09-05", "12:00"), "The bus route changed in August. I now leave 45 minutes earlier.");
  decide(c, at("2026-09-12", "10:00"), { finding: "liable", penalty: { action: "written_warning", days: null }, reasons: "The time records show it and he doesn't dispute it. First offense: written warning." });
  mk("case-e43-2", "e43", "of-tardy", "2026-11-24", "e41", at("2026-11-25", "18:00"), "Late 7 times between Nov 3 and Nov 24, from 6 to 25 minutes, after a verbal reminder on Nov 10.");

  // Noel: absent without leave on Nov 19 and 20. Notice issued; his explanation is due Sunday.
  c = mk("case-e48-1", "e48", "of-awol", "2026-11-19", "e45", at("2026-11-21", "09:00"), "Didn't report for his shifts on Nov 19 and 20 and didn't answer calls or messages. Came back on Nov 23.");
  c = nte(c, at("2026-11-24", "10:00"), "2026-11-29", "You did not report for your scheduled shifts on November 19 and 20, 2026, without approved leave or notice to your team lead. This breaks rule A-2, absence without leave.");
  notes.push(nteNotice(seed, c, c.nte_issued_at!, nid(), ORG_ID));

  // Liza: refused an assigned shift. She explained and asked for a hearing, set for Wednesday.
  c = mk("case-e47-1", "e47", "of-insubordination", "2026-11-13", "e41", at("2026-11-13", "20:00"), "Refused to take the Northwind Mobile queue when it was short-staffed, after being asked twice, and logged off for 2 hours.", "Angelica Santiago; Jerome Tolentino (workforce)");
  c = nte(c, at("2026-11-16", "10:00"), "2026-11-21", "On November 13, 2026, you were asked twice by your team lead to move to the Northwind Mobile queue and refused, then logged off for about 2 hours. This breaks rule B-2, refusing a lawful order.");
  c = explain(c, at("2026-11-20", "11:00"), "I was not trained on Northwind Mobile and was afraid of mishandling customer accounts. I logged off to take a break because I was upset. I would like a hearing to explain.", true);
  notes.push(explainedNotice(seed, c, c.explained_at!, nid(), ORG_ID));
  c = put(heardCase(c, { hearing_at: at("2026-12-02", "10:00"), hearing_place: "Meeting room 3, Makati office" }));
  notes.push(hearingNotice(seed, c, at("2026-11-23", "09:00"), nid(), ORG_ID));

  // Cherry Mae: explained, no hearing asked for. Ready for a decision.
  c = mk("case-e46-1", "e46", "of-discourtesy", "2026-11-10", "e45", at("2026-11-10", "17:00"), "Told a Kestrel Bank customer on a recorded call to \"read the app instructions instead of wasting my time\".", "Call recording KB-20261110-4471");
  c = nte(c, at("2026-11-12", "10:00"), "2026-11-17", "On a recorded call on November 10, 2026, you told a customer to \"read the app instructions instead of wasting my time\". This breaks rule B-1, discourtesy to customers.");
  explain(c, at("2026-11-16", "15:00"), "The customer had called four times and shouted at me. I lost my patience. I apologize.");

  // Joanna: shared screenshots of patient records; preventively suspended while the case runs. Heard on Thursday.
  c = mk("case-e44-1", "e44", "of-dataleak", "2026-11-18", "e45", at("2026-11-19", "10:00"), "Sent screenshots of 3 Bluefin Health patient records to a personal Gmail address. Flagged by the client's data loss prevention tool.", "Bluefin Health DLP report BH-2211");
  c = nte(c, at("2026-11-20", "09:00"), "2026-11-25", "On November 18, 2026, screenshots of 3 patient records were sent from your work account to a personal email address. This breaks rule C-3, sharing customer or personal data without authority, and the Data Privacy Act.");
  c = put(preventiveCase(c, { start: "2026-11-20", days: 30, reason: "She has access to patient health records, the subject of the case. Access is suspended while the client investigates." }));
  c = explain(c, at("2026-11-24", "16:00"), "I sent them to myself to finish a case summary at home because the queue was long. I deleted them. I did not share them with anyone else.", true);
  notes.push(explainedNotice(seed, c, c.explained_at!, nid(), ORG_ID));
  put(heardCase(c, { hearing_at: at("2026-11-26", "14:00"), held: true, notes: "Present: Joanna Lopez, Leah Santos (HR), Ramon Villareal (team lead). Joanna confirmed sending the screenshots and showed they were deleted from her Gmail. Bluefin Health asked to be told of the outcome." }));

  // Carlo: a report that turned out to be a misunderstanding.
  c = mk("case-e13-1", "e13", "of-discourtesy", "2026-10-02", "e06", at("2026-10-05", "10:00"), "Raised his voice at a QA engineer during standup about a reopened ticket.");
  put(droppedCase(c, "Talked it through with both of them: a misunderstanding about the ticket. No notice needed.", at("2026-10-12", "11:00")));

  seed.notifications = [...seed.notifications, ...notes];
  // No time records on suspended days or the days Noel was absent.
  const off = (eid: string, from: string, to: string) => (r: TimeRecord) => !(r.employee_id === eid && r.work_date >= from && r.work_date <= to);
  const e42 = seed.disciplinary_cases.find((x) => x.id === "case-e42-2")!;
  seed.time_records = seed.time_records.filter(off("e42", e42.suspension_start!, e42.suspension_end!)).filter(off("e44", "2026-11-20", "2026-12-31")).filter(off("e48", "2026-11-19", "2026-11-20"));
}

// Performance (docs/performance.md): a closed mid-year check-in, the 2026 annual review just launched, goals, and probation evaluations.
{
  let n = 0;
  const nid = (p: string) => () => `${p}-${++n}`;
  const score = (key: string) => { let h = 7; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 1000; return h < 80 ? 2 : h < 560 ? 3 : h < 900 ? 4 : 5; };
  const rate = (r: PerformanceReview, salt: string) => {
    const ids = [...seed.competencies.filter((c) => c.kind === (r.kind === "cycle" ? "core" : "probation")).map((c) => c.id), ...seed.goals.filter((g) => g.employee_id === r.employee_id && g.cycle_id === r.cycle_id).map((g) => g.id)];
    return Object.fromEntries(ids.map((id) => [id, score(`${r.employee_id}${id}${salt}`)]));
  };
  const mid: ReviewCycle = { id: "cyc-2026-mid", organization_id: ORG_ID, name: "2026 mid-year check-in", period_start: "2026-01-01", period_end: "2026-06-30", self_due: "2026-07-10", manager_due: "2026-07-24", goal_weight: 0, status: "closed", launched_at: at("2026-06-29", "09:00"), closed_at: at("2026-08-03", "09:00") };
  const annual: ReviewCycle = { id: "cyc-2026", organization_id: ORG_ID, name: "2026 annual review", period_start: "2026-01-01", period_end: "2026-12-31", self_due: "2026-12-11", manager_due: "2026-12-18", goal_weight: 60, status: "open", launched_at: at("2026-11-23", "09:00"), closed_at: null };
  seed.review_cycles = [mid, annual];

  // Mid-year: everyone reviewed, shared and acknowledged.
  const midReviews = launchReviews(seed, mid, "2026-06-29", mid.launched_at!, nid("rv-mid"), ORG_ID).map((r) => {
    let x = selfReviewed(r, { ratings: rate(r, "s"), comment: "Steady first half. I want to get faster on the harder tickets." }, at("2026-07-08", "17:00"));
    x = managerReviewed(seed, x, { ratings: rate(r, "m"), strengths: "Dependable and easy to work with. Customers and teammates trust them.", improvements: "Take on one stretch project in the second half." }, at("2026-07-20", "15:00"));
    return { ...x, status: "acknowledged" as const, shared_at: at("2026-07-22", "10:00"), acknowledged_at: at("2026-07-23", "09:00") };
  });

  // Goals for the year, for a few people.
  const G = (id: string, employee_id: string, title: string, weight: number, progress: number, due: string | null = "2026-12-31", by = employees.find((e) => e.id === employee_id)!.manager_id!): Goal => ({
    id, organization_id: ORG_ID, employee_id, cycle_id: annual.id, title, description: null, weight, due_date: due, progress, status: progress === 100 ? "done" : "active", created_by: by, created_at: at("2026-01-15", "10:00"),
  });
  seed.goals = [
    G("goal-e16-1", "e16", "Ship the new payslip PDF export", 40, 100, "2026-09-30"),
    G("goal-e16-2", "e16", "Cut p95 API latency to under 300 ms", 40, 70),
    G("goal-e16-3", "e16", "Mentor one new engineer through onboarding", 20, 100, "2026-06-30", "e16"),
    G("goal-e42-1", "e42", "Keep CSAT at 90% or higher", 50, 90),
    G("goal-e42-2", "e42", "Average handle time under 6 minutes", 30, 80),
    G("goal-e42-3", "e42", "Pass the Northwind product certification", 20, 100, "2026-08-31", "e42"),
    G("goal-e43-1", "e43", "Keep CSAT at 90% or higher", 50, 75),
    G("goal-e43-2", "e43", "Schedule adherence of 95%", 50, 60),
    G("goal-e13-1", "e13", "Own the time records service end to end", 60, 100),
    G("goal-e13-2", "e13", "Write the runbook for the payroll close", 40, 100, "2026-10-31"),
  ];

  // Annual: launched on Monday. Some self reviews are in; one review is already shared.
  const annualReviews = launchReviews(seed, annual, TODAY_LOCAL, annual.launched_at!, nid("rv-2026"), ORG_ID).map((r) => {
    if (!["e16", "e42", "e43", "e13", "e12", "e46"].includes(r.employee_id)) return r;
    let x = selfReviewed(r, { ratings: rate(r, "s2"), comment: "Hit most of what I set out to do. Next year I want to lead something end to end." }, at("2026-11-25", "16:00"));
    if (r.employee_id === "e13" || r.employee_id === "e12") {
      x = managerReviewed({ ...seed, review_cycles: [mid, annual] }, x, { ratings: rate(r, "m2"), strengths: "Owned the time records service and made the payroll close predictable.", improvements: "Bring others along: write more of it down and pair more." }, at("2026-11-26", "14:00"));
      if (r.employee_id === "e13") x = { ...x, status: "shared", shared_at: at("2026-11-26", "16:00") };
    }
    return x;
  });

  // Bianca is on probation until Dec 11. Mid-probation went fine; the final evaluation is due and not done.
  const e53 = employees.find((e) => e.id === "e53")!;
  let m = probationReview(seed, e53, "probation_mid", "rv-e53-mid", ORG_ID, at("2026-09-08", "09:00"));
  m = managerReviewed(seed, m, { ratings: { "ps-attendance": 4, "ps-quality": 3, "ps-targets": 3, "ps-policies": 4, "ps-training": 4 }, strengths: "Never late, and customers like her. Finished the Northwind training a week early.", improvements: "Quality score is 86%, just over the line. Work on account verification steps.", recommendation: "regularize" }, at("2026-09-11", "15:00"));
  m = { ...m, status: "acknowledged", shared_at: at("2026-09-11", "16:00"), acknowledged_at: at("2026-09-12", "09:00"), employee_comment: "Thanks. I'll ask Kristine to review my calls." };
  const f = probationReview(seed, e53, "probation_final", "rv-e53-final", ORG_ID, at("2026-11-20", "09:00"));
  seed.performance_reviews = [...midReviews, ...annualReviews, m, f];
}

// Recruitment (docs/recruitment.md): agent hiring for Northwind Mobile, an engineering role that hired Diego, a request waiting
// for approval, and last year's batch whose rejected applicants are past the retention period.
{
  const hr = { id: "e10", role: "hr" as const };
  const opening = (id: string, input: Parameters<typeof buildOpening>[0], by: { id: string; role: AppRole }, iso: string, patch: Partial<JobOpening> = {}) => {
    const o = { ...buildOpening(input, by, id, ORG_ID, iso), ...patch };
    seed.job_openings.push(o);
    return o;
  };
  opening("op-csr-nw", { title: "Customer Service Representative, Northwind Mobile", department_id: "dep-ops", location_id: "loc-mnl", client_id: "cl-northwind", hiring_manager_id: "e41", headcount: 3, employment_type: "full_time", salary_min: 20000, salary_max: 24000, target_start: "2027-01-05", description: "Answer calls and chats from Northwind Mobile subscribers about billing, plans and devices. Night shift, 10 PM to 7 AM, in Makati. You need clear spoken and written English, patience, and comfort with a ticketing tool. BPO experience helps but isn't required: we train for three weeks." }, hr, at("2026-10-20", "09:00"));
  opening("op-swe", { title: "Software Engineer, Platform", department_id: "dep-eng", location_id: "loc-mnl", client_id: null, hiring_manager_id: "e06", headcount: 2, employment_type: "full_time", salary_min: 70000, salary_max: 95000, target_start: "2026-12-01", description: "Build and run the services behind time, payroll and scheduling. TypeScript, Postgres and a bit of infrastructure. Two or more years building production web services; you've been on call or want to learn." }, hr, at("2026-09-01", "09:00"));
  opening("op-pss-ceb", { title: "Patient Support Representative, Bluefin Health", department_id: "dep-ops", location_id: "loc-ceb", client_id: "cl-bluefin", hiring_manager_id: "e45", headcount: 2, employment_type: "full_time", salary_min: 18000, salary_max: 22000, target_start: "2027-01-18", description: "Help Bluefin Health members book appointments, understand claims and reach their care team. Day shift in Cebu. Handles health information, so you'll complete privacy training before going live." }, { id: "e45", role: "employee" }, at("2026-11-25", "14:00"));
  opening("op-csr-2025", { title: "Customer Service Representative", department_id: "dep-ops", location_id: "loc-mnl", client_id: "cl-northwind", hiring_manager_id: "e41", headcount: 5, employment_type: "full_time", salary_min: 19000, salary_max: 22000, target_start: "2025-09-01", description: "The 2025 Northwind Mobile batch. Night shift, Makati. Clear English and a calm phone manner." }, hr, at("2025-07-01", "09:00"), { status: "closed", closed_at: at("2025-09-30", "09:00") });

  let k = 0;
  const add = (opening_id: string, first: string, last: string, source: Candidate["source"], iso: string, extra: Partial<Parameters<typeof buildApplication>[2]> = {}) => {
    const n = ++k;
    const r = buildApplication(seed, opening_id, { first_name: first, last_name: last, email: `${first.toLowerCase()}.${last.toLowerCase().replace(/ /g, "")}@mail.example`, phone: `0917 555 ${String(1000 + n * 37).slice(-4)}`, source, resume_name: `${first} ${last} resume.pdf`, ...extra }, source === "referral" ? null : "e10", { candidate: `cand-${n}`, application: `app-${n}` }, ORG_ID, iso);
    seed.candidates.push(r.candidate);
    seed.applications.push(r.application);
    return r.application;
  };
  const put = (a: Application) => { seed.applications = seed.applications.map((x) => (x.id === a.id ? a : x)); return a; };
  const move = (a: Application, stage: Application["stage"], iso: string, note: string | null = null, by = "e10") => put(movedApplication(a, { stage, note }, by, iso));
  let iv = 0;
  const interview = (a: Application, kind: Interview["kind"], iso: string, who: string, fb?: { rating: number; recommendation: Interview["recommendation"]; notes: string }, place = "Video call") => {
    const i = { ...buildInterview(a, { kind, at: iso, place, interviewer_id: who }, `iv-${++iv}`, ORG_ID), ...(fb ? { ...fb, submitted_at: iso.replace(/T\d\d/, (m) => `T${String(Math.min(23, +m.slice(1) + 2)).padStart(2, "0")}`) } : {}) };
    seed.interviews.push(i);
    return i;
  };

  // Northwind Mobile agents.
  add("op-csr-nw", "Mika", "Aguilar", "career_site", at("2026-11-25", "21:00"));
  add("op-csr-nw", "Joel", "Ramirez", "referral", at("2026-11-26", "08:00"), { referred_by: "e42", notes: "Worked with Kristine at a previous account. Strong on billing calls." });
  let a = add("op-csr-nw", "Trisha", "Lacson", "job_board", at("2026-11-18", "10:00"));
  move(a, "screening", at("2026-11-20", "10:00"));
  a = add("op-csr-nw", "Kevin", "Soriano", "walk_in", at("2026-11-19", "13:00"));
  move(a, "screening", at("2026-11-21", "15:00"));
  a = add("op-csr-nw", "Hazel", "Dimaculangan", "job_board", at("2026-11-03", "09:00"));
  move(a, "screening", at("2026-11-05", "10:00")); a = move(a, "interview", at("2026-11-10", "10:00"));
  interview(a, "phone", at("2026-11-12", "14:00"), "e41", { rating: 4, recommendation: "yes", notes: "Clear English, calm when I played an angry customer. Available for nights." }, "Phone");
  interview(a, "final", at("2026-11-26", "15:00"), "e41", undefined, "Meeting room 2, Makati office");
  a = add("op-csr-nw", "Ronald", "Javier", "career_site", at("2026-11-02", "12:00"));
  move(a, "screening", at("2026-11-04", "10:00")); a = move(a, "interview", at("2026-11-07", "10:00"));
  interview(a, "phone", at("2026-11-10", "11:00"), "e41", { rating: 3, recommendation: "yes", notes: "Good attitude, a little slow on the system navigation test. Worth the skills test." }, "Phone");
  interview(a, "skills", at("2026-12-01", "09:00"), "e40", undefined, "Training room, Makati office");
  a = add("op-csr-nw", "Camille", "Domingo", "referral", at("2026-10-28", "09:00"), { referred_by: "e43" });
  move(a, "screening", at("2026-10-30", "10:00")); a = move(a, "interview", at("2026-11-03", "10:00"));
  interview(a, "phone", at("2026-11-05", "10:00"), "e41", { rating: 5, recommendation: "strong_yes", notes: "Two years on a telco account. Handled the retention scenario better than most of our agents." }, "Phone");
  interview(a, "final", at("2026-11-18", "16:00"), "e39", { rating: 4, recommendation: "yes", notes: "Wants to grow into a QA role. Good fit for nights." }, "Meeting room 2, Makati office");
  a = put(offeredApplication(a, { salary: 22000, start_date: "2027-01-05", expires: "2026-12-01" }, "e10", at("2026-11-24", "11:00")));
  a = add("op-csr-nw", "Marvin", "Abad", "job_board", at("2026-10-29", "10:00"));
  move(a, "screening", at("2026-10-31", "10:00")); move(seed.applications.find((x) => x.id === a.id)!, "rejected", at("2026-11-10", "10:00"), "Didn't pass the English assessment.");
  a = add("op-csr-nw", "Jenny", "Caballero", "career_site", at("2026-10-25", "10:00"));
  move(a, "screening", at("2026-10-27", "10:00")); move(seed.applications.find((x) => x.id === a.id)!, "withdrawn", at("2026-11-02", "10:00"), "Took a day-shift job closer to home.");

  // Platform engineers: Diego was hired and starts Monday; one more in the panel stage.
  a = add("op-swe", "Diego", "Salazar", "job_board", at("2026-09-08", "10:00"));
  move(a, "screening", at("2026-09-10", "10:00")); a = move(a, "interview", at("2026-09-15", "10:00"));
  interview(a, "skills", at("2026-09-22", "14:00"), "e12", { rating: 4, recommendation: "yes", notes: "Clean solution to the take-home, good tests. Talked through trade-offs clearly." });
  interview(a, "panel", at("2026-10-01", "10:00"), "e06", { rating: 4, recommendation: "strong_yes", notes: "Strong on Postgres; has been on call before. Team liked him." });
  a = put(offeredApplication(a, { salary: 72000, start_date: "2026-12-01", expires: "2026-10-15" }, "e10", at("2026-10-05", "11:00")));
  a = put(respondedApplication(a, true, "e10", at("2026-10-08", "16:00")));
  put(hiredApplication(a, "e34", "e10", at("2026-10-09", "10:00")));
  a = add("op-swe", "Ria", "Mercado", "agency", at("2026-10-20", "10:00"));
  move(a, "screening", at("2026-10-22", "10:00")); a = move(a, "interview", at("2026-10-28", "10:00"));
  interview(a, "skills", at("2026-11-06", "14:00"), "e12", { rating: 4, recommendation: "yes", notes: "Solid take-home. Less infrastructure experience, keen to learn it." });
  interview(a, "panel", at("2026-12-01", "10:00"), "e06", undefined);
  a = add("op-swe", "Jun", "Dela Rosa", "career_site", at("2026-11-20", "10:00"));
  move(a, "screening", at("2026-11-23", "10:00"));
  a = add("op-swe", "Alyssa", "Ocampo", "job_board", at("2026-09-20", "10:00"));
  move(a, "screening", at("2026-09-22", "10:00")); move(seed.applications.find((x) => x.id === a.id)!, "rejected", at("2026-10-10", "10:00"), "Needs more backend experience for this level.");

  // Last year's batch: two applicants not hired. One agreed to be kept on file; the other is past retention.
  a = add("op-csr-2025", "Ella", "Fajardo", "job_board", at("2025-07-10", "10:00"));
  move(a, "rejected", at("2025-08-15", "10:00"), "Not available for night shifts.");
  a = add("op-csr-2025", "Ian", "Magno", "walk_in", at("2025-07-12", "10:00"), { consent_future: true });
  move(a, "rejected", at("2025-08-15", "10:00"), "Batch was full. Keep for the next one.");
}

// Benefits: two HMO plans, most regular Philippine staff enrolled, some dependents, and this month's claims.
{
  const plan = (id: string, provider: string, name: string, room: HmoPlan["room"], annual_limit: number, premium: number, free_dependents: number) =>
    seed.hmo_plans.push({ id, organization_id: ORG_ID, provider, name, room, annual_limit, premium, free_dependents, eligibility: "regular", active: true });
  plan("hmo-std", "Maxicare", "Gold", "semi_private", 150000, 1250, 1);
  plan("hmo-lead", "Intellicare", "Platinum", "private", 300000, 2100, 2);

  const dep = (id: string, employee_id: string, first_name: string, last_name: string, relationship: Dependent["relationship"], birth_date: string, proof: string, status: Dependent["status"] = "approved", filed = "2026-01-05") =>
    seed.dependents.push({ id, organization_id: ORG_ID, employee_id, first_name, last_name, relationship, birth_date, proof, status, note: null, filed_at: at(filed, "10:00"), decided_by: status === "approved" ? "e10" : null, decided_at: status === "approved" ? at(filed, "15:00") : null });
  dep("dep-e16-1", "e16", "Clara", "Ramos", "spouse", "1994-09-12", "Marriage certificate (PSA)");
  dep("dep-e16-2", "e16", "Lucas", "Ramos", "child", "2021-03-03", "Birth certificate (PSA)");
  dep("dep-e42-1", "e42", "Lorna", "Dizon", "parent", "1968-04-02", "Kristine's birth certificate (PSA)");
  dep("dep-e41-1", "e41", "Marco", "Santiago", "sibling", "2006-01-15", "Birth certificates (PSA)");
  dep("dep-e19-1", "e19", "Sofia", "Navarro", "child", "2019-07-21", "Birth certificate (PSA)");
  dep("dep-e43-1", "e43", "Andrea", "Ignacio", "spouse", "1998-02-14", "Marriage certificate (PSA), uploaded Nov 25", "pending", "2026-11-25");

  const enroll = (employee_id: string, plan_id: string, dependent_ids: string[] = [], consent_ref: string | null = null, pay_item_id: string | null = null) =>
    seed.hmo_enrollments.push({ id: `hmo-${employee_id}`, organization_id: ORG_ID, employee_id, plan_id, start_date: "2026-01-01", end_date: null, dependent_ids, consent_ref, pay_item_id, created_by: "e10", created_at: at("2025-12-15", "10:00") });
  for (const id of ["e02", "e04", "e39"]) enroll(id, "hmo-lead");
  for (const id of ["e08", "e10", "e13", "e21", "e22", "e29", "e40", "e43", "e44", "e45", "e46", "e47", "e48"]) enroll(id, "hmo-std");
  enroll("e42", "hmo-std", ["dep-e42-1"]);
  enroll("e41", "hmo-std", ["dep-e41-1"]);
  enroll("e19", "hmo-std", ["dep-e19-1"]);
  // Miguel covers his wife and son: one past the free one, ₱1,250 a month from his pay, with his signed consent.
  enroll("e16", "hmo-std", ["dep-e16-1", "dep-e16-2"], "HMO dependent consent form, signed Jan 5, 2026", "pi-hmo-e16");
  seed.pay_items.push({ id: "pi-hmo-e16", type_id: null, employee_id: "e16", direction: "deduction", category: "insurance", de_minimis_kind: null, label: "HMO dependents, Maxicare", amount: 625, schedule: "every_cutoff", start_date: "2026-01-01", end_date: null, installments: null, authorization: "HMO dependent consent form, signed Jan 5, 2026", created_by: "e10", created_at: at("2026-01-05", "15:00") });

  const type = (id: string, name: string, description: string, limit_amount: number | null, limit_per: ClaimType["limit_per"], eligibility: ClaimType["eligibility"] = "everyone") =>
    seed.claim_types.push({ id, organization_id: ORG_ID, name, description, limit_amount, limit_per, receipt_required: true, file_within_days: 60, eligibility, active: true });
  type("ct-medical", "Medical reimbursement", "Consultations, tests and medicine the HMO doesn't cover.", 15000, "year");
  type("ct-transport", "Client visit transportation", "Taxi, ride-hailing and parking for visits to client sites.", 3000, "month");
  type("ct-internet", "Internet for remote work", "Your home internet plan, for people approved to work remotely.", 1500, "month", "regular");
  type("ct-training", "Training and certification", "Courses and exam fees agreed with your manager.", 20000, "year", "regular");

  let n = 0;
  const claim = (employee_id: string, type_id: string, expense_date: string, amount: number, description: string, filed: string, decision?: { by: string; at: string; status: "approved" | "rejected" | "cancelled"; amount?: number; note?: string; pay_start?: string }) => {
    const id = `clm-${++n}`;
    const t = seed.claim_types.find((x) => x.id === type_id)!;
    const approved = decision?.status === "approved";
    const pay_item_id = approved ? `pi-${id}` : null;
    seed.claims.push({
      id, organization_id: ORG_ID, employee_id, type_id, expense_date, amount, description, receipt_no: `OR-${String(48210 + n * 137)}`, receipt_name: `Receipt ${expense_date}.jpg`,
      status: decision?.status ?? "submitted", approved_amount: approved ? decision!.amount ?? amount : null, decision_note: decision?.note ?? null, filed_at: at(filed, "09:30"),
      decided_by: decision && decision.status !== "cancelled" ? decision.by : null, decided_at: decision ? at(decision.at, "14:00") : null, pay_item_id,
    });
    if (approved) seed.pay_items.push({ id: pay_item_id!, type_id: null, employee_id, direction: "earning", category: "reimbursement", de_minimis_kind: null, label: `${t.name} claim, ${expense_date}`, amount: decision!.amount ?? amount, schedule: "once", start_date: decision!.pay_start ?? decision!.at, end_date: null, installments: null, authorization: null, created_by: decision!.by, created_at: at(decision!.at, "14:00") });
  };
  claim("e43", "ct-medical", "2026-10-28", 2200, "Dermatology consultation and prescribed cream", "2026-10-30", { by: "e41", at: "2026-11-05", status: "approved" });
  claim("e19", "ct-internet", "2026-11-10", 1499, "PLDT Fiber, November bill", "2026-11-12", { by: "e08", at: "2026-11-18", status: "approved" });
  claim("e43", "ct-internet", "2026-11-08", 1799, "Converge plan with router rental, November", "2026-11-10", { by: "e41", at: "2026-11-18", status: "approved", amount: 1500, note: "Up to the monthly limit; the router rental isn't covered." });
  claim("e47", "ct-transport", "2026-11-14", 900, "Grab to Ortigas", "2026-11-16", { by: "e41", at: "2026-11-19", status: "rejected", note: "Not a client visit: Liza was on the floor that day. File it if it was for the Bluefin onsite." });
  claim("e16", "ct-training", "2026-11-02", 8500, "AWS Certified Developer exam", "2026-11-04", { by: "e16", at: "2026-11-06", status: "cancelled" });
  claim("e16", "ct-medical", "2026-11-21", 3450, "Lab tests and follow-up consult, not covered by Maxicare", "2026-11-24");
  claim("e42", "ct-transport", "2026-11-25", 1280, "Taxi to and from the Northwind office for the quarterly review", "2026-11-26");
}

// ---- Offboarding (docs/offboarding.md) ----
{
  const asset = (id: string, kind: Asset["kind"], name: string, serial: string | null, value: number, employee_id: string | null, issued_on: string | null, returned_on: string | null = null) =>
    seed.assets.push({ id, organization_id: ORG_ID, kind, name, serial, value, employee_id, issued_on, returned_on });
  asset("ast-mbp-01", "laptop", "MacBook Pro 14 (M3)", "C02XK1LQMD6T", 98000, "e13", "2023-02-06");
  asset("ast-id-e13", "id_card", "Company ID", "HLD-0013", 250, "e13", "2023-02-06");
  asset("ast-ac-e13", "access_card", "Makati office access card", "AC-MNL-0413", 500, "e13", "2023-02-06");
  asset("ast-mbp-02", "laptop", "MacBook Pro 14 (M3)", "C02XK2PRMD6T", 98000, "e16", "2023-07-17");
  asset("ast-tp-01", "laptop", "ThinkPad T14 Gen 4", "PF4N2K8Q", 62000, "e42", "2024-03-11");
  asset("ast-hs-01", "headset", "Jabra Evolve2 40", "JB-40-118237", 6500, "e42", "2024-03-11");
  asset("ast-tp-02", "laptop", "ThinkPad T14 Gen 4", "PF4N2K9X", 62000, "e47", "2025-02-03");
  asset("ast-hs-02", "headset", "Jabra Evolve2 40", "JB-40-120544", 6500, "e47", "2025-02-03");
  asset("ast-id-e47", "id_card", "Company ID", "HLD-0047", 250, "e47", "2025-02-03");
  asset("ast-ph-01", "phone", "iPhone 15", "F2LZK0QHN72J", 52000, "e10", "2024-10-01");
  asset("ast-tp-03", "laptop", "ThinkPad T14 Gen 4", "PF4N3A1C", 62000, null, null, "2026-07-15"); // back from Jomar, in stock
  asset("ast-hs-03", "headset", "Jabra Evolve2 40", "JB-40-099812", 6500, null, null);

  // Liza resigned on Nov 25 and asks to leave Dec 12, short of the 30 days.
  seed.resignations.push({ id: "rsg-e47", organization_id: ORG_ID, employee_id: "e47", letter_date: "2026-11-25", proposed_last_day: "2026-12-12", reason: "Moving to Davao with my family.", short_notice: true, status: "submitted", last_day: null, waiver_note: null, filed_at: at("2026-11-25", "18:20"), decided_by: null, decided_at: null });

  // Carlo resigned on Nov 9; accepted with Dec 9 as his last day. His team and HR are clearing him.
  seed.resignations.push({ id: "rsg-e13", organization_id: ORG_ID, employee_id: "e13", letter_date: "2026-11-09", proposed_last_day: "2026-12-09", reason: "Joining a startup.", short_notice: false, status: "accepted", last_day: "2026-12-09", waiver_note: null, filed_at: at("2026-11-09", "10:15"), decided_by: "e10", decided_at: at("2026-11-10", "09:30") });
  const e13 = seed.employees.find((e) => e.id === "e13")!;
  Object.assign(e13, { end_date: "2026-12-09", separation_reason: "resignation", separation_notice_date: "2026-11-09" });
  seed.employment_events.push({ id: "ev-e13-sep-2026-12-09", employee_id: "e13", effective_date: "2026-12-09", kind: "separated", job_title: e13.job_title, department_id: e13.department_id, note: null });
  const k13 = buildOffboardingCase(e13, "2026-12-09", "resignation", "rsg-e13", "obc-e13", ORG_ID, "e10", at("2026-11-10", "09:30"));
  seed.offboarding_cases.push(k13);
  let i = 0;
  const items13 = clearanceFor(seed, e13, k13.id, ORG_ID, () => `cli-e13-${++i}`);
  for (const it of items13) {
    if (it.title.startsWith("Turn over")) Object.assign(it, { done_at: at("2026-11-24", "16:00"), done_by: "e06", note: "Handed the payments retry service to Arjun. Runbook updated." });
    if (it.title === "Exit interview") Object.assign(it, { done_at: at("2026-11-26", "15:00"), done_by: "e10" });
  }
  k13.exit_interview = "Leaving for a startup role with more ownership. Liked the team and Priya's support; felt on-call was uneven across the platform team. Open to coming back.";
  seed.clearance_items.push(...items13);

  // Jomar left in July: cleared, paid and closed.
  const e51 = seed.employees.find((e) => e.id === "e51")!;
  const k51 = { ...buildOffboardingCase(e51, "2026-07-15", "resignation", null, "obc-e51", ORG_ID, "e10", at("2026-06-16", "10:00")), final_pay_released_on: "2026-08-07", final_pay_amount: 31862.4, form_2316_given_on: "2026-07-15", exit_interview: "Going back to school full time.", closed_at: at("2026-08-07", "16:00") };
  seed.offboarding_cases.push(k51);
  i = 0;
  const items51 = clearanceFor({ ...seed, assets: [] }, e51, k51.id, ORG_ID, () => `cli-e51-${++i}`).map((it) => ({ ...it, done_at: at("2026-07-15", "17:00"), done_by: it.owner === "manager" ? "e45" : it.owner === "admin" ? "e04" : "e10" }));
  items51.splice(items51.findIndex((x) => x.area === "finance"), 0, { ...items51[0], id: `cli-e51-${++i}`, area: "it", owner: "admin", title: "Return ThinkPad T14 Gen 4", asset_id: "ast-tp-03", sort: 99, done_by: "e04" });
  seed.clearance_items.push(...items51);

  // Certificates of employment: one issued, one due tomorrow, one for a former employee.
  const coe = (id: string, employee_id: string, purpose: string, include_pay: boolean, requested: string, by: string) =>
    seed.coe_requests.push({ id, organization_id: ORG_ID, employee_id, purpose, include_pay, requested_at: requested, requested_by: by, issued_at: null, issued_by: null, number: null, text: null });
  coe("coe-e42", "e42", "a Japan tourist visa application", true, at("2026-10-05", "11:00"), "e42");
  const r42 = seed.coe_requests[seed.coe_requests.length - 1];
  Object.assign(r42, { issued_at: at("2026-10-06", "14:00"), issued_by: "e10", number: "COE-2026-0001", text: coeText(seed, r42, "COE-2026-0001", "2026-10-06", seed.employees.find((e) => e.id === "e10")!) });
  coe("coe-e16", "e16", "a Pag-IBIG housing loan", true, at("2026-11-25", "09:40"), "e16");
  coe("coe-e49", "e49", "a new job", false, at("2026-11-27", "08:30"), "e10");
}

// ---- The company account: invoices and announcements (docs/saas.md) ----
{
  // Invoices for the last three months, all paid within their 15 days. Seats as the employee list stood then.
  let n = 0;
  for (const month of ["2026-08", "2026-09", "2026-10"]) {
    const inv = buildInvoice(seed, seed.organization, month, `inv-${month}`, `HLD-${month.replace("-", "")}-${String(++n).padStart(4, "0")}`)!;
    seed.invoices.push({ ...inv, number: `HLD-${month.replace("-", "")}-0001`, paid_on: addDays(inv.issued_on, 9) });
  }

  const ann = (id: string, title: string, body: string, publish: string, extra: Partial<Announcement> = {}) =>
    seed.announcements.push({ id, organization_id: ORG_ID, title, body, audience: { location_ids: [], department_ids: [], client_ids: [] }, pinned: false, requires_ack: false, publish_at: publish, expires_on: null, draft: false, created_by: "e10", created_at: publish, updated_at: publish, ...extra });
  ann("ann-13th", "13th month pay goes out on December 15",
    "Everyone who worked at least a month this year gets their 13th month pay with the December 15 payroll: one twelfth of the basic pay you earned in 2026. It's tax-free up to ₱90,000 together with your other bonuses. Your payslip shows the amount.",
    at("2026-11-20", "10:00"), { pinned: true });
  ann("ann-code-2026", "Updated code of conduct: please read and acknowledge",
    "We've updated the code of conduct. The changes: tardiness now counts per calendar month, the section on client data covers screenshots and personal phones, and the penalties for absence without leave are clearer. It takes effect December 1. Read it under My documents, then acknowledge here.",
    at("2026-11-24", "09:00"), { requires_ack: true, expires_on: "2026-12-31", created_by: "e04" });
  ann("ann-nw-floor", "Northwind floor moves to the 12th floor on December 6",
    "From the December 6 night shift, the Northwind Mobile team sits on the 12th floor. Your access cards are updated already. Lockers move on December 5; bring a bag for your things.",
    at("2026-11-26", "16:00"), { audience: { location_ids: ["loc-mnl"], department_ids: [], client_ids: ["cl-northwind"] }, created_by: "e39" });
  ann("ann-party", "Year-end party: save the date",
    "The year-end party is on December 19 at 6 PM, at the Makati office. Cebu joins at the same time at Ayala Center. Night-shift teams have the 20th off instead.",
    at("2026-12-01", "09:00"), { created_by: "e10" });
  ann("ann-draft-hmo", "HMO renewal for 2027", "Draft: the renewal terms from Maxicare and Intellicare, once finance signs off.", at("2026-11-27", "09:00"), { draft: true });

  // Who has read them so far.
  const live = seed.employees.filter((e) => e.status !== "offboarded");
  live.forEach((e, i) => { if (i % 4 !== 3) seed.announcement_receipts.push({ id: `ar-13th-${e.id}`, organization_id: ORG_ID, announcement_id: "ann-13th", employee_id: e.id, read_at: at("2026-11-21", "09:00"), acknowledged_at: null }); });
  live.forEach((e, i) => { if (i % 3 === 0 && e.id !== "e16") seed.announcement_receipts.push({ id: `ar-code-${e.id}`, organization_id: ORG_ID, announcement_id: "ann-code-2026", employee_id: e.id, read_at: at("2026-11-25", "10:00"), acknowledged_at: i % 2 ? null : at("2026-11-25", "10:05") }); });
}

// The previous period was finalized at its cutoff, which saved everyone's payslip.
{
  const prev = payroll_periods.find((p) => p.status !== "open")!;
  seed.payslips = issuePayslips(seed, prev, SEED_NOW, ORG_ID).map((x) => ({ ...x, issued_at: prev.finalized_at! }));
}

// What the log would show for the history above.
seed.audit_log = seedAuditLog(seed, ORG_ID);
