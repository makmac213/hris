// Offboarding: resignations, clearance, assets, final pay release and certificates of employment (docs/offboarding.md).

import type { Asset, AssetKind, ClearanceArea, ClearanceItem, CoeRequest, Database, Employee, OffboardingCase, Resignation, SeparationReason } from "./types";
import { addDays, daysBetween, displayName, formatDate, legalName } from "./format";
import { loanBalancesOn } from "./loans";

export const NOTICE_DAYS = 30; // Art. 300
export const FINAL_PAY_DAYS = 30; // LA 06-20
export const COE_DAYS = 3; // LA 06-20
export const WARN_DAYS = 7;

export const AREA_LABEL: Record<ClearanceArea, string> = { team: "Team", it: "IT", finance: "Finance", admin: "Admin", hr: "HR" };
export const AREA_ORDER: ClearanceArea[] = ["team", "it", "finance", "admin", "hr"];
export const ASSET_LABEL: Record<AssetKind, string> = { laptop: "Laptop", phone: "Phone", headset: "Headset", id_card: "Company ID", access_card: "Access card", other: "Other" };
export const REASON_LABEL: Record<SeparationReason, string> = {
  resignation: "Resignation", end_of_contract: "End of contract", failed_probation: "Failed probation", just_cause: "Dismissal for just cause", redundancy: "Redundancy",
  labor_saving: "Labor-saving devices", retrenchment: "Retrenchment", closure: "Closure", closure_losses: "Closure due to losses", disease: "Disease", retirement: "Retirement", death: "Death",
};

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
type Viewer = Pick<Employee, "id" | "role">;
const isHr = (v: Pick<Employee, "role">) => v.role === "admin" || v.role === "hr";
const iso = /^\d{4}-\d{2}-\d{2}$/;

// ---- Resignation ------------------------------------------------------------------------------

export interface ResignationInput { letter_date: string; proposed_last_day: string; reason?: string | null; short_notice?: boolean }

export function validateResignation(db: Database, e: Employee, input: ResignationInput, today: string): Record<string, string> {
  const err: Record<string, string> = {};
  if (e.status === "offboarded" || e.end_date) return { body: `Your last day is already set${e.end_date ? `: ${formatDate(e.end_date)}` : ""}.` };
  if (db.resignations.some((r) => r.employee_id === e.id && r.status === "submitted")) return { body: "Your resignation is already with HR." };
  if (!iso.test(input.letter_date ?? "") || input.letter_date > today) err.letter_date = "The date on your letter, today or earlier.";
  else if (input.letter_date < addDays(today, -7)) err.letter_date = "Within the last week. For an older letter, talk to HR.";
  if (!iso.test(input.proposed_last_day ?? "") || input.proposed_last_day <= (input.letter_date || today)) err.proposed_last_day = "A day after your letter.";
  else if (!input.short_notice && iso.test(input.letter_date ?? "") && input.proposed_last_day < addDays(input.letter_date, NOTICE_DAYS))
    err.proposed_last_day = `At least ${NOTICE_DAYS} days after your letter: ${formatDate(addDays(input.letter_date, NOTICE_DAYS))} (Art. 300). Or ask for a shorter notice.`;
  return err;
}

export const buildResignation = (e: Employee, input: ResignationInput, id: string, orgId: string, nowIso: string): Resignation => ({
  id, organization_id: orgId, employee_id: e.id, letter_date: input.letter_date, proposed_last_day: input.proposed_last_day, reason: input.reason?.trim() || null,
  short_notice: !!input.short_notice, status: "submitted", last_day: null, waiver_note: null, filed_at: nowIso, decided_by: null, decided_at: null,
});

export interface AcceptInput { last_day: string; waiver_note?: string | null }

export function validateAccept(v: Viewer, r: Resignation, input: AcceptInput): Record<string, string> {
  if (!isHr(v)) return { body: "Admin or HR accepts resignations." };
  if (v.id === r.employee_id) return { body: "Someone else accepts your own resignation." };
  if (r.status !== "submitted") return { body: `It's ${r.status}.` };
  if (!iso.test(input.last_day ?? "") || input.last_day <= r.letter_date) return { last_day: "A day after the letter." };
  if (input.last_day < addDays(r.letter_date, NOTICE_DAYS) && (input.waiver_note ?? "").trim().length < 5)
    return { waiver_note: `Less than ${NOTICE_DAYS} days' notice. Say that the company agreed to release them early.` };
  return {};
}

// ---- The case and its clearance ---------------------------------------------------------------

