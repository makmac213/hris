// SaaS basics: companies, single sign-on, plans and invoices, read-only accounts, announcements (docs/saas.md).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { seed, TODAY } from "@/lib/mock-data";
import {
  accountBanner, accountState, billableShare, buildInvoice, discover, monthsToInvoice, passwordAllowed, planChange, priceMonth, seatsFor, ssoEmployee, validateDomain, validatePlanChange, validateSso,
} from "@/lib/saas";
import { feedFor, inAudience, receiptSummary, unreadFor, validateAnnouncement } from "@/lib/announcements";
import { newTenantDatabase, validateSignup } from "@/lib/tenants";
import type { Invoice, Organization } from "@/lib/types";
import { handle } from "@/lib/server/http";
import { resetMemoryRepo } from "@/lib/server/repo";
import { setTxtLookup } from "@/lib/server/services/saas";

const NOW = `${TODAY}T02:00:00.000Z`;
const emp = (id: string) => seed.employees.find((e) => e.id === id)!;
const org = (patch: Partial<Organization> = {}): Organization => ({ ...seed.organization, ...patch });

test("seats: everyone employed on at least one day of the month, not people who haven't started", () => {
  const nov = seatsFor(seed, "2026-11").map((e) => e.id);
  assert.ok(nov.includes("e52"), "left Nov 14");
  assert.ok(nov.includes("e35"), "started Nov 17");
  assert.ok(!nov.includes("e34"), "starts Dec 1");
  assert.ok(!nov.includes("e38"), "left in September");
  assert.ok(nov.includes("e18"), "contractors count");
});

test("prices: per seat or the minimum, plus 12% VAT; the trial isn't billed", () => {
  const p = priceMonth(seed, org(), "2026-10");
  assert.equal(p.subtotal, Math.max(p.seats * 220, 10000));
  assert.equal(p.vat, Math.round(p.subtotal * 0.12 * 100) / 100);
  const small = { employees: seed.employees.slice(0, 5) };
  assert.equal(priceMonth(small, org({ plan: "standard" }), "2026-10").subtotal, 3000, "the Standard minimum");
  assert.equal(billableShare(org({ trial_ends_on: "2026-12-10" }), "2026-11"), 0);
  assert.equal(billableShare(org({ trial_ends_on: "2026-11-15" }), "2026-11"), 15 / 30, "the days after the trial");
  assert.equal(buildInvoice(seed, org({ trial_ends_on: "2026-12-10" }), "2026-11", "i", "n"), null);
  const inv = buildInvoice(seed, org(), "2026-11", "i", "n")!;
  assert.deepEqual([inv.issued_on, inv.due_on], ["2026-12-01", "2026-12-16"]);
  assert.ok(monthsToInvoice(org(), seed.invoices, "2026-12-01").includes("2026-11"));
  assert.ok(!monthsToInvoice(org(), seed.invoices, "2026-12-01").includes("2026-10"));
});

test("account state: trial, past due, then read-only 30 days after the due date", () => {
  const unpaid: Invoice = { ...seed.invoices[0], id: "x", month: "2026-10", due_on: "2026-11-16", paid_on: null };
  assert.equal(accountState(org(), seed.invoices, TODAY), "active");
  assert.equal(accountState(org(), [unpaid], "2026-11-17"), "past_due");
  assert.equal(accountState(org(), [unpaid], "2026-12-16"), "past_due");
  assert.equal(accountState(org(), [unpaid], "2026-12-17"), "read_only");
  assert.equal(accountState(org({ status: "trial", trial_ends_on: "2026-12-01" }), [], TODAY), "trial");
  assert.equal(accountState(org({ status: "trial", trial_ends_on: "2026-11-20" }), [], TODAY), "read_only", "the trial ended without a plan");
  assert.match(accountBanner(org(), [unpaid], "2026-11-20")!.text, /past due\. Pay by Dec 16, 2026/);
  assert.equal(accountBanner(org(), seed.invoices, TODAY), null);
  assert.match(accountBanner(org({ status: "trial", trial_ends_on: "2026-12-01" }), [], TODAY)!.text, /in 4 days/);
});

test("plans: in the trial the choice applies at once; later from the next invoice; Standard can't require SSO", () => {
  assert.deepEqual(planChange(org({ status: "trial", trial_ends_on: "2026-12-20" }), "standard", TODAY), { plan: "standard", next_plan: null, status: "active" });
  assert.deepEqual(planChange(org(), "standard", TODAY), { next_plan: "standard" });
  assert.match(validatePlanChange(org({ sso_required: true }), "standard", TODAY).plan, /require single sign-on/);
  assert.ok(validatePlanChange(org(), "plus", TODAY).body, "already on it");
});

test("domains: one company each, never a free email domain", () => {
  assert.deepEqual(validateDomain(seed.sso_domains, "org-other", "acme.ph"), {});
  assert.match(validateDomain(seed.sso_domains, "org-other", "halden.co").domain, /Another company/);
  assert.match(validateDomain(seed.sso_domains, seed.organization.id, "halden.co").domain, /Already added/);
  assert.match(validateDomain([], "o", "gmail.com").domain, /free email/);
  assert.ok(validateDomain([], "o", "https://acme.ph/").domain);
});

