// Row types mirror supabase/migrations/0001_employee_management.sql (snake_case, nullable where the column is).
// When Supabase is wired up, replace these with `supabase gen types typescript` output.

export type EmploymentStatus = "active" | "onboarding" | "on_leave" | "offboarded";
export type EmploymentType = "full_time" | "part_time" | "contractor" | "intern";
// Labor Code Art. 295–296 [280–281]: regular, probationary, project, seasonal, casual; fixed-term per Brent School v. Zamora.
export type EmploymentStatusPH = "probationary" | "regular" | "project" | "seasonal" | "casual" | "fixed_term";
export type SeparationReason =
  | "resignation" | "end_of_contract" | "failed_probation" | "just_cause"
  | "redundancy" | "labor_saving" | "retrenchment" | "closure" | "closure_losses" | "disease" | "retirement" | "death";
export type PhRegion = "NCR" | "CAR" | "I" | "II" | "III" | "IV-A" | "IV-B" | "V" | "VI" | "VII" | "VIII" | "IX" | "X" | "XI" | "XII" | "XIII" | "BARMM";
export type OnboardingPhase = "before_start" | "first_day" | "first_week" | "first_90_days";
export type TaskOwnerRole = "people_team" | "it" | "manager" | "new_hire" | "buddy";
export type OnboardingStatus = "in_progress" | "completed" | "cancelled";
// operations: schedules shifts for everyone (workforce management in a BPO); no pay or HR records.
export type AppRole = "admin" | "hr" | "operations" | "executive" | "employee";
export type ShiftKind = "whole_day" | "half_day";
export type ShiftSource = "system_default" | "uploaded" | "manual";
export type TimeRecordKind = "clock_in" | "clock_out";
export type TimeRecordSource = "device" | "correction";
export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";
export type CorrectionKind = "missing_in" | "missing_out" | "wrong_in" | "wrong_out";
export type PayBasis = "monthly" | "hourly";
export type HolidayKind = "regular" | "special_non_working" | "special_working";
export type PayrollStatus = "open" | "finalized" | "paid";

export interface Department {
  id: string;
  organization_id: string;
  name: string;
  head_id: string | null;
}

/** A branch: an office or site people work from. "Remote" is a location too. */
export interface Location {
  id: string;
  organization_id: string;
  name: string;
  city: string | null;
  country_code: string | null;
  timezone: string;
  is_remote: boolean;
  ph_region: PhRegion | null; // for the regional minimum wage
  wage_category?: string | null; // which of the region's wage order categories applies; null: the highest (lib/regions.ts)
  /** The office's position, for checking where people record time. null: not set, so time isn't checked against it. */
  latitude?: number | null;
  longitude?: number | null;
  /** How far from the office a punch still counts as at the office. null: the company default. */
  geofence_radius_m?: number | null;
}

/** A client account people are assigned to (BPO). */
export interface Client {
  id: string;
  organization_id: string;
  name: string;
  code: string; // short label for the schedule, e.g. "NWM"
  industry: string | null;
  archived_at: string | null;
}

export interface Employee {
  id: string;
  organization_id: string;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  pronouns: string | null;
  work_email: string;
  phone: string | null;
  job_title: string;
  department_id: string | null;
  location_id: string | null; // branch
  client_id: string | null; // client account (BPO); null for staff not on an account
  manager_id: string | null;
  employment_type: EmploymentType;
  status: EmploymentStatus;
  start_date: string; // ISO date
  end_date: string | null;
  avatar_url: string | null;
  role: AppRole;
  shift_code_id: string | null;
  /** Field work, client sites, work from home: time can be recorded anywhere, so it isn't checked against the office. */
  punch_anywhere?: boolean;
  /** Face matching: when the person agreed to it, and the punch photo their later photos are compared with. */
  face_consent_at?: string | null;
  face_reference_path?: string | null;
  privacy_ack_at?: string | null; // when they acknowledged the company's privacy notice (RA 10173 Sec. 16)
  /** Default rest days when operations hasn't scheduled the day: 0 Sunday to 6 Saturday. null or missing: Saturday and Sunday. */
  rest_days?: number[] | null;
  // Philippine employment terms (null for people outside the Philippines)
  employment_status_ph: EmploymentStatusPH | null;
  probation_end_date: string | null; // 6 months (180 days) at most, unless an apprenticeship
  standards_given_on: string | null; // date the probation standards were given in writing (Art. 296)
  contract_end_date: string | null; // project, seasonal and fixed-term
  regularized_on: string | null;
  birth_date: string | null; // retirement pay eligibility (RA 7641)
  separation_reason: SeparationReason | null;
  separation_notice_date: string | null;
}

export interface ShiftCode {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  kind: ShiftKind;
  start_time: string; // "HH:MM", local wall clock
  end_time: string; // may be earlier than start_time for overnight shifts
  break_minutes: number;
  timezone: string;
  grace_minutes: number;
  source: ShiftSource;
  is_default: boolean;
  archived_at: string | null;
}