export function buildCase(e: Employee, lastDay: string, reason: SeparationReason, resignationId: string | null, id: string, orgId: string, by: string, nowIso: string): OffboardingCase {
  return {
    id, organization_id: orgId, employee_id: e.id, last_day: lastDay, reason, resignation_id: resignationId, final_pay_due: addDays(lastDay, FINAL_PAY_DAYS),
    final_pay_released_on: null, final_pay_amount: null, form_2316_given_on: null, exit_interview: null, created_by: by, created_at: nowIso, closed_at: null,
  };
}

/** The checklist for a case: the standard items, plus a return item for each asset the person holds. */
export function clearanceFor(db: Database, e: Employee, caseId: string, orgId: string, newId: () => string): ClearanceItem[] {
  const items: Omit<ClearanceItem, "id" | "organization_id" | "case_id" | "sort" | "done_at" | "done_by" | "note">[] = [
    { area: "team", owner: "manager", title: "Turn over work and open tickets", asset_id: null },
    ...(e.client_id ? [{ area: "team" as const, owner: "manager" as const, title: `Take them off the ${db.clients.find((c) => c.id === e.client_id)?.name ?? "client"} roster`, asset_id: null }] : []),
    { area: "it", owner: "admin", title: "Disable accounts and email on the last day", asset_id: null },
    ...db.assets.filter((a) => a.employee_id === e.id && a.kind !== "id_card" && a.kind !== "access_card").map((a) => ({ area: "it" as const, owner: "admin" as const, title: `Return ${a.name}`, asset_id: a.id })),
    { area: "finance", owner: "hr", title: "Settle loans and cash advances", asset_id: null },
    { area: "finance", owner: "hr", title: "Liquidate open claims", asset_id: null },
    ...db.assets.filter((a) => a.employee_id === e.id && (a.kind === "id_card" || a.kind === "access_card")).map((a) => ({ area: "admin" as const, owner: "admin" as const, title: `Return ${a.name}`, asset_id: a.id })),
    ...(!db.assets.some((a) => a.employee_id === e.id && a.kind === "id_card") ? [{ area: "admin" as const, owner: "admin" as const, title: "Return the company ID", asset_id: null }] : []),
    { area: "hr", owner: "hr", title: "Exit interview", asset_id: null },
  ];
  return items.map((x, i) => ({ ...x, id: newId(), organization_id: orgId, case_id: caseId, sort: i, done_at: null, done_by: null, note: null }));
}

/** A new case and its checklist. */
export function openCase(db: Database, e: Employee, lastDay: string, reason: SeparationReason, resignationId: string | null, by: string, nowIso: string, orgId: string, newId: (p: string) => string) {
  const kase = buildCase(e, lastDay, reason, resignationId, newId("obc"), orgId, by, nowIso);
  return { kase, items: clearanceFor(db, e, kase.id, orgId, () => newId("cli")) };
}

/** Who ticks an item: the person's manager for Team, admin for IT and Admin, HR (or admin) for Finance and HR. */
export function canTick(db: Database, v: Viewer, k: OffboardingCase, item: ClearanceItem): boolean {
  if (v.id === k.employee_id) return false;
  if (item.owner === "manager") return db.employees.find((e) => e.id === k.employee_id)?.manager_id === v.id || isHr(v);
  if (item.owner === "admin") return v.role === "admin";
  return isHr(v);
}

/** What the Finance items need to know: loan balances and open claims. */
export function financeFacts(db: Database, e: Employee, today: string) {
  const loans = loanBalancesOn(db, e, today);
  const claims = db.claims.filter((c) => c.employee_id === e.id && c.status === "submitted");
  return { loans, claims };
}

export const caseItems = (db: Database, caseId: string) => db.clearance_items.filter((i) => i.case_id === caseId).sort((a, b) => AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area) || a.sort - b.sort);

export function caseProgress(db: Database, k: OffboardingCase) {
  const items = caseItems(db, k.id);
  return { done: items.filter((i) => i.done_at).length, total: items.length };
}

/** What still keeps a case open. */
export function openPoints(db: Database, k: OffboardingCase): string[] {
  const p = caseProgress(db, k);
  return [
    ...(p.done < p.total ? [`${p.total - p.done} clearance ${p.total - p.done === 1 ? "item" : "items"}`] : []),
    ...(!k.final_pay_released_on ? ["final pay"] : []),
    ...(!k.form_2316_given_on ? ["BIR Form 2316"] : []),
  ];
}

export const readyToClose = (db: Database, k: OffboardingCase) => !k.closed_at && openPoints(db, k).length === 0;

export function caseAccess(db: Database, v: Viewer, k: OffboardingCase): "hr" | "manager" | "self" | null {
  // Someone in HR sees their own case as the person does: no exit interview notes or final pay (security audit L3).
  if (k.employee_id === v.id) return "self";
  if (isHr(v)) return "hr";
  if (db.employees.find((e) => e.id === k.employee_id)?.manager_id === v.id) return "manager";
  return null;
}

