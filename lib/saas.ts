// The company account: plans and invoices, the account's state, single sign-on rules (docs/saas.md).

import type { Database, Employee, Invoice, Organization, PlanId, SsoDomain, SsoProvider } from "./types";
import { addDays, daysBetween, formatDate } from "./format";

export const TRIAL_DAYS = 30;
export const DUE_DAYS = 15;
export const READ_ONLY_AFTER_DAYS = 30;
export const VAT_RATE = 0.12;
export const EXPORT_DAYS = 90;

export const PLANS: Record<PlanId, { label: string; price: number; minimum: number; requireSso: boolean; blurb: string }> = {
  standard: { label: "Standard", price: 150, minimum: 3000, requireSso: false, blurb: "Everything in PinoyHRIS." },
  plus: { label: "Plus", price: 220, minimum: 10000, requireSso: true, blurb: "Everything, plus requiring single sign-on and priority support." },
};
export const PROVIDER_LABEL: Record<SsoProvider, string> = { password: "Email and password", google: "Google Workspace", microsoft: "Microsoft Entra ID", saml: "SAML 2.0" };

const r2 = (n: number) => Math.round(n * 100) / 100;
const iso = /^\d{4}-\d{2}-\d{2}$/;
const monthStart = (m: string) => `${m}-01`;
export const monthEnd = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
export const prevMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`; };
export const nextMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };

// ---- Seats and invoices ------------------------------------------------------------------

/** Everyone employed on at least one day of the month, contractors included. Not people who haven't started. */
export const seatsFor = (db: Pick<Database, "employees">, month: string) =>
  db.employees.filter((e) => e.start_date <= monthEnd(month) && (!e.end_date || e.end_date >= monthStart(month)));

/** The share of a month after the trial: 0 inside it, 1 for a full month after it. */
export function billableShare(org: Organization, month: string): number {
  const start = monthStart(month), end = monthEnd(month);
  if (org.trial_ends_on >= end) return 0;
  if (org.trial_ends_on < start) return 1;
  return daysBetween(org.trial_ends_on, end) / (daysBetween(start, end) + 1);
}

export function priceMonth(db: Pick<Database, "employees">, org: Organization, month: string, plan: PlanId = org.plan) {
  const seats = seatsFor(db, month).length;
  const p = PLANS[plan];
  const share = billableShare(org, month);
  const subtotal = r2(Math.max(seats * p.price, p.minimum) * share);
  const vat = r2(subtotal * VAT_RATE);
  return { month, plan, seats, unit_price: p.price, share, subtotal, vat, total: r2(subtotal + vat) };
}

export const invoiceNumber = (invoices: Invoice[], month: string) => `HLD-${month.replace("-", "")}-${String(invoices.filter((i) => i.month === month).length + 1).padStart(4, "0")}`;

/** The invoice for a month, issued on the 1st after it and due 15 days later. Nothing for a month inside the trial. */
export function buildInvoice(db: Pick<Database, "employees">, org: Organization, month: string, id: string, number: string): Invoice | null {
  const p = priceMonth(db, org, month);
  if (p.subtotal === 0) return null;
  const issued = monthStart(nextMonth(month));
  return { id, organization_id: org.id, number, month, plan: p.plan, seats: p.seats, unit_price: p.unit_price, subtotal: p.subtotal, vat: p.vat, total: p.total, issued_on: issued, due_on: addDays(issued, DUE_DAYS), paid_on: null };
}

/** Months that ended and have no invoice yet: the monthly job issues these. */
export function monthsToInvoice(org: Organization, invoices: Invoice[], today: string): string[] {
  const out: string[] = [];
  const last = prevMonth(today.slice(0, 7));
  for (let m = org.created_at.slice(0, 7); m <= last; m = nextMonth(m)) if (!invoices.some((i) => i.month === m)) out.push(m);
  return out;
}

// ---- The account's state -----------------------------------------------------------------

export type AccountState = "trial" | "active" | "past_due" | "read_only" | "cancelled";
export const STATE_LABEL: Record<AccountState, string> = { trial: "Trial", active: "Active", past_due: "Past due", read_only: "Read-only", cancelled: "Cancelled" };

export function accountState(org: Organization, invoices: Invoice[], today: string): AccountState {
  if (org.status === "cancelled") return "cancelled";
  if (today <= org.trial_ends_on) return "trial";
  if (org.status === "trial") return "read_only"; // the trial ended without a plan
  const unpaid = invoices.filter((i) => !i.paid_on && i.due_on < today).sort((a, b) => a.due_on.localeCompare(b.due_on))[0];
  if (!unpaid) return "active";
  return addDays(unpaid.due_on, READ_ONLY_AFTER_DAYS) < today ? "read_only" : "past_due";
}

export const canChange = (s: AccountState) => s !== "read_only" && s !== "cancelled";

/** What admins see at the top of every page, or nothing. */
export function accountBanner(org: Organization, invoices: Invoice[], today: string): { text: string; severity: "info" | "warn" | "danger" } | null {
  const s = accountState(org, invoices, today);
  const unpaid = invoices.filter((i) => !i.paid_on && i.due_on < today);
  const owed = r2(unpaid.reduce((n, i) => n + i.total, 0));
  const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (s === "trial") {
    const left = daysBetween(today, org.trial_ends_on);
    if (left > 7) return null;
    return { severity: org.status === "trial" ? "warn" : "info", text: org.status === "trial" ? `Your trial ends ${formatDate(org.trial_ends_on)}, in ${left} ${left === 1 ? "day" : "days"}. Choose a plan to keep making changes.` : `Your trial ends ${formatDate(org.trial_ends_on)}. Billing on the ${PLANS[org.plan].label} plan starts the day after.` };
  }
  if (s === "past_due") return { severity: "warn", text: `${peso(owed)} is past due. Pay by ${formatDate(addDays(unpaid[0].due_on, READ_ONLY_AFTER_DAYS))} to keep making changes.` };
  if (s === "read_only") return { severity: "danger", text: org.status === "trial" ? "The trial has ended. Everything is read-only until you choose a plan; people can still record their time." : `${peso(owed)} is unpaid, so Halden is read-only. People can still record their time and see their payslips.` };
  if (s === "cancelled") return { severity: "danger", text: `Cancelled. Export what you need by ${formatDate(addDays(org.cancelled_on!, EXPORT_DAYS))}; after that the data is deleted.` };
  return null;
}

export function validatePlanChange(org: Organization, plan: PlanId, today: string): Record<string, string> {
  if (org.status === "cancelled") return { body: "The account is cancelled." };
  if (plan === org.plan && org.status === "active" && !org.next_plan) return { body: `You're on ${PLANS[plan].label} already.` };
  if (!PLANS[plan].requireSso && org.sso_required) return { plan: "Turn off \"require single sign-on\" first. Standard doesn't include it." };
  if (!iso.test(today)) return { body: "Bad date." };
  return {};
}