export interface TimeRecord {
  id: string;
  organization_id: string;
  employee_id: string;
  shift_code_id: string | null;
  kind: TimeRecordKind;
  recorded_at: string; // ISO timestamp, set by the server
  work_date: string;
  source: TimeRecordSource; // device = live capture; correction = approved correction request
  correction_request_id: string | null;
  // Required for device records (camera photo + GPS); null only for approved corrections.
  photo_path: string | null; // Storage key; the prototype stores a data URL here
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  device: string | null;
  /** Where the punch was against the office (lib/geofence.ts). Missing on older records. */
  geofence?: GeofenceStatus | null;
  /** When the photo was deleted at the end of its retention period (lib/privacy.ts). The record and position stay. */
  photo_purged_at?: string | null;
  distance_m?: number | null;
  /** The face check on the photo (lib/face.ts), and the similarity when a matcher compared it (0 to 100). */
  face?: FaceStatus | null;
  face_score?: number | null;
  /** A person's review of a flagged punch: fine, or a problem to follow up. */
  review?: "ok" | "problem" | null;
  review_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
}

export type GeofenceStatus = "inside" | "outside" | "weak_signal" | "anywhere" | "no_site";
export type FaceStatus = "match" | "mismatch" | "review" | "no_reference" | "no_consent" | "off";

/** Where and how time can be recorded (docs/geofence-and-face.md). One row per company. */
export interface TimekeepingSettings {
  /** off: not checked. flag: recorded and flagged for review. block: refused outside the office. */
  geofence_mode: "off" | "flag" | "block";
  default_radius_m: number;
  /** A GPS fix less accurate than this can't place the person, so the punch is flagged (never blocked). */
  max_accuracy_m: number;
  /** off: no face check. on: a face matcher compares each punch photo with the person's reference photo; people check the misses and any it couldn't compare. */
  face_match: "off" | "on";
  /** Similarity (0 to 100) at or above which the matcher counts it as the same person. */
  face_threshold: number;
  /** Days a time photo is kept before it's deleted (lib/privacy.ts). */
  photo_retention_days?: number;
}

export interface Compensation {
  id: string;
  employee_id: string;
  pay_basis: PayBasis;
  rate: number; // PHP per month (monthly) or per hour (hourly)
  is_managerial: boolean; // Labor Code Art. 82: no OT, night differential or holiday premium
  on_ph_payroll: boolean;
  effective_from: string;
}

export interface Holiday {
  id: string;
  date: string;
  name: string;
  kind: HolidayKind;
  /** The proclamation or ordinance that declared it, e.g. "Proclamation No. 1006, s. 2025". */
  legal_basis?: string | null;
  /** Branches it applies to (a local holiday declared for a city or province). null or missing: nationwide. */
  location_ids?: string[] | null;
}