test("SSO: needs a verified domain; requiring it needs Plus and an admin on the domain", () => {
  const me = emp("e04");
  assert.deepEqual(validateSso(org(), seed.sso_domains, me, { provider: "google", required: true }), {});
  assert.match(validateSso(org(), [], me, { provider: "google" }).provider, /Verify a domain/);
  assert.ok(validateSso(org(), seed.sso_domains, me, { provider: "saml", saml_metadata_url: "http://idp" }).saml_metadata_url);
  assert.match(validateSso(org({ plan: "standard" }), seed.sso_domains, me, { provider: "google", required: true }).required, /Plus/);
  assert.match(validateSso(org(), seed.sso_domains, { ...me, work_email: "marisol@gmail.com" }, { provider: "google", required: true }).required, /lock yourself out/);
  assert.ok(validateSso(org(), seed.sso_domains, emp("e10"), { provider: "google" }).body, "HR doesn't");
});

test("signing in: discovery, password off when required, and SSO links only existing people", () => {
  const o = { org: org(), domains: seed.sso_domains };
  assert.deepEqual(discover([o], "Carlo.Bautista@halden.co"), { method: "sso", provider: "google", organization: "Halden" });
  assert.deepEqual(discover([o], "someone@acme.ph"), { method: "password" });
  assert.ok(passwordAllowed(org(), seed.sso_domains, "leah.santos@halden.co"));
  assert.ok(!passwordAllowed(org({ sso_required: true }), seed.sso_domains, "leah.santos@halden.co"));
  assert.equal((ssoEmployee(seed, "LEAH.SANTOS@halden.co") as { id: string }).id, "e10");
  assert.match((ssoEmployee(seed, "victor.hale@halden.co") as { refused: string }).refused, /no longer/);
  assert.match((ssoEmployee(seed, "new.person@halden.co") as { refused: string }).refused, /Ask HR/);
});

test("sign-up: unique work email; a new company starts on a Plus trial with the defaults", () => {
  const input = { company_name: "Bayanihan Foods", admin: { first_name: "Rosa", last_name: "Lim", work_email: "rosa@bayanihan.ph", job_title: "HR Manager" } };
  assert.deepEqual(validateSignup(input, new Set()), {});
  assert.ok(validateSignup(input, new Set(["rosa@bayanihan.ph"])).work_email);
  const db = newTenantDatabase(input, "org-b", "org-b-e1", NOW);
  assert.deepEqual([db.organization.plan, db.organization.status, db.organization.trial_ends_on], ["plus", "trial", "2026-12-27"]);
  assert.equal(db.employees[0].role, "admin");
  assert.ok(db.leave_types.length && db.shift_codes.length && db.document_types.length && db.offense_types.length);
  assert.ok(db.document_types.every((t) => t.organization_id === "org-b"));
});

test("announcements: the audience, the feed and who read them", () => {
  const nw = seed.announcements.find((a) => a.id === "ann-nw-floor")!;
  assert.ok(inAudience(nw, emp("e42")));
  assert.ok(!inAudience(nw, emp("e44")), "Bluefin in Cebu");
  assert.ok(!inAudience(nw, emp("e13")), "not on a client");
  const feed = feedFor(seed, emp("e42"), NOW).map((a) => a.id);
  assert.equal(feed[0], "ann-13th", "pinned first");
  assert.ok(feed.includes("ann-nw-floor") && !feed.includes("ann-party") && !feed.includes("ann-draft-hmo"), "scheduled and draft hidden");
  assert.equal(unreadFor(seed, emp("e16"), NOW) >= 1, true);
  const s = receiptSummary(seed, seed.announcements.find((a) => a.id === "ann-code-2026")!);
  assert.ok(s.read.length > 0 && s.acked.length < s.read.length && s.notAcked.some((e) => e.id === "e16"));
  assert.ok(validateAnnouncement(seed, emp("e16"), { title: "Hi", body: "x", audience: { location_ids: [], department_ids: [], client_ids: [] } }, NOW).body);
  assert.match(validateAnnouncement(seed, emp("e10"), { title: "Sydney only", body: "For the Sydney office ops team", audience: { location_ids: ["loc-syd"], department_ids: ["dep-ops"], client_ids: [] } }, NOW).audience, /Nobody/);
});

// ---- API ----

