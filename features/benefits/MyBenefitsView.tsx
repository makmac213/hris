"use client";

import { useState } from "react";
import { declareDependent, today, useCurrentUser, useDb } from "@/lib/store";
import { AGE_LIMIT, ageOn, benefitsFor, birthday, coverable, planBlocker, RELATIONSHIP_LABEL, ROOM_LABEL, type DependentInput } from "@/lib/benefits";
import { formatDate } from "@/lib/format";
import type { DependentRelationship, Employee } from "@/lib/types";
import { Button, Dialog, Field, Progress } from "@/components/ui";
import { ClaimList, FileClaimDialog, peso } from "./Claims";

/** Everyone: my HMO coverage and dependents, my claims and limits, my allowances. */
export function MyBenefitsView() {
  const { employee: me } = useCurrentUser();
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>My benefits</h1>
          <p className="muted">Your HMO and dependents, expense claims, and allowances. Only you, admin and HR see your dependents.</p>
        </div>
      </header>
      <BenefitsPanel employee={me} />
    </div>
  );
}

/** One person's benefits. For My benefits, and the profile's Benefits tab for admin and HR. */
export function BenefitsPanel({ employee }: { employee: Employee }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const t = today();
  const own = me.id === employee.id;
  const [adding, setAdding] = useState(false);
  const [filing, setFiling] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const b = benefitsFor(db, employee, t);
  const name = employee.preferred_name ?? employee.first_name;
  const blocker = db.hmo_plans.filter((p) => p.active).map((p) => planBlocker(db, p, employee))[0];
  const covered = new Set(b.enrollment?.dependent_ids ?? []);

  return (
    <div className="stack-lg">
      {done && <p className="callout-info">{done}</p>}
      <section className="panel">
        <div className="panel-head"><h2>HMO</h2>{b.plan && <span className="muted small">{b.enrollment!.start_date > t ? `Starts ${formatDate(b.enrollment!.start_date)}` : `Since ${formatDate(b.enrollment!.start_date)}`}</span>}</div>
        {b.plan ? (
          <dl className="dl">
            <div><dt>Plan</dt><dd>{b.plan.provider} {b.plan.name}</dd></div>
            <div><dt>Room</dt><dd>{ROOM_LABEL[b.plan.room]}</dd></div>
            <div><dt>Annual limit</dt><dd className="num">{peso(b.plan.annual_limit)} per person</dd></div>
            <div><dt>Covered</dt><dd>{own ? "You" : name}{b.enrollment!.dependent_ids.length ? ` and ${b.enrollment!.dependent_ids.length} ${b.enrollment!.dependent_ids.length === 1 ? "dependent" : "dependents"}` : ""}</dd></div>
            <div><dt>{own ? "You pay" : `${name} pays`}</dt><dd className="num">{b.share ? `${peso(b.share)} a month, from pay, for dependents past the ${b.plan.free_dependents} the company covers` : "Nothing. The company pays the premium."}</dd></div>
          </dl>
        ) : <p className="muted">{blocker ? `Not covered. ${blocker}` : "Not enrolled yet. HR enrolls you; ask them if you've been regularized."}</p>}
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Dependents</h2>{own && <Button size="sm" icon="plus" onClick={() => { setDone(null); setAdding(true); }}>Add a dependent</Button>}</div>
        {b.dependents.length ? (
          <div className="req-list">
            {b.dependents.map((d) => {
              const limit = AGE_LIMIT[d.relationship];
              return (
                <div key={d.id} className="req">
                  <div className="req-main">
                    <strong>{d.first_name} {d.last_name}</strong>
                    <span className="muted small">{RELATIONSHIP_LABEL[d.relationship]} · {ageOn(d.birth_date, t)} years old{limit && coverable(d, t) ? ` · covered until ${formatDate(birthday(d.birth_date, limit))}` : ""}</span>
                    {d.status === "returned" && <span className="small text-danger">Returned: {d.note}</span>}
                  </div>
                  <div className="req-side">
                    {d.status === "pending" ? <span className="badge badge-onboarding">With HR</span>
                      : d.status === "returned" ? <span className="badge badge-danger">Returned</span>
                      : covered.has(d.id) ? <span className="badge badge-active">Covered</span>
                      : <span className="badge badge-offboarded">{coverable(d, t) ? "Not on the plan" : "Past the age limit"}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        ) : <p className="muted">None declared.</p>}
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Claims</h2>{own && <Button size="sm" icon="plus" onClick={() => { setDone(null); setFiling(true); }}>File a claim</Button>}</div>
        {b.limits.length > 0 && (
          <div className="limits">
            {b.limits.map((l) => (
              <div key={l.type.id} className="limit">
                <span className="small">{l.type.name}</span>
                {l.left != null ? <><Progress value={l.used} max={l.type.limit_amount!} label={`${peso(l.used)} of ${peso(l.type.limit_amount!)} used`} /><span className="muted small num">{peso(l.left)} left this {l.type.limit_per}</span></> : <span className="muted small">No limit</span>}
              </div>
            ))}
          </div>
        )}
        <ClaimList claims={b.claims} />
      </section>

      <section className="panel">
        <h2>Allowances</h2>
        {b.allowances.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Allowance</th><th className="num r">Per cutoff</th><th>Tax</th></tr></thead>
              <tbody>
                {b.allowances.map((p) => (
                  <tr key={p.id}><td>{p.label}</td><td className="num r">{peso(p.amount)}{p.schedule !== "every_cutoff" ? <span className="muted small"> ({p.schedule === "first_cutoff" ? "1st cutoff" : "2nd cutoff"})</span> : null}</td><td>{p.category === "de_minimis" ? "Tax-free up to the de minimis ceiling" : "Taxed"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">None. HR sets allowances up in payroll.</p>}
      </section>

      {adding && <DependentDialog employee={employee} onClose={(m) => { setAdding(false); if (m) setDone(m); }} />}
      {filing && <FileClaimDialog employee={employee} onClose={(m) => { setFiling(false); if (m) setDone(m); }} />}
    </div>
  );
}

function DependentDialog({ employee, onClose }: { employee: Employee; onClose: (msg?: string) => void }) {
  const { employee: me } = useCurrentUser();
  const [f, setF] = useState<DependentInput>({ first_name: "", last_name: employee.last_name, relationship: "child", birth_date: "", proof: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const proofHint: Record<DependentRelationship, string> = { spouse: "Your PSA marriage certificate.", child: "Their PSA birth certificate.", parent: "Your PSA birth certificate, naming them.", sibling: "Both your PSA birth certificates." };
  const save = () => { const r = declareDependent(me.id, employee.id, f); if (Object.keys(r).length) setErrors(r); else onClose(`${f.first_name} is with HR. Once approved, HR adds them to your coverage.`); };
  return (
    <Dialog title="Add a dependent" description="Spouse and children under 21. If you're single: parents under 65, and siblings under 21." onClose={() => onClose()}
      footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={save}>Send to HR</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="First name" error={errors.first_name}>{(id, d) => <input id={id} aria-describedby={d} value={f.first_name} onChange={(e) => setF({ ...f, first_name: e.target.value })} />}</Field>
        <Field label="Last name" error={errors.last_name}>{(id, d) => <input id={id} aria-describedby={d} value={f.last_name} onChange={(e) => setF({ ...f, last_name: e.target.value })} />}</Field>
        <Field label="Relationship" error={errors.relationship}>{(id, d) => <select id={id} aria-describedby={d} value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value as DependentRelationship })}>{(Object.keys(RELATIONSHIP_LABEL) as DependentRelationship[]).map((r) => <option key={r} value={r}>{RELATIONSHIP_LABEL[r]}</option>)}</select>}</Field>
        <Field label="Birth date" error={errors.birth_date}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.birth_date} onChange={(e) => setF({ ...f, birth_date: e.target.value })} />}</Field>
        <div className="span-2"><Field label="Proof" hint={`${proofHint[f.relationship]} Upload it under My documents.`} error={errors.proof}>{(id, d) => <input id={id} aria-describedby={d} value={f.proof ?? ""} placeholder="Birth certificate (PSA)" onChange={(e) => setF({ ...f, proof: e.target.value })} />}</Field></div>
      </div>
    </Dialog>
  );
}
