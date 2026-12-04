"use client";

import Link from "next/link";
import { useState } from "react";
import { startMaternityClaim, today, updateMaternityClaim, useCurrentUser, useDb } from "@/lib/store";
import { displayName, formatDate } from "@/lib/format";
import { peso } from "@/lib/payroll";
import {
  averageDailySalaryCredit, BENEFIT_MSC_MAX, benefitAmount, claimStatus, MATERNITY_DAYS, MATERNITY_KIND_LABEL, STEP_LABEL, untracked, type ClaimInput, type ClaimStatus,
} from "@/lib/maternity";
import type { MaternityClaim, MaternityKind } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, Icon, PersonCell } from "@/components/ui";
import { Choice, Toggle } from "@/features/payroll/SettingsDialog";

const STEPS = ["notify", "advance", "file", "reimbursement", "done"] as const;

/** HR's list of maternity benefits: advance to the employee, reimbursement from SSS, and the salary differential. */
export function MaternityView() {
  const db = useDb();
  const { canManage, employee: me } = useCurrentUser();
  const [open, setOpen] = useState<string | null>(null);
  if (!canManage) return <div className="page"><EmptyState title="Only admins and HR can see maternity benefits" body="Your own maternity leave and benefit are on My leave." /></div>;
  const t = today();
  const rows = db.maternity_claims.map((c) => claimStatus(db, c, t)).sort((a, b) => STEPS.indexOf(a.step) - STEPS.indexOf(b.step) || a.claim.expected_delivery.localeCompare(b.claim.expected_delivery));
  const waiting = untracked(db);
  const sum = (f: (r: ClaimStatus) => number) => rows.reduce((n, r) => n + f(r), 0);
  const advanced = sum((r) => r.claim.advance_amount ?? 0), reimbursed = sum((r) => r.claim.reimbursed_amount ?? 0);
  const current = rows.find((r) => r.claim.id === open);

  return (
    <div className="page page-xl">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/leave">Leave policies</Link>
        <Icon name="chevronRight" size={14} />
        <span aria-current="page">Maternity benefits</span>
      </nav>
      <header className="page-head">
        <div>
          <h1>Maternity benefits</h1>
          <p className="muted">The company advances the SSS maternity benefit to the employee within 30 days of the leave application, then SSS reimburses the company. The company also pays the salary differential, unless exempt (RA 11210).</p>
        </div>
      </header>

      <section className="pay-summary" aria-label="Totals">
        <dl className="pay-facts">
          <div><dt>Advanced to employees</dt><dd className="num">{peso(advanced)}</dd></div>
          <div><dt>Reimbursed by SSS</dt><dd className="num">{peso(reimbursed)}</dd></div>
          <div><dt>Still to collect</dt><dd className="num">{peso(Math.max(0, sum((r) => (r.claim.advance_amount ?? 0) - (r.claim.reimbursed_amount ?? 0))))}</dd></div>
          <div><dt>Salary differential owed</dt><dd className="num">{peso(sum((r) => r.differential))}</dd></div>
        </dl>
      </section>

      {waiting.length > 0 && (
        <section className="section">
          <h2>Approved maternity leave not tracked yet</h2>
          <ul className="plain-list">
            {waiting.map((r) => {
              const e = db.employees.find((x) => x.id === r.employee_id);
              return (
                <li key={r.id} className="row-between">
                  <span>{e ? displayName(e) : r.employee_id}: {formatDate(r.start_date)} to {formatDate(r.end_date)}</span>
                  <Button size="sm" variant="primary" disabled={e?.id === me.id} onClick={() => { const c = startMaternityClaim(r.id); if (c) setOpen(c.id); }}>Start tracking</Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="section">
        <h2>Benefits</h2>
        {!rows.length ? <EmptyState title="No maternity benefits to track" body="When maternity leave is approved, it shows up here to track the SSS notification, the advance and the reimbursement." /> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th scope="col">Employee</th><th scope="col">Delivery</th><th scope="col" className="num r">SSS benefit</th><th scope="col" className="num r col-md">Salary differential</th><th scope="col">Next step</th><th scope="col" aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.claim.id}>
                    <td>{r.employee ? <PersonCell person={r.employee} sub={MATERNITY_KIND_LABEL[r.claim.kind]} /> : r.claim.employee_id}</td>
                    <td className="num">{formatDate(r.claim.actual_delivery ?? r.claim.expected_delivery)}<div className="muted small">{r.claim.actual_delivery ? "Delivered" : "Expected"}</div></td>
                    <td className="num r">{peso(r.benefit)}</td>
                    <td className="num r col-md">{r.claim.differential_exempt ? <span className="muted">Exempt</span> : peso(r.differential)}</td>
                    <td>
                      <strong className={r.overdue ? "text-danger" : undefined}>{STEP_LABEL[r.step]}</strong>
                      {r.due && <div className={`small ${r.overdue ? "text-danger" : "muted"}`}>{r.overdue ? "Was due" : "Due"} {formatDate(r.due)}</div>}
                      {r.shortfall > 0 && <div className="small text-danger">SSS paid {peso(r.shortfall)} less than advanced</div>}
                    </td>
                    <td className="r"><Button size="sm" disabled={r.claim.employee_id === me.id} onClick={() => setOpen(r.claim.id)}>Update</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section">
        <h2>How the benefit is worked out</h2>
        <p className="muted">Daily benefit: the six highest monthly salary credits in the 12 months before the semester of the delivery, divided by 180, up to the ₱{BENEFIT_MSC_MAX.toLocaleString("en-PH")} regular salary credit. Times {MATERNITY_DAYS.live_birth} days for a live birth, {MATERNITY_DAYS.solo_parent} for a solo parent and {MATERNITY_DAYS.miscarriage} for a miscarriage or emergency termination. The salary differential is full pay for those days (the monthly rate over 30 days) less the SSS benefit.</p>
      </section>

      {current && <ClaimDialog status={current} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ClaimDialog({ status, onClose }: { status: ClaimStatus; onClose: () => void }) {
  const c = status.claim;
  const [f, setF] = useState({
    kind: c.kind, expected_delivery: c.expected_delivery, actual_delivery: c.actual_delivery ?? "", msc_basis: String(c.msc_basis),
    notified_sss_on: c.notified_sss_on ?? "", advanced_on: c.advanced_on ?? "", advance_amount: c.advance_amount === null ? String(status.benefit) : String(c.advance_amount),
    claim_filed_on: c.claim_filed_on ?? "", reimbursed_on: c.reimbursed_on ?? "", reimbursed_amount: c.reimbursed_amount === null ? "" : String(c.reimbursed_amount),
    differential_exempt: c.differential_exempt, note: c.note ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF({ ...f, [k]: v }); setErrors({ ...errors, [k]: "" }); };
  const msc = Number(f.msc_basis.replace(/,/g, "")) || 0;
  const benefit = benefitAmount({ kind: f.kind, msc_basis: msc });
  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/,/g, "")));
  const save = () => {
    const patch: ClaimInput = {
      kind: f.kind, expected_delivery: f.expected_delivery, actual_delivery: f.actual_delivery || null, msc_basis: msc,
      notified_sss_on: f.notified_sss_on || null, advanced_on: f.advanced_on || null, advance_amount: f.advanced_on ? num(f.advance_amount) : null,
      claim_filed_on: f.claim_filed_on || null, reimbursed_on: f.reimbursed_on || null, reimbursed_amount: f.reimbursed_on ? num(f.reimbursed_amount) : null,
      differential_exempt: f.differential_exempt, note: f.note.trim() || null,
    };
    const e = updateMaternityClaim(c.id, patch);
    if (Object.keys(e).length) return setErrors(e);
    onClose();
  };
  const date = (k: "expected_delivery" | "actual_delivery" | "notified_sss_on" | "advanced_on" | "claim_filed_on" | "reimbursed_on", label: string, hint?: string) => (
    <Field label={label} hint={errors[k] ? undefined : hint} error={errors[k] || undefined}>
      {(id, d) => <input id={id} type="date" aria-describedby={d} value={f[k]} onChange={(e) => set(k, e.target.value)} />}
    </Field>
  );
  const money = (k: "advance_amount" | "reimbursed_amount", label: string, hint?: string) => (
    <Field label={label} hint={errors[k] ? undefined : hint} error={errors[k] || undefined}>
      {(id, d) => <input id={id} inputMode="decimal" aria-describedby={d} value={f[k]} onChange={(e) => set(k, e.target.value)} />}
    </Field>
  );
  return (
    <Dialog wide title={`Maternity benefit: ${status.employee ? displayName(status.employee) : ""}`} description={`SSS benefit ${peso(benefit)}. Record each step as it happens.`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <Choice<MaternityKind> legend="Kind" value={f.kind} onChange={(v) => set("kind", v)} options={(Object.keys(MATERNITY_KIND_LABEL) as MaternityKind[]).map((k) => ({ value: k, label: MATERNITY_KIND_LABEL[k] }))} />
        {date("expected_delivery", "Expected delivery")}
        {date("actual_delivery", "Actual delivery", "Needed to file for reimbursement")}
        <div className="span-2">
          <Field label="Average monthly salary credit" hint={errors.msc_basis ? undefined : `From the SSS record: the six highest in the 12 months before the semester of the delivery. Up to ₱${BENEFIT_MSC_MAX.toLocaleString("en-PH")}. Daily benefit ${peso(averageDailySalaryCredit(msc))}.`} error={errors.msc_basis || undefined}>
            {(id, d) => <input id={id} inputMode="decimal" aria-describedby={d} value={f.msc_basis} onChange={(e) => set("msc_basis", e.target.value)} />}
          </Field>
        </div>
        <h3 className="span-2 sub-h">1. Notify SSS</h3>
        {date("notified_sss_on", "Maternity notification submitted", "Within 5 days of the employee's notice")}
        <div />
        <h3 className="span-2 sub-h">2. Advance the benefit</h3>
        {date("advanced_on", "Paid to the employee", "Within 30 days of the leave application")}
        {money("advance_amount", "Amount advanced", `The full benefit is ${peso(benefit)}`)}
        <h3 className="span-2 sub-h">3. File for reimbursement</h3>
        {date("claim_filed_on", "Reimbursement claim filed")}
        <div />
        <h3 className="span-2 sub-h">4. SSS pays the company</h3>
        {date("reimbursed_on", "Reimbursement received")}
        {money("reimbursed_amount", "Amount received")}
        <div className="span-2"><Toggle label="The company is exempt from the salary differential" hint="Distressed employers, retail and service businesses with 10 or fewer workers, and micro enterprises (RA 11210 IRR)." checked={f.differential_exempt} onChange={(v) => set("differential_exempt", v)} /></div>
        <div className="span-2">
          <Field label="Note">
            {(id, d) => <textarea id={id} rows={2} aria-describedby={d} value={f.note} onChange={(e) => set("note", e.target.value)} />}
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

/** The employee's own view, on My leave. */
export function MyMaternity({ claim }: { claim: MaternityClaim }) {
  const db = useDb();
  const s = claimStatus(db, claim, today());
  return (
    <section className="panel">
      <div className="panel-head"><h2>Maternity benefit</h2></div>
      <dl className="dl dl-wide">
        <div><dt>SSS benefit</dt><dd className="num">{peso(s.benefit)} for {MATERNITY_DAYS[claim.kind]} days</dd></div>
        <div><dt>Paid to you</dt><dd>{claim.advanced_on ? `${peso(claim.advance_amount ?? 0)} on ${formatDate(claim.advanced_on)}` : `Within 30 days of your leave application${s.due && s.step === "advance" ? `, by ${formatDate(s.due)}` : ""}`}</dd></div>
        <div><dt>Salary differential</dt><dd className="num">{claim.differential_exempt ? "The company is exempt" : `${peso(s.differential)}, paid with payroll`}</dd></div>
      </dl>
      <p className="muted small">The company advances the SSS benefit to you, then claims it back from SSS. Questions go to HR.</p>
    </section>
  );
}