/** Choosing a plan: in the trial it applies at once; later, from the next invoice. */
export function planChange(org: Organization, plan: PlanId, today: string): Partial<Organization> {
  if (org.status === "trial" || today <= org.trial_ends_on) return { plan, next_plan: null, status: "active" };
  return plan === org.plan ? { next_plan: null } : { next_plan: plan };
}

// ---- Single sign-on ---------------------------------------------------------------------

export const FREE_DOMAINS = new Set(["gmail.com", "googlemail.com", "yahoo.com", "yahoo.com.ph", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com", "gmx.com", "zoho.com", "ymail.com"]);
export const domainOf = (email: string) => email.trim().toLowerCase().split("@")[1] ?? "";

export function validateDomain(all: Pick<SsoDomain, "domain" | "organization_id">[], orgId: string, raw: string): Record<string, string> {
  const d = raw.trim().toLowerCase().replace(/^@/, "");
  if (!/^(?=.{4,253}$)([a-z0-9](-?[a-z0-9])*\.)+[a-z]{2,}$/.test(d)) return { domain: "A domain like yourcompany.ph, without https:// or a path." };
  if (FREE_DOMAINS.has(d)) return { domain: "A free email domain can't be used for single sign-on." };
  const taken = all.find((x) => x.domain === d);
  if (taken) return { domain: taken.organization_id === orgId ? "Already added." : "Another company has claimed this domain. Contact PinoyHRIS support if it's yours." };
  return {};
}

export const txtRecord = (d: Pick<SsoDomain, "token">) => `pinoyhris-verify=${d.token}`;
/** Records handed out before the rename still verify. */
const legacyTxtRecord = (d: Pick<SsoDomain, "token">) => `halden-verify=${d.token}`;
/** True when the domain's DNS has the TXT record. */
export const hasRecord = (txt: string[][], d: Pick<SsoDomain, "token">) => txt.some((chunks) => { const v = chunks.join("").trim(); return v === txtRecord(d) || v === legacyTxtRecord(d); });

export const verifiedDomains = (domains: SsoDomain[]) => domains.filter((d) => d.verified_at).map((d) => d.domain);

export interface SsoInput { provider: SsoProvider; saml_metadata_url?: string | null; tenant_id?: string | null; required?: boolean }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A metadata URL that's safe to fetch from PinoyHRIS's servers (security audit L6): https on the default port, a public
 * host name, no credentials, no IP address. Whatever fetches it must still check the address the name resolves to
 * and follow no redirects (docs/security-audit.md).
 */
export function publicHttpsUrl(raw: string | null | undefined): boolean {
  let u: URL;
  try { u = new URL((raw ?? "").trim()); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host) || /^0x/i.test(host)) return false; // IP literals, bare names
  return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(host);
}

export function validateSso(org: Organization, domains: SsoDomain[], me: Pick<Employee, "work_email" | "role">, input: SsoInput): Record<string, string> {
  if (me.role !== "admin") return { body: "Admin sets how people sign in." };
  const verified = verifiedDomains(domains);
  if (input.provider !== "password" && !verified.length) return { provider: "Verify a domain first, so PinoyHRIS knows whose accounts to send there." };
  if (input.provider === "saml" && !publicHttpsUrl(input.saml_metadata_url)) return { saml_metadata_url: "Your identity provider's public metadata URL, starting with https://." };
  if (input.provider === "microsoft" && !UUID.test((input.tenant_id ?? "").trim())) return { tenant_id: "Your Microsoft Entra tenant ID, like 72f988bf-86f1-41af-91ab-2d7cd011db47. Find it in the Entra admin center, Overview." };
  if (input.required) {
    if (input.provider === "password") return { required: "Choose a provider to require." };
    if (!PLANS[org.plan].requireSso) return { required: "Requiring single sign-on comes with Plus." };
    if (!verified.includes(domainOf(me.work_email))) return { required: "Sign in with an email on a verified domain first, so you don't lock yourself out." };
  }
  return {};
}

/** How an email signs in. Never says whether the email belongs to anyone, or which company owns its domain (security audit L2). */
export function discover(orgs: { org: Organization; domains: SsoDomain[] }[], email: string): { method: "sso"; provider: Exclude<SsoProvider, "password"> } | { method: "password" } {
  const d = domainOf(email);
  for (const { org, domains } of orgs) {
    if (org.sso_provider !== "password" && verifiedDomains(domains).includes(d)) return { method: "sso", provider: org.sso_provider };
  }
  return { method: "password" };
}

/** Whether a password sign-in is allowed for this email in this company. */
export const passwordAllowed = (org: Organization, domains: SsoDomain[], email: string) => !(org.sso_required && org.sso_provider !== "password" && verifiedDomains(domains).includes(domainOf(email)));

/** What the identity provider says about the person signing in (docs/security-audit.md, H2). */
export interface SsoIdentity {
  provider: string; // Supabase's name: "google", "azure", or "sso:<provider id>" for SAML
  email: string;
  emailVerified: boolean;
  tenantId: string | null; // Microsoft only: the Entra tenant the account belongs to
}

/**
 * Why this sign-in can't be linked to an employee of this company, or null when it can. The provider must be the
 * one the company chose, the email verified by it, and for Microsoft the account must come from the company's own
 * tenant (another tenant can put any email on an account). SAML must come through the provider PinoyHRIS set up for it.
 */
export function ssoIdentityProblem(org: Pick<Organization, "sso_provider" | "sso_idp_id">, id: SsoIdentity): string | null {
  const wrong = `Sign in with ${PROVIDER_LABEL[org.sso_provider]}, your company's provider.`;
  if (org.sso_provider === "password") return "This company signs in with a password.";
  if (org.sso_provider === "google" && id.provider !== "google") return wrong;
  if (org.sso_provider === "microsoft") {
    if (id.provider !== "azure") return wrong;
    if (!org.sso_idp_id || (id.tenantId ?? "").toLowerCase() !== org.sso_idp_id.toLowerCase()) return "This Microsoft account isn't from your company's tenant.";
  }
  if (org.sso_provider === "saml") {
    if (!org.sso_idp_id) return "PinoyHRIS support is still finishing your SAML setup.";
    if (id.provider !== `sso:${org.sso_idp_id}`) return wrong;
  }
  if (!id.emailVerified) return "Your identity provider hasn't verified this email.";
  return null;
}

/** The employee an SSO sign-in belongs to: the work email matches, the domain is verified, and they haven't left. SSO never creates people. */
export function ssoEmployee(db: Pick<Database, "employees" | "sso_domains" | "organization">, email: string): Employee | { refused: string } {
  if (db.organization.sso_provider === "password") return { refused: "This company signs in with a password." };
  if (!verifiedDomains(db.sso_domains).includes(domainOf(email))) return { refused: "This email's domain isn't verified for single sign-on." };
  const e = db.employees.find((x) => x.work_email.toLowerCase() === email.trim().toLowerCase());
  if (!e) return { refused: "No employee has this work email. Ask HR to add you." };
  if (e.status === "offboarded") return { refused: "This employee no longer has access." };
  return e;
}