export interface OvertimeRequest {
  id: string;
  employee_id: string;
  work_date: string;
  start_at: string; // ISO
  end_at: string; // ISO
  reason: string;
  status: RequestStatus;
  filed_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

/**
 * A decision that time recorded outside the schedule wasn't work (docs/extra-time.md). The other answer, paying it,
 * is an approved overtime request, so it needs no row here.
 */
export interface ExtraTimeReview {
  id: string;
  employee_id: string;
  work_date: string;
  minutes: number; // the unapproved minutes this decision covers; more time recorded later needs a new decision
  reason: string;
  decided_by: string;
  decided_at: string;
}

export interface CorrectionRequest {
  id: string;
  employee_id: string;
  work_date: string;
  kind: CorrectionKind;
  proposed_at: string; // ISO time the employee says is correct
  original_record_id: string | null;
  reason: string;
  status: RequestStatus;
  filed_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

export interface PayrollPeriod {
  id: string;
  start_date: string;
  end_date: string;
  pay_date: string;
  status: PayrollStatus;
  finalized_at: string | null;
  finalized_by: string | null;
}

/** A payslip as it was when payroll was finalized. `data` is the full calculation (lib/payroll.ts Payslip). */
export interface IssuedPayslip {
  id: string; // `${period_id}:${employee_id}`
  organization_id: string;
  period_id: string;
  employee_id: string;
  issued_at: string;
  gross: number;
  net: number;
  data: unknown;
}

/** One change to one record: who, when, and each field's old and new value (lib/audit.ts). */
export interface AuditEntry {
  id: string;
  organization_id: string;
  at: string;
  actor_id: string | null; // the person, or null for an API key or the system
  actor_label: string; // "Marisol Dela Cruz", "API key hk_live_ab12", "System"
  action: "create" | "update" | "delete";
  entity: string; // table name
  entity_id: string;
  summary: string;
  changes: { field: string; from: string | null; to: string | null }[];
}

export interface EmploymentEvent {
  id: string;
  employee_id: string;
  effective_date: string;
  kind: "hired" | "promotion" | "transfer" | "title_change" | "manager_change" | "leave" | "return" | "regularized" | "separated";
  job_title: string | null;
  department_id: string | null;
  note: string | null;
}

export type DocumentCategory = "contract" | "identity" | "government" | "clearance" | "medical" | "education" | "employment" | "tax" | "policy" | "other";
export type DocumentStatus = "submitted" | "verified" | "rejected";

/** A kind of document the company keeps in the 201 file, and its rules (docs/documents.md). */
export interface DocumentType {
  id: string;
  organization_id: string;
  name: string;
  category: DocumentCategory;
  description: string | null;
  required: "all" | "ph" | "optional"; // ph: people at a branch in a Philippine region
  due_days: number; // from the start date; negative = before day one
  validity_months: number | null; // null: doesn't expire
  sensitive: boolean; // Data Privacy Act: only the person, admin and HR
  employee_can_upload: boolean;
  sets_probation_standards: boolean; // verifying it fills standards_given_on (Art. 296)
  active: boolean;
}

export interface EmployeeDocument {
  id: string;
  employee_id: string;
  type_id: string | null;
  name: string; // file name
  category: DocumentCategory;
  storage_path: string;
  size_bytes: number;
  uploaded_at: string;
  uploaded_by: string | null;
  status: DocumentStatus;
  issued_on: string | null;
  expires_on: string | null;
  reference_no: string | null; // the ID or certificate number
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export interface OnboardingTemplateTask {
  id: string;
  template_id: string;
  title: string;
  phase: OnboardingPhase;
  owner_role: TaskOwnerRole;
  due_offset_days: number;
  position: number;
}

export interface OnboardingCase {
  id: string;
  employee_id: string;
  template_id: string | null;
  buddy_id: string | null;
  status: OnboardingStatus;
  created_at: string;
}

export interface OnboardingTask {
  id: string;
  case_id: string;
  title: string;
  phase: OnboardingPhase;
  owner_role: TaskOwnerRole;
  assignee_id: string | null;
  due_date: string;
  completed_at: string | null;
  position: number;
}

// ---- Payroll settings, other earnings and deductions --------------------------------

export type ContributionTiming = "split" | "first_cutoff" | "second_cutoff";
export type ContributionBasis = "monthly_rate" | "actual_compensation";

// Company-wide payroll policy. One row per organization.
export interface PayrollSettings {
  use_regional_minimum_wage: boolean; // from each person's work location; otherwise minimum_wage_daily for everyone
  workdays_per_year: 261 | 313 | 365; // divisor for the daily rate of monthly-paid staff
  minimum_wage_daily: number;
  minimum_wage_label: string; // e.g. "NCR, Wage Order NCR-28"
  contribution_timing: ContributionTiming; // when the month's SSS, PhilHealth and Pag-IBIG are deducted
  sss_basis: ContributionBasis; // SSS: monthly rate, or the month's actual compensation (trued up on the 2nd cutoff)
  employer_pays_sss: boolean; // the company shoulders the employee share too
  employer_pays_philhealth: boolean;
  employer_pays_pagibig: boolean;
  pay_unworked_special_days: boolean; // "no work, no pay" unless company policy pays them
  deduct_managerial_tardiness: boolean; // managerial staff are outside the hours-of-work rules (Art. 82)
  thirteenth_month_for_managerial: boolean; // PD 851 covers rank-and-file; paying managers is company policy
}

// Per-employee exceptions. Null means "use the company setting".
export interface EmployeePayrollSettings {
  employee_id: string;
  employer_pays_sss: boolean | null;
  employer_pays_philhealth: boolean | null;
  employer_pays_pagibig: boolean | null;
  pagibig_voluntary: number; // extra employee Pag-IBIG per month, above the mandatory share (after tax)
}

export type EarningCategory =
  | "taxable_allowance" // transport, communication, etc. not liquidated: taxable
  | "de_minimis" // tax-free up to the RR 29-2025 ceilings; excess goes to the ₱90,000 pool
  | "other_benefit" // bonuses and other benefits: tax-free up to ₱90,000 a year with 13th month
  | "commission" // taxable
  | "reimbursement" // liquidated expenses: not compensation, not taxed
  | "adjustment"; // corrections from earlier periods: taxable
export type DeMinimisKind = "rice" | "laundry" | "medical_dependents" | "uniform" | "medical_assistance" | "achievement_award" | "christmas_gift" | "cba_incentive" | "ot_meal";
export type DeductionCategory =
  | "sss_loan" // authorized by law (Art. 113)
  | "pagibig_loan" // authorized by law
  | "company_loan" // needs the employee's written authorization (DO 195-18)
  | "union_dues" // check-off authorization; excluded from taxable pay
  | "insurance" // premium advanced by the employer, with consent
  | "loss_damage" // Arts. 114–115: proven, heard, ≤ 20% of wages a week
  | "other_authorized";
export type PayItemSchedule = "every_cutoff" | "first_cutoff" | "second_cutoff" | "once";

export type PayTypeAppliesTo = "individual" | "all" | "rank_and_file" | "managerial";

// A company-defined kind of pay item: "Rice subsidy", "Meal allowance", "Coop share", "Mid-year bonus".
// The company names it and sets its rules; `category` is the legal treatment it falls under, which the
// company can choose but not override (e.g. only de minimis kinds with a legal ceiling can be tax-free).
export interface PayItemType {
  id: string;
  name: string;
  direction: "earning" | "deduction";
  category: EarningCategory | DeductionCategory;
  de_minimis_kind: DeMinimisKind | null;
  description: string | null;
  default_amount: number | null; // per cutoff
  default_schedule: PayItemSchedule;
  applies_to: PayTypeAppliesTo; // earnings only: "all" etc. give it to everyone eligible without adding it person by person
  counts_for_13th: boolean; // company practice may add it to the 13th month base (PD 851 allows more, never less)
  is_statutory: boolean; // built-in SSS and Pag-IBIG loans: legal fields locked
  active: boolean;
}

export interface PayItem {
  id: string;
  type_id: string | null; // the company type it came from
  employee_id: string;
  direction: "earning" | "deduction";
  category: EarningCategory | DeductionCategory;
  de_minimis_kind: DeMinimisKind | null;
  label: string;
  amount: number; // per cutoff it applies to; 0 on a company-wide type means "not for this person"
  schedule: PayItemSchedule;
  start_date: string; // first period whose end_date ≥ this
  end_date: string | null;
  installments: number | null; // loans: stop after this many deductions
  authorization: string | null; // reference to the signed authorization, where the law needs one
  created_by: string;
  created_at: string;
}

// ---- Leave ---------------------------------------------------------------------------

export type LeaveAccrual = "annual" | "monthly" | "per_event";

// A kind of leave. Statutory types carry the legal minimum; the company can add days and rules on top, never less.
export interface LeaveType {
  id: string;
  name: string;
  statutory: boolean;
  legal_basis: string | null; // e.g. "Labor Code Art. 95"
  legal_min_days: number; // 0 for company-only leave
  days: number; // per year (annual/monthly) or per event; ≥ legal_min_days
  accrual: LeaveAccrual;
  calendar_days: boolean; // maternity and special leave for women count calendar days; the rest count workdays
  min_service_months: number; // service needed before it can be used
  paid: boolean;
  convertible: boolean; // unused days paid in cash at year end and on separation
  carry_over_max: number; // days that roll into next year
  counts_as_sil: boolean; // a company leave of ≥ 5 paid days that replaces SIL (Art. 95 exemption)
  requires_document: string | null;
  who: string | null; // who it's for, in plain words; HR checks it on approval
  description: string | null;
  active: boolean;
}

export interface LeaveRequest {
  id: string;
  employee_id: string;
  leave_type_id: string;
  start_date: string;
  end_date: string;
  half_day: boolean; // single-day requests only
  half_day_part?: HalfDayPart | null; // which half; null on requests from before the choice existed
  // Maternity leave only (RA 11210): the case, which sets the days, and up to 7 days given to the father or an alternate caregiver.
  maternity_kind?: MaternityKind | null;
  allocated_days?: number | null;
  allocated_to?: string | null; // the employee who receives them; null when the caregiver doesn't work here
  reason: string;
  status: RequestStatus;
  filed_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

export type HalfDayPart = "am" | "pm";

/** What kind of delivery or loss, which sets the days (RA 11210). */
export type MaternityKind = "live_birth" | "solo_parent" | "miscarriage";

/**
 * The SSS maternity benefit for one maternity leave (RA 11210, SSS Circular 2019-009): the company notifies SSS,
 * advances the benefit to the employee, then files for reimbursement. The company pays the salary differential.
 */
export interface MaternityClaim {
  id: string;
  employee_id: string;
  leave_request_id: string | null;
  kind: MaternityKind;
  expected_delivery: string; // date
  actual_delivery: string | null;
  msc_basis: number; // average monthly salary credit used: six highest of the 12 months before the semester of contingency
  notified_sss_on: string | null; // MAT-1 submitted
  advanced_on: string | null; // benefit paid to the employee
  advance_amount: number | null;
  claim_filed_on: string | null; // MAT-2 reimbursement claim
  reimbursed_on: string | null;
  reimbursed_amount: number | null;
  differential_exempt: boolean; // company qualifies for an exemption from the salary differential
  note: string | null;
  created_at: string;
}

/** Balances brought in at go-live, or adjusted by HR. */
export interface LeaveAdjustment {
  id: string;
  employee_id: string;
  leave_type_id: string;
  year: number;
  days: number; // + adds, − removes
  note: string;
}

/** Year-to-date payroll figures from before the app was used (imported at go-live). */
export interface PayrollOpening {
  employee_id: string;
  year: number;
  through_date: string; // figures cover Jan 1 to this date
  taxable_compensation: number;
  tax_withheld: number;
  non_taxable_benefits: number; // 13th month and other benefits already paid (toward ₱90,000)
  mandatory_contributions: number;
  basic_pay: number; // for the 13th month base
  thirteenth_paid: number;
}

// ---- Scheduling ------------------------------------------------------------------------

/**
 * One person's shift on one date, set by operations. Days without a row follow the person's default
 * shift code on weekdays and rest on weekends. shift_code_id null means a rest day.
 */
export interface ShiftAssignment {
  id: string; // `${employee_id}:${work_date}`: one row per person per day
  organization_id: string;
  employee_id: string;
  work_date: string;
  shift_code_id: string | null;
  covers_employee_id: string | null; // filling in for someone on leave that day
  note: string | null;
  assigned_by: string;
  assigned_at: string;
}

/** A repeating cycle of shifts and rest days that operations applies to people over a date range. */
export interface ShiftPattern {
  id: string;
  organization_id: string;
  name: string;
  /** One entry per day of the cycle: a shift code id, or null for a rest day. 1 to 28 days. */
  days: (string | null)[];
  created_by: string;
  created_at: string;
  archived_at: string | null;
}

export interface ScheduleSettings {
  horizon_days: number; // how far ahead operations can schedule, counted from today
  short_notice_hours: number; // leave filed less than this before the shift starts is flagged as short notice
}

/** Who besides the direct supervisor may approve leave, overtime and corrections. Admin always can. */
export interface ApprovalSettings {
  approver_roles: ("hr" | "operations")[];
}

export type NotificationKind = "leave_approved_on_shift" | "short_notice_leave" | "missing_time_out" | "document_expiring" | "document_expired" | "document_returned" | "documents_summary"
  | "nte_issued" | "case_explained" | "hearing_scheduled" | "case_decided";

export interface AppNotification {
  id: string;
  organization_id: string;
  recipient_id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link: string; // app path, e.g. /schedule?date=2026-12-02
  employee_id: string | null; // who it is about
  created_at: string;
  read_at: string | null;
}

// ---- Loans ---------------------------------------------------------------------------

export type LoanKind = "sss_salary" | "sss_calamity" | "pagibig_multi_purpose" | "pagibig_calamity" | "company_loan" | "cash_advance";
export type LoanStatus = "requested" | "active" | "paused" | "stopped" | "rejected" | "cancelled";

/** A loan paid down through payroll. The balance comes from the ledger (lib/loans.ts), never stored. */
export interface Loan {
  id: string;
  organization_id: string;
  employee_id: string;
  kind: LoanKind;
  reference_no: string | null; // SSS or Pag-IBIG loan number, or the company voucher
  purpose: string | null;
  principal: number; // amount to repay (agency loans: interest included, from the billing)
  paid_before: number; // repaid before it was entered here
  monthly_amortization: number;
  schedule: ContributionTiming; // split across both cutoffs, or one of them
  first_deduction_on: string; // first period ending on or after this date
  authorization: string | null; // company loans and advances only (Art. 113)
  status: LoanStatus;
  stop_reason: string | null;
  requested_at: string | null; // set when the employee asked for it
  requested_installments: number | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_by: string;
  created_at: string;
}

export type LoanPaymentMethod = "paid_directly" | "adjustment";

/** A payment outside payroll. Payroll deductions come from the issued payslips instead. */
export interface LoanPayment {
  id: string;
  loan_id: string;
  employee_id: string;
  paid_on: string;
  amount: number; // adjustments can be negative
  method: LoanPaymentMethod;
  note: string | null;
  recorded_by: string;
  recorded_at: string;
}

export interface LoanSettings {
  allow_requests: boolean;
  cash_advance_max_share: number; // of monthly basic pay
  company_loan_max_months: number; // months of basic pay
  max_installments: number; // cutoffs to repay
  one_open_at_a_time: boolean; // one company loan, advance or request at a time
}

export type OffenseGravity = "minor" | "less_serious" | "serious" | "grave";
export type OffenseCategory = "attendance" | "conduct" | "integrity" | "safety" | "performance" | "other";
export type JustCause = "serious_misconduct" | "willful_disobedience" | "gross_neglect" | "fraud" | "breach_of_trust" | "crime" | "analogous";
export type PenaltyAction = "verbal_warning" | "written_warning" | "suspension" | "dismissal";
export interface PenaltyStep { action: PenaltyAction; days: number | null } // days: suspension only

export interface OffenseType {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  category: OffenseCategory;
  gravity: OffenseGravity;
  just_cause: JustCause | null; // needed for dismissal (Art. 297)
  ladder: PenaltyStep[]; // 1st, 2nd, ... offense; past the end the last step repeats
  reset_months: number; // an earlier offense counts toward the next step within this many months
  description: string | null;
  active: boolean;
}

export type CaseFinding = "cleared" | "liable";

export interface DisciplinaryCase {
  id: string;
  organization_id: string;
  employee_id: string;
  offense_type_id: string;
  incident_date: string;
  description: string; // what happened, where
  witnesses: string | null;
  reported_by: string;
  reported_at: string;
  // Notice to explain
  nte_issued_by: string | null;
  nte_issued_at: string | null;
  nte_text: string | null; // the specific acts and the rule broken
  nte_possible_penalty: PenaltyStep | null; // the heaviest it can lead to, stated in the notice
  explanation_due: string | null; // date, at least 5 calendar days after the notice
  // Explanation
  explanation: string | null;
  explained_at: string | null;
  explanation_recorded_by: string | null; // HR, for a paper explanation; null when the employee wrote it
  hearing_requested: boolean;
  // Hearing
  hearing_at: string | null;
  hearing_place: string | null;
  hearing_held: boolean;
  hearing_notes: string | null;
  // Preventive suspension (Omnibus Rules, Book V, Rule XIV)
  preventive_start: string | null;
  preventive_end: string | null;
  preventive_reason: string | null;
  // Decision
  finding: CaseFinding | null;
  penalty: PenaltyStep | null;
  suspension_start: string | null;
  suspension_end: string | null; // the last suspended workday
  decision_reasons: string | null;
  decided_by: string | null;
  decided_at: string | null;
  effective_date: string | null;
  dropped_reason: string | null;
  dropped_at: string | null;
}

export type CompetencyKind = "core" | "probation";
export interface Competency {
  id: string;
  organization_id: string;
  kind: CompetencyKind; // core: every review; probation: the standards for regularization (Art. 296)
  name: string;
  description: string | null;
  active: boolean;
}

export type CycleStatus = "draft" | "open" | "closed";
export interface ReviewCycle {
  id: string;
  organization_id: string;
  name: string;
  period_start: string;
  period_end: string;
  self_due: string;
  manager_due: string;
  goal_weight: number; // 0 to 100: share of the overall rating from goals
  status: CycleStatus;
  launched_at: string | null;
  closed_at: string | null;
}

export type GoalStatus = "active" | "done" | "dropped";
export interface Goal {
  id: string;
  organization_id: string;
  employee_id: string;
  cycle_id: string | null;
  title: string;
  description: string | null;
  weight: number; // percent
  due_date: string | null;
  progress: number; // 0 to 100
  status: GoalStatus;
  created_by: string;
  created_at: string;
}

export type ReviewKind = "cycle" | "probation_mid" | "probation_final";
export type ReviewStatus = "self_review" | "manager_review" | "submitted" | "shared" | "acknowledged";
export type Ratings = Record<string, number>; // competency or goal id to 1..5

export interface PerformanceReview {
  id: string;
  organization_id: string;
  employee_id: string;
  reviewer_id: string;
  kind: ReviewKind;
  cycle_id: string | null;
  due_date: string; // the manager's due date
  self_due: string | null;
  status: ReviewStatus;
  self_ratings: Ratings;
  self_comment: string | null;
  self_submitted_at: string | null;
  manager_ratings: Ratings;
  strengths: string | null;
  improvements: string | null;
  overall: number | null;
  recommendation: "regularize" | "not_regularize" | null; // probation only
  manager_submitted_at: string | null;
  shared_at: string | null;
  acknowledged_at: string | null;
  employee_comment: string | null;
  // Probation decision (final evaluation)
  decision: "regularized" | "not_regularized" | null;
  decision_date: string | null; // regularization date, or the last day
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

export type OpeningStatus = "requested" | "open" | "on_hold" | "filled" | "closed";
export interface JobOpening {
  id: string;
  organization_id: string;
  title: string;
  department_id: string;
  location_id: string;
  client_id: string | null;
  hiring_manager_id: string;
  headcount: number;
  employment_type: EmploymentType;
  salary_min: number; // monthly
  salary_max: number;
  description: string;
  target_start: string | null;
  status: OpeningStatus;
  requested_by: string;
  created_at: string;
  opened_at: string | null;
  closed_at: string | null;
}

export type CandidateSource = "career_site" | "job_board" | "referral" | "walk_in" | "agency";
export interface Candidate {
  id: string;
  organization_id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  source: CandidateSource;
  referred_by: string | null;
  resume_name: string | null;
  notes: string | null;
  consent_future: boolean; // may be considered for future openings (keeps data past the retention period)
  created_at: string;
  anonymized_at: string | null;
}

export type ApplicationStage = "applied" | "screening" | "interview" | "offer" | "hired" | "rejected" | "withdrawn";
export interface StageChange { stage: ApplicationStage; at: string; by: string | null; note: string | null }
export type OfferStatus = "sent" | "accepted" | "declined" | "withdrawn";

export interface Application {
  id: string;
  organization_id: string;
  candidate_id: string;
  opening_id: string;
  stage: ApplicationStage;
  history: StageChange[];
  rejection_reason: string | null;
  offer_salary: number | null;
  offer_start: string | null;
  offer_expires: string | null;
  offer_status: OfferStatus | null;
  offer_sent_at: string | null;
  offer_responded_at: string | null;
  employee_id: string | null; // once hired
  created_at: string;
  closed_at: string | null; // hired, rejected or withdrawn
}

export type InterviewKind = "phone" | "skills" | "panel" | "final";
export type InterviewRecommendation = "strong_yes" | "yes" | "no" | "strong_no";
export interface Interview {
  id: string;
  organization_id: string;
  application_id: string;
  kind: InterviewKind;
  at: string;
  place: string | null;
  interviewer_id: string;
  rating: number | null;
  recommendation: InterviewRecommendation | null;
  notes: string | null;
  submitted_at: string | null;
}

// ---- Benefits and claims (docs/benefits.md) ----

export type HmoRoom = "ward" | "semi_private" | "private";
export interface HmoPlan {
  id: string;
  organization_id: string;
  provider: string;
  name: string;
  room: HmoRoom;
  annual_limit: number; // maximum benefit limit per person per year
  premium: number; // monthly, per covered person, paid by the company to the HMO
  free_dependents: number; // dependents the company pays for
  eligibility: "from_hire" | "regular";
  active: boolean;
}

export interface HmoEnrollment {
  id: string;
  organization_id: string;
  employee_id: string;
  plan_id: string;
  start_date: string;
  end_date: string | null;
  dependent_ids: string[]; // covered dependents, in the order added
  consent_ref: string | null; // signed consent for the extra-dependent deduction (Art. 113)
  pay_item_id: string | null; // the deduction for extra dependents
  created_by: string;
  created_at: string;
}

export type DependentRelationship = "spouse" | "child" | "parent" | "sibling";
export interface Dependent {
  id: string;
  organization_id: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  relationship: DependentRelationship;
  birth_date: string;
  proof: string | null; // marriage or birth certificate reference
  status: "pending" | "approved" | "returned";
  note: string | null; // why it was returned
  filed_at: string;
  decided_by: string | null;
  decided_at: string | null;
}

export interface ClaimType {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  limit_amount: number | null;
  limit_per: "year" | "month";
  receipt_required: boolean;
  file_within_days: number;
  eligibility: "everyone" | "regular";
  active: boolean;
}

export type ClaimStatus = "submitted" | "approved" | "rejected" | "cancelled";
export interface Claim {
  id: string;
  organization_id: string;
  employee_id: string;
  type_id: string;
  expense_date: string;
  amount: number;
  description: string;
  receipt_no: string | null;
  receipt_name: string | null;
  status: ClaimStatus;
  approved_amount: number | null;
  decision_note: string | null;
  filed_at: string;
  decided_by: string | null;
  decided_at: string | null;
  pay_item_id: string | null; // the reimbursement on the next payroll
}

// ---- Offboarding, clearance and COE (docs/offboarding.md) ----

export interface Resignation {
  id: string;
  organization_id: string;
  employee_id: string;
  letter_date: string;
  proposed_last_day: string;
  reason: string | null;
  short_notice: boolean; // the employee asks to leave before 30 days
  status: "submitted" | "accepted" | "withdrawn";
  last_day: string | null; // as accepted
  waiver_note: string | null; // why a shorter notice was agreed
  filed_at: string;
  decided_by: string | null;
  decided_at: string | null;
}

export interface OffboardingCase {
  id: string;
  organization_id: string;
  employee_id: string;
  last_day: string;
  reason: SeparationReason;
  resignation_id: string | null;
  final_pay_due: string; // last day + 30 (LA 06-20)
  final_pay_released_on: string | null;
  final_pay_amount: number | null;
  form_2316_given_on: string | null;
  exit_interview: string | null;
  created_by: string;
  created_at: string;
  closed_at: string | null;
}

export type ClearanceArea = "team" | "it" | "finance" | "admin" | "hr";
export interface ClearanceItem {
  id: string;
  organization_id: string;
  case_id: string;
  area: ClearanceArea;
  owner: "manager" | "hr" | "admin";
  title: string;
  asset_id: string | null;
  sort: number;
  done_at: string | null;
  done_by: string | null;
  note: string | null;
}

export type AssetKind = "laptop" | "phone" | "headset" | "id_card" | "access_card" | "other";
export interface Asset {
  id: string;
  organization_id: string;
  kind: AssetKind;
  name: string;
  serial: string | null;
  value: number;
  employee_id: string | null; // who has it now
  issued_on: string | null;
  returned_on: string | null; // the last return
}

export interface CoeRequest {
  id: string;
  organization_id: string;
  employee_id: string;
  purpose: string;
  include_pay: boolean;
  requested_at: string;
  requested_by: string;
  issued_at: string | null;
  issued_by: string | null;
  number: string | null;
  text: string | null; // the certificate as issued
}

// ---- SaaS: the company account, sign-in, billing, announcements (docs/saas.md) ----

export type PlanId = "standard" | "plus";
export type AccountStatus = "trial" | "active" | "cancelled"; // past due and read-only are worked out from invoices
export type SsoProvider = "password" | "google" | "microsoft" | "saml";

export type Sex = "M" | "F";

/**
 * Government numbers and the payroll bank account, needed for the remittance files, BIR returns and the bank file.
 * Private: the person, admin and HR. Numbers are stored as digits only.
 */
export interface EmployeeStatutory {
  employee_id: string;
  middle_name: string | null; // the agencies' files ask for it
  sex: Sex | null; // PhilHealth asks for it
  tin: string | null; // 9 digits
  sss_no: string | null; // 10 digits
  philhealth_no: string | null; // PIN, 12 digits
  pagibig_mid: string | null; // MID, 12 digits
  bank_code: string | null; // one of BANKS in lib/filings.ts
  bank_account_no: string | null; // digits
  bank_account_name: string | null; // as the bank has it, if different from the person's name
}

/** The employer's registrations, for the remittance files and BIR forms. One per organization; admin and HR. */
export interface EmployerRegistration {
  registered_name: string; // as registered with the BIR; falls back to the company's legal name
  tin: string; // 9 digits
  branch_code: string; // 4 digits, "0000" for the head office
  rdo_code: string; // 3 digits
  address: string;
  zip_code: string;
  sss_employer_no: string; // 10 digits
  philhealth_employer_no: string; // PEN, 12 digits
  pagibig_employer_no: string; // 12 digits
  payroll_bank: string; // bank code, for the bank file
  payroll_account_no: string; // the company's funding account
  signatory_name: string; // signs the 2316 and the 1601-C
  signatory_title: string;
  line_of_business: string; // main product or line of business, for the DOLE 13th month report
  contact_phone: string; // the person who answers for the DOLE reports
}

export interface Organization {
  id: string;
  name: string;
  legal_name: string | null; // the registered name, on certificates
  tin: string | null;
  billing_email: string | null;
  plan: PlanId;
  next_plan: PlanId | null; // takes effect from the next invoice
  status: AccountStatus;
  trial_ends_on: string;
  cancelled_on: string | null;
  sso_provider: SsoProvider;
  saml_metadata_url: string | null;
  sso_idp_id: string | null; // Microsoft: the Entra tenant id. SAML: the provider id PinoyHRIS set up. Ties sign-in to the company's own provider.
  sso_required: boolean;
  created_at: string;
  // The privacy notice (lib/privacy.ts): the Data Protection Officer, and anything the company adds.
  dpo_name?: string | null;
  dpo_email?: string | null;
  privacy_notes?: string | null;
}

export interface SsoDomain {
  id: string;
  organization_id: string;
  domain: string; // lowercase, unique across companies
  token: string; // the TXT record's value: pinoyhris-verify=<token>
  verified_at: string | null;
  added_by: string;
  added_at: string;
}

export interface Invoice {
  id: string;
  organization_id: string;
  number: string;
  month: string; // YYYY-MM billed
  plan: PlanId;
  seats: number;
  unit_price: number;
  subtotal: number; // seats × price, or the plan's minimum
  vat: number;
  total: number;
  issued_on: string;
  due_on: string;
  paid_on: string | null;
}

export interface AnnouncementAudience { location_ids: string[]; department_ids: string[]; client_ids: string[] } // all empty: everyone
export interface Announcement {
  id: string;
  organization_id: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  pinned: boolean;
  requires_ack: boolean;
  publish_at: string; // instant; in the future while scheduled
  expires_on: string | null;
  draft: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AnnouncementReceipt {
  id: string;
  organization_id: string;
  announcement_id: string;
  employee_id: string;
  read_at: string;
  acknowledged_at: string | null;
}

export interface Database {
  organization: Organization;
  sso_domains: SsoDomain[];
  invoices: Invoice[];
  announcements: Announcement[];
  announcement_receipts: AnnouncementReceipt[];
  departments: Department[];
  locations: Location[];
  employees: Employee[];
  employment_events: EmploymentEvent[];
  employee_documents: EmployeeDocument[];
  document_types: DocumentType[];
  onboarding_template_tasks: OnboardingTemplateTask[];
  onboarding_cases: OnboardingCase[];
  onboarding_tasks: OnboardingTask[];
  shift_codes: ShiftCode[];
  time_records: TimeRecord[];
  compensation: Compensation[];
  holidays: Holiday[];
  overtime_requests: OvertimeRequest[];
  correction_requests: CorrectionRequest[];
  extra_time_reviews: ExtraTimeReview[];
  payroll_periods: PayrollPeriod[];
  payslips: IssuedPayslip[];
  payroll_settings: PayrollSettings;
  employee_payroll_settings: EmployeePayrollSettings[];
  pay_items: PayItem[];
  pay_item_types: PayItemType[];
  leave_types: LeaveType[];
  leave_requests: LeaveRequest[];
  leave_adjustments: LeaveAdjustment[];
  payroll_openings: PayrollOpening[];
  clients: Client[];
  shift_assignments: ShiftAssignment[];
  schedule_settings: ScheduleSettings;
  approval_settings: ApprovalSettings;
  notifications: AppNotification[];
  loans: Loan[];
  loan_payments: LoanPayment[];
  loan_settings: LoanSettings;
  employee_statutory: EmployeeStatutory[];
  maternity_claims: MaternityClaim[];
  shift_patterns: ShiftPattern[];
  timekeeping_settings: TimekeepingSettings;
  employer_registration: EmployerRegistration;
  offense_types: OffenseType[];
  disciplinary_cases: DisciplinaryCase[];
  competencies: Competency[];
  review_cycles: ReviewCycle[];
  goals: Goal[];
  performance_reviews: PerformanceReview[];
  job_openings: JobOpening[];
  candidates: Candidate[];
  applications: Application[];
  interviews: Interview[];
  hmo_plans: HmoPlan[];
  hmo_enrollments: HmoEnrollment[];
  dependents: Dependent[];
  claim_types: ClaimType[];
  claims: Claim[];
  resignations: Resignation[];
  offboarding_cases: OffboardingCase[];
  clearance_items: ClearanceItem[];
  assets: Asset[];
  coe_requests: CoeRequest[];
  audit_log: AuditEntry[];
}
