"use client";

import { useState } from "react";
import { addSsoDomain, choosePlan, removeSsoDomain, saveSso, today, updateCompany, useCurrentUser, useDb, verifySsoDomain } from "@/lib/store";
import { accountState, domainOf, nextMonth, PLANS, priceMonth, PROVIDER_LABEL, STATE_LABEL, txtRecord, verifiedDomains, type AccountState, type SsoInput } from "@/lib/saas";
import { formatDate } from "@/lib/format";
import type { PlanId, SsoProvider } from "@/lib/types";
import { Button, EmptyState, Field } from "@/components/ui";
import { Choice, Toggle } from "@/features/payroll/SettingsDialog";
import { peso } from "@/features/benefits/Claims";

type Tab = "profile" | "signin" | "billing";
const STATE_CLASS: Record<AccountState, string> = { trial: "badge-onboarding", active: "badge-active", past_due: "badge-on_leave", read_only: "badge-danger", cancelled: "badge-offboarded" };

/** Admin: the company's profile, how people sign in, and the plan and invoices. */
export function CompanySettingsView() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [tab, setTab] = useState<Tab>("profile");
  if (me.role !== "admin") return <div className="page"><EmptyState title="Company settings are for admin" body="Ask an admin to change the company's profile, sign-in or plan." /></div>;
  const state = accountState(db.organization, db.invoices, today());
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Company settings</h1>
          <p className="muted">{db.organization.name} · {PLANS[db.organization.plan].label} plan · <span className={`badge ${STATE_CLASS[state]}`}>{STATE_LABEL[state]}</span></p>
        </div>
      </header>
      <div className="segmented-tabs case-tabs" role="tablist" aria-label="Company settings">
        {([["profile", "Profile"], ["signin", "Sign-in"], ["billing", "Billing"]] as [Tab, string][]).map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={tab === v} className={tab === v ? "st st-on" : "st"} onClick={() => setTab(v)}>{l}</button>)}
      </div>
      {tab === "profile" && <ProfileTab />}
      {tab === "signin" && <SignInTab />}
      {tab === "billing" && <BillingTab />}
    </div>
  );
}

