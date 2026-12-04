// The company account: sign-up, sign-in discovery, profile, single sign-on, billing, announcements (docs/saas.md).
// Same rules as the web app: lib/saas.ts, lib/tenants.ts, lib/announcements.ts.
import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { z } from "zod";
import {
  accountBanner, accountState, discover, domainOf, hasRecord, planChange, PLANS, priceMonth, txtRecord, validateDomain, validatePlanChange, validateSso,
} from "@/lib/saas";
import { allAnnouncements, buildAnnouncement, feedFor, inAudience, isLive, receiptOf, receiptSummary, validateAnnouncement, type AnnouncementInput } from "@/lib/announcements";
import { newTenantDatabase, signupNote, validateSignup } from "@/lib/tenants";
import type { Announcement, Employee, SsoDomain } from "@/lib/types";
import { privacyNotice } from "@/lib/privacy";
import { type Ctx, isPrivileged, requirePrivileged, requireScope, selfId } from "../context";
import { ApiError, conflict, forbidden, invalid, notFound } from "../errors";
import { dataMode, systemRepo } from "../repo";
import { serviceClient } from "../repo/supabase";
import { devTokensAllowed } from "../auth";
import { isoDate, isoInstant, parse, patchOf } from "../validate";

const today = (ctx: Ctx) => ctx.now.slice(0, 10);
function person(ctx: Ctx) {
  if (ctx.principal.kind !== "user") throw forbidden("A person takes this step, not an API key.");
  return ctx.principal.employee;
}
function admin(ctx: Ctx) {
  const me = person(ctx);
  if (me.role !== "admin") throw forbidden("Only admin can do this.");
  return me;
}
function check(errors: Record<string, string>) {
  if (!Object.keys(errors).length) return;
  if (errors.body && Object.keys(errors).length === 1) throw conflict(errors.body);
  throw invalid(errors);
}

// ---- Open routes: no token ----

const REGIONS = ["NCR", "CAR", "I", "II", "III", "IV-A", "IV-B", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "BARMM"] as const;
export const SignupBody = z.object({
  company_name: z.string().min(1).max(120),
  admin: z.object({ first_name: z.string().min(1).max(80), last_name: z.string().min(1).max(80), work_email: z.string().max(200), job_title: z.string().min(1).max(120) }).strict(),
  region: z.enum(REGIONS).optional(),
  captcha_token: z.string().max(4096).optional(), // Cloudflare Turnstile, required when TURNSTILE_SECRET_KEY is set
}).strict();

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const CHECK_EMAIL = { status: "check_email", message: "Check your email for a link to finish setting up your company. It expires in 24 hours." } as const;

/** Cloudflare Turnstile, when configured. Tests and local development run without it. */
async function captchaOk(token: string | undefined): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: new URLSearchParams({ secret, response: token }) });
  return res.ok && ((await res.json()) as { success?: boolean }).success === true;
}

/** Sends the email link through Supabase Auth. Opening it signs the person in, which proves they own the address. */
async function sendLink(email: string, path: string) {
  const app = process.env.PINOYHRIS_APP_URL ?? process.env.HALDEN_APP_URL;
  if (!app) throw new Error("PINOYHRIS_APP_URL is not set. See docs/api.md, \"Configuration\".");
  const { error } = await serviceClient().auth.signInWithOtp({ email, options: { emailRedirectTo: new URL(path, app).toString(), shouldCreateUser: true } });
  if (error) throw new Error(`signInWithOtp: ${error.message}`);
}

/**
 * Step 1 of sign-up (docs/security-audit.md, H4). Nothing is created yet, and the answer is the same whether or not
 * the email is already in PinoyHRIS, so the form can't be used to find out who works where or to claim someone's email.
 */