export function validateFinalPay(v: Viewer, k: OffboardingCase, input: { released_on: string; amount: number }, today: string): Record<string, string> {
  if (!isHr(v)) return { body: "Admin or HR records final pay." };
  if (k.employee_id === v.id) return { body: "Someone else in admin or HR records your own final pay." };
  if (k.final_pay_released_on) return { body: "Already recorded." };
  if (!iso.test(input.released_on ?? "") || input.released_on > today) return { released_on: "The day it was paid, today or earlier." };
  if (!(input.amount >= 0)) return { amount: "The amount paid." };
  return {};
}

export function validateTick(db: Database, v: Viewer, k: OffboardingCase | undefined, item: ClearanceItem | undefined, done: boolean): Record<string, string> {
  if (!k || !item || item.case_id !== k.id) return { body: "No such clearance item." };
  if (k.closed_at) return { body: "The case is closed." };
  if (!canTick(db, v, k, item)) return { body: item.owner === "manager" ? "Their manager, admin or HR ticks this." : item.owner === "admin" ? "Admin ticks this." : "HR ticks this." };
  if (done === !!item.done_at) return { body: done ? "Already done." : "Not done yet." };
  return {};
}

export function validate2316(v: Viewer, k: OffboardingCase, givenOn: string, today: string): Record<string, string> {
  if (!isHr(v)) return { body: "Admin or HR records the 2316." };
  if (k.form_2316_given_on) return { body: "Already recorded." };
  if (!iso.test(givenOn ?? "") || givenOn > today) return { given_on: "The day they got it, today or earlier." };
  return {};
}

export function validateWithdraw(v: Viewer, r: Resignation): Record<string, string> {
  if (r.status !== "submitted") return { body: r.status === "accepted" ? "It's accepted. Talk to HR to take it back." : "Already withdrawn." };
  if (v.id !== r.employee_id && !isHr(v)) return { body: "Only you or HR withdraw it." };
  return {};
}

/** Separated people with no case: a dismissal or failed probation decided elsewhere. */
export const separatedWithoutCase = (db: Database, today: string) =>
  db.employees.filter((e) => e.end_date && e.separation_reason && e.end_date >= addDays(today, -FINAL_PAY_DAYS) && !db.offboarding_cases.some((k) => k.employee_id === e.id));

// ---- Assets -----------------------------------------------------------------------------------

export interface AssetInput { kind: AssetKind; name: string; serial?: string | null; value: number; employee_id?: string | null; issued_on?: string | null }

export function validateAsset(db: Database, input: AssetInput, id?: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!input.name?.trim()) e.name = "Name it: make and model.";
  if (!(input.value >= 0)) e.value = "Its value, 0 or more.";
  if (input.serial?.trim() && db.assets.some((a) => a.id !== id && a.serial?.toLowerCase() === input.serial!.trim().toLowerCase())) e.serial = "Another asset has this serial number.";
  if (input.employee_id && !db.employees.some((x) => x.id === input.employee_id && x.status !== "offboarded")) e.employee_id = "Choose someone still with the company.";
  if (input.employee_id && !iso.test(input.issued_on ?? "")) e.issued_on = "When they got it.";
  return e;
}

/** Return items left open when final pay goes out: the value, and what deducting it would take. */
export const unreturnedNote = (a: Asset) => `Value ${peso(a.value)}. Deducting it from final pay needs their written authorization (Art. 113), and for loss or damage, a hearing and proof (Arts. 114 and 115).`;

// ---- Certificate of employment ------------------------------------------------------------------

export const coeDue = (r: CoeRequest) => addDays(r.requested_at.slice(0, 10), COE_DAYS);

export function validateCoe(db: Database, v: Viewer, employeeId: string, input: { purpose: string; include_pay?: boolean }): Record<string, string> {
  if (employeeId !== v.id && !isHr(v)) return { body: "Ask for your own certificate. HR records requests for others." };
  if (!db.employees.some((e) => e.id === employeeId)) return { employee_id: "Choose the person." };
  if ((input.purpose ?? "").trim().length < 3) return { purpose: "What it's for: a loan, a visa, a new job." };
  if (db.coe_requests.some((r) => r.employee_id === employeeId && !r.issued_at)) return { body: "A request is already with HR." };
  return {};
}

const dateLong = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const long = (d: string) => dateLong.format(new Date(`${d}T00:00:00Z`));