function ProfileTab() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const o = db.organization;
  const [f, setF] = useState({ name: o.name, legal_name: o.legal_name ?? "", tin: o.tin ?? "", billing_email: o.billing_email ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const save = () => { const r = updateCompany(me.id, f); setErrors(r); setSaved(!Object.keys(r).length); };
  return (
    <section className="panel">
      {saved && <p className="callout-info">Saved.</p>}
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="Name" hint="What people see in PinoyHRIS." error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Registered name" hint="As registered with the SEC or DTI. On certificates of employment." error={errors.legal_name}>{(id, d) => <input id={id} aria-describedby={d} value={f.legal_name} onChange={(e) => setF({ ...f, legal_name: e.target.value })} />}</Field>
        <Field label="TIN" error={errors.tin}>{(id, d) => <input id={id} aria-describedby={d} value={f.tin} placeholder="009-321-457-000" onChange={(e) => setF({ ...f, tin: e.target.value })} />}</Field>
        <Field label="Billing email" hint="Where invoices go." error={errors.billing_email}>{(id, d) => <input id={id} aria-describedby={d} type="email" value={f.billing_email} onChange={(e) => setF({ ...f, billing_email: e.target.value })} />}</Field>
      </div>
      <div className="btn-row"><Button variant="primary" onClick={save}>Save</Button></div>
    </section>
  );
}

function SignInTab() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const o = db.organization;
  const [domain, setDomain] = useState("");
  const [domainError, setDomainError] = useState<string | undefined>();
  const [f, setF] = useState<SsoInput>({ provider: o.sso_provider, saml_metadata_url: o.saml_metadata_url ?? "", tenant_id: o.sso_provider === "microsoft" ? o.sso_idp_id ?? "" : "", required: o.sso_required });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const verified = verifiedDomains(db.sso_domains);
  const add = () => { const r = addSsoDomain(me.id, domain); setDomainError(r.domain ?? r.body); if (!Object.keys(r).length) setDomain(""); };
  const save = () => { const r = saveSso(me.id, f); setErrors(r); setSaved(!Object.keys(r).length); };
  return (
    <div className="stack-lg">
      <section className="panel">
        <h2>Email domains</h2>
        <p className="muted small">People whose work email is on a verified domain sign in through your provider. Verify a domain by adding a TXT record at your DNS.</p>
        {db.sso_domains.length > 0 && (
          <div className="req-list section">
            {db.sso_domains.map((d) => (
              <div key={d.id} className="req">
                <div className="req-main">
                  <strong>{d.domain}</strong>
                  {d.verified_at ? <span className="muted small">Verified {formatDate(d.verified_at.slice(0, 10))}</span> : <span className="small">Add a TXT record at {d.domain}: <code className="txt-code">{txtRecord(d)}</code></span>}
                </div>
                <div className="req-side">
                  {d.verified_at ? <span className="badge badge-active">Verified</span> : <Button size="sm" onClick={() => verifySsoDomain(d.id)}>Check now</Button>}
                  <Button size="sm" variant="ghost" onClick={() => { const r = removeSsoDomain(d.id); setDomainError(r.body); }}>Remove</Button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="inline-form">
          <Field label="Add a domain" error={domainError}>{(id, d) => <input id={id} aria-describedby={d} value={domain} placeholder="yourcompany.ph" onChange={(e) => setDomain(e.target.value)} />}</Field>
          <Button onClick={add}>Add</Button>
        </div>
        <p className="muted small">In this prototype, Check now marks the domain verified. The live app looks up the record.</p>
      </section>

      <section className="panel">
        <h2>How people sign in</h2>
        {saved && <p className="callout-info">Saved.</p>}
        {errors.body && <p className="callout-warn">{errors.body}</p>}
        <div className="form-grid">
          <div className="span-2"><Choice<SsoProvider> legend="Provider" value={f.provider} onChange={(v) => setF({ ...f, provider: v, required: v === "password" ? false : f.required })} options={(Object.keys(PROVIDER_LABEL) as SsoProvider[]).map((p) => ({ value: p, label: PROVIDER_LABEL[p] }))} hint={errors.provider} /></div>
          {f.provider === "saml" && <div className="span-2"><Field label="Metadata URL" hint="From your identity provider: Okta, OneLogin, JumpCloud and others." error={errors.saml_metadata_url}>{(id, d) => <input id={id} aria-describedby={d} value={f.saml_metadata_url ?? ""} placeholder="https://" onChange={(e) => setF({ ...f, saml_metadata_url: e.target.value })} />}</Field></div>}
          {f.provider === "microsoft" && <div className="span-2"><Field label="Tenant ID" hint="From the Microsoft Entra admin center, Overview. Only accounts from this tenant can sign in." error={errors.tenant_id}>{(id, d) => <input id={id} aria-describedby={d} value={f.tenant_id ?? ""} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setF({ ...f, tenant_id: e.target.value })} />}</Field></div>}
          {f.provider === "saml" && o.sso_provider === "saml" && !o.sso_idp_id && <p className="span-2 muted small">PinoyHRIS support registers your metadata and turns SAML on. Until then people keep signing in the way they do now.</p>}
                    {f.provider !== "password" && <Toggle label="Require single sign-on" checked={!!f.required} onChange={(v) => setF({ ...f, required: v })} hint={errors.required ?? `Turns off passwords for ${verified.length ? verified.map((d) => `@${d}`).join(", ") : "your verified domains"}. Plus plan.${verified.includes(domainOf(me.work_email)) ? "" : " You need to be signed in with an email on one of them."}`} />}
        </div>
        <p className="muted small">The first time someone signs in this way, PinoyHRIS links them to the employee with the same work email. It never creates people, and people who've left can't sign in.</p>
        <div className="btn-row"><Button variant="primary" onClick={save}>Save</Button></div>
      </section>
    </div>
  );
}

function BillingTab() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const o = db.organization;
  const t = today();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const so = priceMonth(db, o, t.slice(0, 7));
  const invoices = [...db.invoices].sort((a, b) => b.month.localeCompare(a.month));
  const monthName = (m: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
  const pick = (p: PlanId) => { const r = choosePlan(me.id, p); setError(r.plan ?? r.body ?? null); if (!Object.keys(r).length) setDone(o.status === "trial" || t <= o.trial_ends_on ? `You're on ${PLANS[p].label}.` : `${PLANS[p].label} starts with ${monthName(t.slice(0, 7))}'s invoice.`); };
  return (
    <div className="stack-lg">
      {error && <p className="callout-warn">{error}</p>}
      {done && <p className="callout-info">{done}</p>}
      <div className="plans">
        {(Object.keys(PLANS) as PlanId[]).map((p) => {
          const current = o.plan === p && o.status !== "trial";
          const next = o.next_plan === p;
          return (
            <section key={p} className={`panel plan ${current ? "plan-on" : ""}`}>
              <div className="panel-head"><h2>{PLANS[p].label}</h2>{current && <span className="badge badge-active">Current</span>}{next && <span className="badge badge-onboarding">From next invoice</span>}</div>
              <p><strong className="num plan-price">{peso(PLANS[p].price)}</strong> <span className="muted">per employee a month, before VAT</span></p>
              <p className="muted small">{PLANS[p].blurb} At least {peso(PLANS[p].minimum)} a month.</p>
              {!current && !next && <Button onClick={() => pick(p)}>{o.status === "trial" ? `Choose ${PLANS[p].label}` : `Switch to ${PLANS[p].label}`}</Button>}
            </section>
          );
        })}
      </div>
      <section className="panel">
        <h2>{monthName(so.month)} so far</h2>
        <dl className="dl">
          <div><dt>Employees</dt><dd className="num">{so.seats}<span className="cell-sub">Everyone employed on at least one day this month</span></dd></div>
          <div><dt>Estimate</dt><dd className="num">{peso(so.total)}<span className="cell-sub">{so.share === 0 ? `Nothing: the trial runs to ${formatDate(o.trial_ends_on)}.` : `${peso(so.subtotal)} plus ${peso(so.vat)} VAT. Invoiced ${formatDate(`${nextMonth(so.month)}-01`)}.`}</span></dd></div>
        </dl>
      </section>
      <section>
        <h2 className="section-title">Invoices</h2>
        {invoices.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Number</th><th>Month</th><th className="num r col-lg">Employees</th><th className="num r">Total</th><th className="col-lg">Due</th><th>Status</th></tr></thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="num">{i.number}</td>
                    <td>{monthName(i.month)}<span className="cell-sub">{PLANS[i.plan].label}</span></td>
                    <td className="num r col-lg">{i.seats}</td>
                    <td className="num r">{peso(i.total)}<span className="cell-sub">incl. {peso(i.vat)} VAT</span></td>
                    <td className="num col-lg">{formatDate(i.due_on)}</td>
                    <td>{i.paid_on ? <span className="badge badge-active">Paid {formatDate(i.paid_on)}</span> : i.due_on < t ? <span className="badge badge-danger">Past due</span> : <span className="badge badge-onboarding">Open</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No invoices yet" body="The first one comes on the 1st after the trial ends." />}
      </section>
    </div>
  );
}