beforeEach(() => { resetMemoryRepo(); setTxtLookup(async () => []); });
async function call(method: string, path: string, as: string | null, body?: unknown, now = NOW) {
  const headers: Record<string, string> = { ...(as ? { authorization: as.startsWith("dev:") ? `Bearer ${as}` : `Bearer dev:${as}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) };
  const res = await handle(new Request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), () => now);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("API: sign up a second company; each sees only its own", async () => {
  const s = await call("POST", "/signup", null, { company_name: "Bayanihan Foods", admin: { first_name: "Rosa", last_name: "Lim", work_email: "rosa@bayanihan.ph", job_title: "HR Manager" }, region: "VII" });
  assert.equal(s.status, 201);
  const token = s.body.dev_token;
  const mine = await call("GET", "/employees", token);
  assert.deepEqual(mine.body.data.map((e: { first_name: string }) => e.first_name), ["Rosa"]);
  assert.equal((await call("GET", "/employees/e10", token)).status, 404, "another company's person");
  assert.equal((await call("GET", "/employees", "e10")).body.data.some((e: { first_name: string }) => e.first_name === "Rosa"), false);
  const o = await call("GET", "/organization", token);
  assert.deepEqual([o.body.name, o.body.state], ["Bayanihan Foods", "trial"]);
  assert.equal((await call("POST", "/signup", null, { company_name: "Copy", admin: { first_name: "A", last_name: "B", work_email: "LEAH.SANTOS@halden.co", job_title: "X" } })).status, 422);
});

test("API: a trial that ended without a plan is read-only, except time and billing", async () => {
  const s = await call("POST", "/signup", null, { company_name: "Kalye Coffee", admin: { first_name: "Jun", last_name: "Reyes", work_email: "jun@kalye.ph", job_title: "Owner" } });
  const token = s.body.dev_token;
  const later = "2027-01-05T02:00:00.000Z";
  const r = await call("PATCH", "/organization", token, { legal_name: "Kalye Coffee Corp." }, later);
  assert.equal(r.status, 402);
  assert.match(r.body.error.message, /trial has ended/);
  assert.equal((await call("GET", "/employees", token, undefined, later)).status, 200, "reading still works");
  const plan = await call("PUT", "/billing/plan", token, { plan: "standard" }, later);
  assert.equal(plan.status, 200);
  assert.equal((await call("PATCH", "/organization", token, { legal_name: "Kalye Coffee Corp." }, later)).status, 200, "writable again");
});

test("API: claim and verify a domain, then require SSO; sign-in discovery follows", async () => {
  const add = await call("POST", "/organization/sso/domains", "e04", { domain: "halden.ph" });
  assert.equal(add.status, 201);
  assert.match(add.body.record.value, /^halden-verify=/);
  assert.equal((await call("POST", "/organization/sso/domains", "e04", { domain: "halden.co" })).status, 422, "already ours");
  assert.equal((await call("POST", "/organization/sso/domains/halden.ph/verify", "e04")).status, 409, "no record yet");
  setTxtLookup(async (d) => (d === "halden.ph" ? [[add.body.record.value]] : []));
  assert.ok((await call("POST", "/organization/sso/domains/halden.ph/verify", "e04")).body.verified_at);
  assert.equal((await call("PUT", "/organization/sso", "e10", { provider: "google", required: true })).status, 403, "HR");
  const put = await call("PUT", "/organization/sso", "e04", { provider: "microsoft", required: true });
  assert.deepEqual([put.body.provider, put.body.required], ["microsoft", true]);
  assert.deepEqual((await call("POST", "/auth/discover", null, { email: "x@halden.ph" })).body, { method: "sso", provider: "microsoft", organization: "Halden" });
  assert.deepEqual((await call("POST", "/auth/discover", null, { email: "x@nowhere.ph" })).body, { method: "password" });
  assert.equal((await call("PUT", "/billing/plan", "e04", { plan: "standard" })).status, 422, "Standard can't require SSO");
});

test("API: billing shows this month so far and the invoices; only admin", async () => {
  const b = await call("GET", "/billing", "e04");
  assert.equal(b.status, 200);
  assert.equal(b.body.this_month.month, "2026-11");
  assert.equal(b.body.invoices.length, 3);
  assert.equal((await call("GET", "/billing", "e10")).status, 403);
  const o = await call("GET", "/organization", "e16");
  assert.equal(o.body.tin, undefined, "employees don't see the TIN");
});

test("API: post an announcement for a client team; they read and acknowledge it; HR sees who hasn't", async () => {
  const a = await call("POST", "/announcements", "e10", { title: "Northwind QA calibration", body: "Calibration sessions move to Thursdays at 6 AM, after the shift.", audience: { client_ids: ["cl-northwind"] }, requires_ack: true });
  assert.equal(a.status, 201);
  assert.equal((await call("POST", "/announcements", "e42", { title: "Hello", body: "Hello everyone at Halden!" })).status, 409);
  const feed = await call("GET", "/announcements", "e42");
  assert.ok(feed.body.data.some((x: { id: string }) => x.id === a.body.id));
  assert.ok(!(await call("GET", "/announcements", "e44")).body.data.some((x: { id: string }) => x.id === a.body.id), "Bluefin");
  assert.equal((await call("POST", `/announcements/${a.body.id}/acknowledge`, "e44")).status, 404);
  assert.ok((await call("POST", `/announcements/${a.body.id}/acknowledge`, "e42")).body.acknowledged_at);
  const r = await call("GET", `/announcements/${a.body.id}/receipts`, "e10");
  assert.equal(r.body.acknowledged, 1);
  assert.ok(r.body.not_acknowledged.includes("e43") && !r.body.not_acknowledged.includes("e42"));
  assert.equal((await call("POST", "/announcements/ann-13th/acknowledge", "e42")).status, 409, "doesn't ask for one");
});