/** Positions held, oldest first, from the employment history. */
export function positions(db: Database, e: Employee) {
  const events = db.employment_events.filter((x) => x.employee_id === e.id && x.job_title && x.kind !== "separated").sort((a, b) => a.effective_date.localeCompare(b.effective_date));
  const out: { title: string; from: string }[] = [];
  for (const x of events) if (!out.length || out[out.length - 1].title !== x.job_title) out.push({ title: x.job_title!, from: x.effective_date });
  if (!out.length || out[out.length - 1].title !== e.job_title) out.push({ title: e.job_title, from: out.length ? e.start_date : e.start_date });
  return out;
}

/** The certificate's text. States positions and dates, the pay only when asked, never the reason for leaving. */
export function coeText(db: Database, r: CoeRequest, number: string, issuedOn: string, issuer: Employee): string {
  const companyName = db.organization?.legal_name ?? db.organization?.name ?? "the company";
  const e = db.employees.find((x) => x.id === r.employee_id)!;
  const ps = positions(db, e);
  const current = !e.end_date || e.end_date >= issuedOn;
  const until = current ? "to the present" : `to ${long(e.end_date!)}`;
  const roles = ps.length === 1 ? `as ${ps[0].title}` : `in the following positions: ${ps.map((p, i) => `${p.title} (from ${long(p.from)}${i < ps.length - 1 ? ` to ${long(addDays(ps[i + 1].from, -1))}` : ""})`).join("; ")}`;
  const comp = db.compensation.find((c) => c.employee_id === e.id);
  const pay = r.include_pay && comp ? ` ${current ? "Their" : "Their last"} basic monthly salary ${current ? "is" : "was"} ${peso(comp.pay_basis === "monthly" ? comp.rate : comp.rate * 8 * 261 / 12)}.` : "";
  return [
    `CERTIFICATE OF EMPLOYMENT`,
    `No. ${number}`,
    ``,
    `This is to certify that ${legalName(e).toUpperCase()} ${current ? "has been" : "was"} employed by ${companyName} from ${long(e.start_date)} ${until}, ${roles}.${pay}`,
    ``,
    `This certificate is issued on ${long(issuedOn)} upon their request, for ${r.purpose.trim().replace(/\.$/, "")}.`,
    ``,
    displayName(issuer),
    issuer.job_title,
  ].join("\n");
}

export const coeNumber = (db: Database, year: string) => `COE-${year}-${String(db.coe_requests.filter((r) => r.number?.startsWith(`COE-${year}-`)).length + 1).padStart(4, "0")}`;

// ---- What needs someone ---------------------------------------------------------------------------

export function offboardingAlerts(db: Database, v: Employee, today: string) {
  const out: { text: string; link: string; late?: boolean }[] = [];
  const hr = isHr(v);
  if (hr) {
    for (const r of db.resignations.filter((x) => x.status === "submitted")) {
      const e = db.employees.find((x) => x.id === r.employee_id)!;
      out.push({ text: `${displayName(e)} resigned, letter dated ${formatDate(r.letter_date)}, last day ${formatDate(r.proposed_last_day)}${r.short_notice ? " (asks for a shorter notice)" : ""}. Accept it.`, link: "/offboarding" });
    }
    for (const k of db.offboarding_cases.filter((x) => !x.closed_at && !x.final_pay_released_on && x.final_pay_due <= addDays(today, WARN_DAYS))) {
      const e = db.employees.find((x) => x.id === k.employee_id)!;
      const late = k.final_pay_due < today;
      out.push({ text: `${displayName(e)}'s final pay ${late ? `was due ${formatDate(k.final_pay_due)}, ${daysBetween(k.final_pay_due, today)} days ago` : `is due ${formatDate(k.final_pay_due)}`}. Clearance can't hold it.`, link: `/offboarding/${k.id}`, late });
    }
    for (const r of db.coe_requests.filter((x) => !x.issued_at)) {
      const e = db.employees.find((x) => x.id === r.employee_id)!;
      const late = coeDue(r) < today;
      out.push({ text: `${displayName(e)} asked for a certificate of employment, due ${formatDate(coeDue(r))}.`, link: "/offboarding", late });
    }
    for (const e of separatedWithoutCase(db, today)) out.push({ text: `${displayName(e)} was separated (${REASON_LABEL[e.separation_reason!].toLowerCase()}, last day ${formatDate(e.end_date!)}) without an offboarding case.`, link: "/offboarding" });
  }
  for (const k of db.offboarding_cases.filter((x) => !x.closed_at)) {
    const e = db.employees.find((x) => x.id === k.employee_id)!;
    if (hr) continue;
    const mine = caseItems(db, k.id).filter((i) => !i.done_at && canTick(db, v, k, i));
    if (mine.length) out.push({ text: `${displayName(e)} leaves ${formatDate(k.last_day)}. ${mine.length} clearance ${mine.length === 1 ? "item is" : "items are"} yours.`, link: `/offboarding/${k.id}` });
  }
  return out;
}