export async function signup(body: unknown, now: string) {
  const input = parse(SignupBody, body);
  if (!(await captchaOk(input.captcha_token))) throw invalid({ captcha_token: "Confirm you're not a robot, then try again." });
  const { captcha_token: _c, ...form } = input;
  const errors = validateSignup(form, new Set());
  if (Object.keys(errors).length) throw invalid(errors);
  const sys = systemRepo();
  const email = form.admin.work_email.trim().toLowerCase();
  const token = randomBytes(32).toString("base64url");
  const taken = await sys.workEmailTaken(email);
  if (!taken) {
    const expires = new Date(Date.parse(now) + 24 * 3600 * 1000).toISOString();
    await sys.savePendingSignup({ id: randomUUID(), email, token_hash: sha256(token), payload: form, created_at: now, expires_at: expires, used_at: null });
  }
  if (dataMode() === "supabase") await sendLink(email, taken ? "/signup/confirm" : `/signup/confirm?token=${encodeURIComponent(token)}`); // already in PinoyHRIS: the page just signs them in
  // Development only: there's no email, so hand back what the link would carry.
  return { ...CHECK_EMAIL, ...(dataMode() === "memory" && devTokensAllowed() ? { dev_confirm_token: token } : {}) };
}

export const ConfirmSignupBody = z.object({ token: z.string().min(20).max(200) }).strict();

/** Step 2: the person opened the link. Creates the company and links its first admin to their sign-in. */
export async function confirmSignup(body: unknown, now: string, authorization: string | null) {
  const { token } = parse(ConfirmSignupBody, body);
  const sys = systemRepo();
  const memory = dataMode() === "memory";
  let userId: string | null = null;
  let verifiedEmail: string | null = null;
  if (!memory) {
    const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (!bearer) throw new ApiError("unauthenticated", "Open the link from your email to finish signing up.");
    const { data, error } = await serviceClient().auth.getUser(bearer);
    if (error || !data.user || !data.user.email_confirmed_at) throw new ApiError("unauthenticated", "Open the link from your email to finish signing up.");
    userId = data.user.id;
    verifiedEmail = (data.user.email ?? "").toLowerCase();
  } else if (!devTokensAllowed()) {
    throw new ApiError("unauthenticated", "Development sign-up is turned off here.");
  }
  const pending = await sys.takePendingSignup(sha256(token), now);
  if (!pending || (verifiedEmail !== null && verifiedEmail !== pending.email)) throw new ApiError("not_found", "This link has expired or was already used. Sign up again.");
  const form = parse(SignupBody, pending.payload);
  if (await sys.workEmailTaken(pending.email)) throw conflict("This email is already in PinoyHRIS. Sign in instead.");
  const orgId = memory ? `org-${randomBytes(5).toString("hex")}` : randomUUID();
  const adminId = memory ? `${orgId}-e1` : randomUUID();
  const db = newTenantDatabase(form, orgId, adminId, now, memory ? undefined : () => randomUUID());
  await sys.createTenant(db);
  if (userId) await sys.linkUser(orgId, adminId, userId);
  return {
    organization: db.organization, admin: db.employees[0], note: signupNote(form),
    ...(memory ? { dev_token: `dev:${adminId}` } : {}),
  };
}

export const DiscoverBody = z.object({ email: z.string().min(3).max(200) }).strict();
export async function discoverSignIn(body: unknown) {
  const { email } = parse(DiscoverBody, body);
  const hit = await systemRepo().findDomain(domainOf(email));
  return discover(hit ? [hit] : [], email);
}

// ---- The company ----

export async function getOrganization(ctx: Ctx) {
  requireScope(ctx, "employees:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const state = accountState(db.organization, db.invoices, today(ctx));
  const priv = isPrivileged(ctx);
  const { billing_email, tin, ...pub } = db.organization;
  return { ...(priv ? db.organization : pub), state, banner: priv ? accountBanner(db.organization, db.invoices, today(ctx)) : null };
}

export const OrganizationBody = z.object({
  name: z.string().min(2).max(120), legal_name: z.string().min(2).max(200).nullable(), tin: z.string().regex(/^\d{3}-\d{3}-\d{3}-\d{3,5}$/, "Like 009-321-457-000.").nullable(), billing_email: z.string().email().nullable(),
  dpo_name: z.string().trim().min(2).max(120).nullable(), dpo_email: z.string().email().nullable(), privacy_notes: z.string().trim().max(4000).nullable(),
}).partial().strict();
export async function updateOrganization(ctx: Ctx, body: unknown) {
  admin(ctx);
  const patch = parse(OrganizationBody, body);
  return ctx.repo.updateOrganization(ctx.orgId, patch);
}

// ---- Privacy notice (Data Privacy Act, Sec. 16; docs/privacy.md) ----

/** What the company collects about its people, why, who receives it and how long it's kept, with the DPO to contact. */
export async function getPrivacyNotice(ctx: Ctx) {
  requireScope(ctx, "employees:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const me = ctx.principal.kind === "user" ? ctx.principal.employee : null;
  return { ...privacyNotice(db), acknowledged_at: me ? db.employees.find((e) => e.id === me.id)?.privacy_ack_at ?? null : null };
}

/** The person says they've read the notice. Recorded once; reading it again changes nothing. */
export async function acknowledgePrivacy(ctx: Ctx) {
  if (ctx.principal.kind !== "user") throw forbidden("Only the person can acknowledge the notice.");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const emp = db.employees.find((e) => e.id === selfId(ctx));
  if (!emp) throw notFound("Employee");
  if (emp.privacy_ack_at) return { privacy_ack_at: emp.privacy_ack_at };
  const [row] = await ctx.repo.update("employees", "id", emp.id, { privacy_ack_at: ctx.now });
  return { privacy_ack_at: row.privacy_ack_at ?? ctx.now };
}

// ---- Single sign-on ----

/** Looks up a domain's TXT records. Tests replace it. */
let lookupTxt: (domain: string) => Promise<string[][]> = (d) => resolveTxt(d).catch(() => []);
export const setTxtLookup = (fn: typeof lookupTxt) => { lookupTxt = fn; };

const domainView = (d: SsoDomain) => ({ ...d, record: { type: "TXT", host: d.domain, value: txtRecord(d) } });

export async function getSso(ctx: Ctx) {
  admin(ctx);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const o = db.organization;
  return {
    provider: o.sso_provider, saml_metadata_url: o.saml_metadata_url, tenant_id: o.sso_provider === "microsoft" ? o.sso_idp_id : null,
    saml_ready: o.sso_provider === "saml" ? !!o.sso_idp_id : null, required: o.sso_required, domains: db.sso_domains.map(domainView),
  };
}

export const SsoBody = z.object({ provider: z.enum(["password", "google", "microsoft", "saml"]), saml_metadata_url: z.string().max(500).nullable().optional(), tenant_id: z.string().max(64).nullable().optional(), required: z.boolean().default(false) }).strict();
export async function putSso(ctx: Ctx, body: unknown) {
  const me = admin(ctx);
  const input = parse(SsoBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateSso(db.organization, db.sso_domains, me, input));
  const o = db.organization;
  // Microsoft: the admin's tenant id. SAML: the provider id PinoyHRIS support sets when it registers the metadata, kept while the URL stays the same.
  const idp = input.provider === "microsoft" ? input.tenant_id!.trim().toLowerCase()
    : input.provider === "saml" && o.sso_provider === "saml" && o.saml_metadata_url === input.saml_metadata_url ? o.sso_idp_id : null;
  await ctx.repo.updateOrganization(ctx.orgId, { sso_provider: input.provider, saml_metadata_url: input.provider === "saml" ? input.saml_metadata_url! : null, sso_idp_id: idp, sso_required: input.required });
  return getSso(ctx);
}

export const DomainBody = z.object({ domain: z.string().min(3).max(253) }).strict();
export async function addDomain(ctx: Ctx, body: unknown) {
  const me = admin(ctx);
  const { domain } = parse(DomainBody, body);
  const d = domain.trim().toLowerCase().replace(/^@/, "");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const elsewhere = await systemRepo().findDomain(d);
  const known = [...db.sso_domains, ...(elsewhere ? elsewhere.domains.filter((x) => x.domain === d) : [])];
  check(validateDomain(known, ctx.orgId, d));
  const row: SsoDomain = { id: ctx.repo.newId("ssod"), organization_id: ctx.orgId, domain: d, token: randomBytes(12).toString("hex"), verified_at: null, added_by: me.id, added_at: ctx.now };
  return domainView(await ctx.repo.insert("sso_domains", row));
}

export async function removeDomain(ctx: Ctx, domain: string) {
  admin(ctx);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const d = db.sso_domains.find((x) => x.domain === domain.toLowerCase());
  if (!d) throw notFound("Domain");
  if (d.verified_at && db.organization.sso_provider !== "password" && db.sso_domains.filter((x) => x.verified_at).length === 1) {
    throw conflict("Switch sign-in back to email and password before removing the last verified domain.");
  }
  await ctx.repo.remove("sso_domains", "id", [d.id]);
  return { removed: d.domain };
}

export async function verifyDomain(ctx: Ctx, domain: string) {
  admin(ctx);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const d = db.sso_domains.find((x) => x.domain === domain.toLowerCase());
  if (!d) throw notFound("Domain");
  if (d.verified_at) return domainView(d);
  if (!hasRecord(await lookupTxt(d.domain), d)) throw conflict(`PinoyHRIS doesn't see the TXT record yet. Add ${txtRecord(d)} at ${d.domain}; DNS changes can take up to an hour.`);
  const [row] = await ctx.repo.update("sso_domains", "id", d.id, { verified_at: ctx.now });
  return domainView(row);
}

// ---- Billing ----

export async function getBilling(ctx: Ctx) {
  admin(ctx);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const o = db.organization;
  const month = today(ctx).slice(0, 7);
  return {
    plan: o.plan, next_plan: o.next_plan, plans: PLANS, state: accountState(o, db.invoices, today(ctx)), trial_ends_on: o.trial_ends_on,
    this_month: priceMonth(db, o, month), invoices: [...db.invoices].sort((a, b) => b.month.localeCompare(a.month)),
  };
}

export const PlanBody = z.object({ plan: z.enum(["standard", "plus"]) }).strict();
export async function putPlan(ctx: Ctx, body: unknown) {
  admin(ctx);
  const { plan } = parse(PlanBody, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validatePlanChange(db.organization, plan, today(ctx)));
  await ctx.repo.updateOrganization(ctx.orgId, planChange(db.organization, plan, today(ctx)));
  return getBilling(ctx);
}

export async function listInvoices(ctx: Ctx) {
  admin(ctx);
  const db = await ctx.repo.snapshot(ctx.orgId);
  return { data: [...db.invoices].sort((a, b) => b.month.localeCompare(a.month)) };
}

// ---- Announcements ----

const audience = z.object({ location_ids: z.array(z.string()).default([]), department_ids: z.array(z.string()).default([]), client_ids: z.array(z.string()).default([]) }).strict();
export const AnnouncementBody = z.object({
  title: z.string().max(200), body: z.string().max(10000), audience: audience.default({ location_ids: [], department_ids: [], client_ids: [] }), pinned: z.boolean().default(false),
  requires_ack: z.boolean().default(false), publish_at: isoInstant.nullable().optional(), expires_on: isoDate.nullable().optional(), draft: z.boolean().default(false),
}).strict();

function forPerson(db: Awaited<ReturnType<Ctx["repo"]["snapshot"]>>, a: Announcement, e: Employee) {
  const r = receiptOf(db, a, e.id);
  return { ...a, read_at: r?.read_at ?? null, acknowledged_at: r?.acknowledged_at ?? null };
}

export const AnnouncementsQuery = z.object({ all: z.enum(["true", "false"]).optional() });
export async function listAnnouncements(ctx: Ctx, query: unknown) {
  requireScope(ctx, "employees:read");
  const q = parse(AnnouncementsQuery, query);
  const db = await ctx.repo.snapshot(ctx.orgId);
  if (q.all === "true") {
    if (!isPrivileged(ctx)) throw forbidden("Only admin and HR see every announcement.");
    return { data: allAnnouncements(db).map((a) => { const s = receiptSummary(db, a); return { ...a, audience_size: s.audience.length, read: s.read.length, acknowledged: s.acked.length }; }) };
  }
  const me = person(ctx);
  return { data: feedFor(db, me, ctx.now).map((a) => forPerson(db, a, me)) };
}

export async function createAnnouncement(ctx: Ctx, body: unknown) {
  const me = person(ctx);
  const input = parse(AnnouncementBody, body) as AnnouncementInput;
  const db = await ctx.repo.snapshot(ctx.orgId);
  check(validateAnnouncement(db, me, input, ctx.now));
  return ctx.repo.insert("announcements", buildAnnouncement(input, ctx.repo.newId("ann"), ctx.orgId, me.id, ctx.now));
}

export async function updateAnnouncement(ctx: Ctx, id: string, body: unknown) {
  const me = person(ctx);
  const patch = parse(patchOf(AnnouncementBody), body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const a = db.announcements.find((x) => x.id === id);
  if (!a) throw notFound("Announcement");
  const merged = { ...a, ...patch, audience: patch.audience ?? a.audience } as AnnouncementInput;
  check(validateAnnouncement(db, me, merged, ctx.now));
  const [row] = await ctx.repo.update("announcements", "id", id, { ...patch, updated_at: ctx.now } as Partial<Announcement>);
  return row;
}

async function receipt(ctx: Ctx, id: string, ack: boolean) {
  const me = person(ctx);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const a = db.announcements.find((x) => x.id === id);
  if (!a || !isLive(a, ctx.now) || !inAudience(a, me)) throw notFound("Announcement");
  if (ack && !a.requires_ack) throw conflict("This one doesn't ask for an acknowledgement.");
  const r = receiptOf(db, a, me.id);
  if (!r) await ctx.repo.insert("announcement_receipts", { id: ctx.repo.newId("ar"), organization_id: ctx.orgId, announcement_id: id, employee_id: me.id, read_at: ctx.now, acknowledged_at: ack ? ctx.now : null });
  else if (ack && !r.acknowledged_at) await ctx.repo.update("announcement_receipts", "id", r.id, { acknowledged_at: ctx.now });
  return forPerson(await ctx.repo.snapshot(ctx.orgId), a, me);
}
export const markRead = (ctx: Ctx, id: string) => receipt(ctx, id, false);
export const acknowledge = (ctx: Ctx, id: string) => receipt(ctx, id, true);

export async function receipts(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "employees:read");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const a = db.announcements.find((x) => x.id === id);
  if (!a) throw notFound("Announcement");
  const s = receiptSummary(db, a);
  const ids = (xs: Employee[]) => xs.map((e) => e.id);
  return { audience: s.audience.length, read: s.read.length, acknowledged: s.acked.length, not_read: ids(s.notRead), not_acknowledged: ids(s.notAcked) };
}

// ---- Read-only accounts ----

/** Refuses a change while the account is read-only or cancelled. Routes marked `whileReadOnly` skip this. */
export async function assertWritable(ctx: Ctx) {
  const db = await ctx.repo.snapshot(ctx.orgId);
  const s = accountState(db.organization, db.invoices, today(ctx));
  if (s === "read_only" || s === "cancelled") {
    throw new ApiError("payment_required", s === "cancelled" ? "This account is cancelled. You can still read and export." : db.organization.status === "trial" ? "The trial has ended. Admin chooses a plan under Company settings, Billing." : "An invoice is unpaid, so Halden is read-only. Admin can pay it under Company settings, Billing.");
  }
}
