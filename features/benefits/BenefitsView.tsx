"use client";

import Link from "next/link";
import { useState } from "react";
import { decideDependent, enrollHmo, endHmo, saveClaimType, saveHmoPlan, today, useCurrentUser, useDb } from "@/lib/store";
import {
  activeEnrollment, agingOut, benefitAlerts, claimState, companyShare, coverable, employeeShare, extraDependents, notEnrolled, planBlocker, RELATIONSHIP_LABEL, ROOM_LABEL,
} from "@/lib/benefits";
import { addDays, displayName, formatDate } from "@/lib/format";
import type { ClaimStatus, ClaimType, Dependent, Employee, HmoEnrollment, HmoPlan } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, FilterSelect, PersonCell, SearchInput } from "@/components/ui";
import { Choice, Toggle } from "@/features/payroll/SettingsDialog";
import { ClaimList, DecideClaimDialog, peso } from "./Claims";

type View = "hmo" | "dependents" | "claims" | "setup";

/** Admin and HR: HMO coverage, dependents, claims and the setup behind them. */
export function BenefitsView() {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const [view, setView] = useState<View>("hmo");
  if (!canManage) return <div className="page"><EmptyState title="Benefits is for admin and HR" body="Your own coverage and claims are under My benefits." /></div>;
  const t = today();
  const alerts = benefitAlerts(db, me, t);
  const pendingDeps = db.dependents.filter((d) => d.status === "pending").length;
  const tabs: [View, string, number][] = [["hmo", "HMO", 0], ["dependents", "Dependents", pendingDeps], ["claims", "Claims", db.claims.filter((c) => c.status === "submitted").length], ["setup", "Plans and claim types", 0]];
  return (
    <div className="page page-xl">
      <header className="page-head">
        <div>
          <h1>Benefits</h1>
          <p className="muted">HMO coverage and dependents, expense claims, and the plans and limits behind them.</p>
        </div>
      </header>
      {alerts.length > 0 && (
        <section className="section perf-alerts" aria-label="Needs action">
          <div className="req-list">
            {alerts.map((a) => (
              <div key={a.text} className="req"><div className="req-main"><span>{a.text}</span></div></div>
            ))}
          </div>
        </section>
      )}
      <div className="segmented-tabs case-tabs" role="tablist" aria-label="Benefits">
        {tabs.map(([v, label, n]) => <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "st st-on" : "st"} onClick={() => setView(v)}>{label}{n > 0 && <span className="num"> {n}</span>}</button>)}
      </div>
      {view === "hmo" && <HmoTab />}
      {view === "dependents" && <DependentsTab />}
      {view === "claims" && <ClaimsTab />}
      {view === "setup" && <SetupTab />}
    </div>
  );
}

// ---- HMO ----

function HmoTab() {
  const db = useDb();
  const t = today();
  const [q, setQ] = useState("");
  const [planId, setPlanId] = useState<string>("");
  const [enrolling, setEnrolling] = useState<Employee | null>(null);
  const [ending, setEnding] = useState<HmoEnrollment | null>(null);
  const missing = notEnrolled(db, t);
  const rows = db.employees
    .map((e) => ({ e, x: activeEnrollment(db, e.id, t) }))
    .filter(({ e, x }) => x && (!planId || x.plan_id === planId) && (!q || displayName(e).toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => displayName(a.e).localeCompare(displayName(b.e)));
  const plans = db.hmo_plans;
  const monthly = rows.reduce((n, { x }) => n + companyShare(plans.find((p) => p.id === x!.plan_id)!, x!.dependent_ids.length), 0);
  const aging = agingOut(db, t);
  return (
    <div className="stack-lg">
      {missing.length > 0 && (
        <section>
          <h2 className="section-title">Eligible, not enrolled</h2>
          <div className="req-list">
            {missing.map((e) => (
              <div key={e.id} className="req">
                <div className="req-main"><Link href={`/employees/${e.id}`} className="row-anchor"><PersonCell person={e} sub={`${e.job_title}${e.regularized_on ? ` · regular since ${formatDate(e.regularized_on)}` : ""}`} /></Link></div>
                <div className="req-side"><Button size="sm" variant="primary" onClick={() => setEnrolling(e)}>Enroll</Button></div>
              </div>
            ))}
          </div>
        </section>
      )}
      {aging.length > 0 && (
        <section>
          <h2 className="section-title">Reaching the age limit</h2>
          <div className="req-list">
            {aging.map((a) => {
              const e = db.employees.find((x) => x.id === a.dependent.employee_id)!;
              return <div key={a.dependent.id} className="req"><div className="req-main"><strong>{a.dependent.first_name} {a.dependent.last_name}</strong><span className="muted small">{displayName(e)}'s {RELATIONSHIP_LABEL[a.dependent.relationship].toLowerCase()} · coverage ends {formatDate(a.on)}</span></div></div>;
            })}
          </div>
        </section>
      )}
      <section>
        <div className="toolbar" role="search">
          <SearchInput value={q} onChange={setQ} label="Search people" placeholder="Search by name" />
          <div className="filters"><FilterSelect<string> label="Plans" allLabel="All plans" value={planId} onChange={setPlanId} options={plans.map((p) => ({ value: p.id, label: `${p.provider} ${p.name}` }))} /></div>
        </div>
        <p className="muted small table-intro">{rows.length} enrolled · the company pays {peso(monthly)} a month in premiums.</p>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>Plan</th><th className="num r">Dependents</th><th className="num r col-md">They pay a month</th><th className="col-md">Since</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {rows.map(({ e, x }) => {
                const p = plans.find((pl) => pl.id === x!.plan_id)!;
                return (
                  <tr key={x!.id}>
                    <td><Link href={`/employees/${e.id}?tab=benefits`} className="row-anchor"><PersonCell person={e} sub={e.job_title} /></Link></td>
                    <td>{p.provider} {p.name}</td>
                    <td className="num r">{x!.dependent_ids.length}</td>
                    <td className="num r col-md">{employeeShare(p, x!.dependent_ids.length) ? peso(employeeShare(p, x!.dependent_ids.length)) : <span className="muted">None</span>}</td>
                    <td className="col-md num">{formatDate(x!.start_date)}{x!.end_date ? <span className="muted small"> to {formatDate(x!.end_date)}</span> : null}</td>
                    <td className="r actions-cell"><Button size="sm" variant="ghost" onClick={() => setEnrolling(e)}>Change</Button>{!x!.end_date && <Button size="sm" variant="ghost" onClick={() => setEnding(x!)}>End</Button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {enrolling && <EnrollDialog employee={enrolling} onClose={() => setEnrolling(null)} />}
      {ending && <EndDialog x={ending} onClose={() => setEnding(null)} />}
    </div>
  );
}

function EnrollDialog({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const t = today();
  const current = activeEnrollment(db, employee.id, t);
  const plans = db.hmo_plans.filter((p) => p.active && !planBlocker(db, p, employee));
  const deps = db.dependents.filter((d) => d.employee_id === employee.id && d.status === "approved");
  const firstOfNextMonth = `${addDays(`${t.slice(0, 7)}-28`, 4).slice(0, 7)}-01`;
  const [f, setF] = useState({ plan_id: current?.plan_id ?? plans[0]?.id ?? "", start_date: current ? firstOfNextMonth : t, dependent_ids: current?.dependent_ids ?? [], consent_ref: current?.consent_ref ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const plan = db.hmo_plans.find((p) => p.id === f.plan_id);
  const extra = plan ? extraDependents(plan, f.dependent_ids.length) : 0;
  const toggle = (id: string) => setF({ ...f, dependent_ids: f.dependent_ids.includes(id) ? f.dependent_ids.filter((x) => x !== id) : [...f.dependent_ids, id] });
  const save = () => { const r = enrollHmo(me.id, { employee_id: employee.id, ...f }); if (Object.keys(r).length) setErrors(r); else onClose(); };
  return (
    <Dialog title={current ? `Change ${displayName(employee)}'s coverage` : `Enroll ${displayName(employee)}`} description={current ? `The current coverage ends the day before the new one starts.` : undefined} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>{current ? "Save" : "Enroll"}</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="Plan" error={errors.plan_id}>{(id, d) => <select id={id} aria-describedby={d} value={f.plan_id} onChange={(e) => setF({ ...f, plan_id: e.target.value })}>{plans.map((p) => <option key={p.id} value={p.id}>{p.provider} {p.name}</option>)}</select>}</Field>
        <Field label="Coverage from" error={errors.start_date}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} />}</Field>
        <fieldset className="span-2 checks">
          <legend>Dependents covered</legend>
          {deps.length ? deps.map((d) => (
            <label key={d.id} className="toggle-row"><input type="checkbox" checked={f.dependent_ids.includes(d.id)} disabled={!coverable(d, f.start_date || t)} onChange={() => toggle(d.id)} /><span>{d.first_name} {d.last_name} <span className="muted small">{RELATIONSHIP_LABEL[d.relationship]}{coverable(d, f.start_date || t) ? "" : ", past the age limit"}</span></span></label>
          )) : <p className="muted small">No approved dependents.</p>}
          {errors.dependent_ids && <p className="text-danger small">{errors.dependent_ids}</p>}
        </fieldset>
        {plan && <p className="muted small span-2">The company covers {plan.free_dependents} {plan.free_dependents === 1 ? "dependent" : "dependents"} on this plan, at {peso(plan.premium)} a month each.{extra ? ` ${extra} more: ${peso(employeeShare(plan, f.dependent_ids.length))} a month from ${employee.preferred_name ?? employee.first_name}'s pay.` : ""}</p>}
        {extra > 0 && <div className="span-2"><Field label="Signed consent to the deduction" hint="Labor Code Art. 113: where the signed form is." error={errors.consent_ref}>{(id, d) => <input id={id} aria-describedby={d} value={f.consent_ref} placeholder="HMO dependent consent form, signed Nov 27, 2026" onChange={(e) => setF({ ...f, consent_ref: e.target.value })} />}</Field></div>}
      </div>
    </Dialog>
  );
}

function EndDialog({ x, onClose }: { x: HmoEnrollment; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const e = db.employees.find((r) => r.id === x.employee_id)!;
  const [date, setDate] = useState(e.end_date ?? today());
  const [err, setErr] = useState<Record<string, string>>({});
  const save = () => { const r = endHmo(me.id, x.id, date); if (Object.keys(r).length) setErr(r); else onClose(); };
  return (
    <Dialog title={`End ${displayName(e)}'s coverage`} description="Their dependents' coverage ends with it, and the deduction stops." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>End coverage</Button></>}>
      <div className="form-grid">
        {err.body && <p className="callout-warn span-2">{err.body}</p>}
        <Field label="Last day covered" error={err.date}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={date} onChange={(ev) => setDate(ev.target.value)} />}</Field>
      </div>
    </Dialog>
  );
}

// ---- Dependents ----

function DependentsTab() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [returning, setReturning] = useState<Dependent | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const pending = db.dependents.filter((d) => d.status === "pending").sort((a, b) => a.filed_at.localeCompare(b.filed_at));
  const recent = db.dependents.filter((d) => d.status !== "pending" && d.decided_at).sort((a, b) => (b.decided_at ?? "").localeCompare(a.decided_at ?? "")).slice(0, 10);
  const row = (d: Dependent, actions: boolean) => {
    const e = db.employees.find((x) => x.id === d.employee_id)!;
    return (
      <div key={d.id} className="req">
        <div className="req-main">
          <PersonCell person={e} sub={e.job_title} />
          <strong>{d.first_name} {d.last_name}, {RELATIONSHIP_LABEL[d.relationship].toLowerCase()}</strong>
          <span className="muted small">Born {formatDate(d.birth_date)} · proof: {d.proof ?? "none"} · filed {formatDate(d.filed_at)}</span>
          {d.status === "returned" && <span className="small text-danger">Returned: {d.note}</span>}
        </div>
        <div className="req-side">
          {actions ? <><Button size="sm" onClick={() => setReturning(d)}>Return</Button><Button size="sm" variant="primary" onClick={() => { const r = decideDependent(me.id, d.id, true, null); setErr(r.body ?? null); }}>Approve</Button></>
            : <span className={`badge ${d.status === "approved" ? "badge-active" : "badge-danger"}`}>{d.status === "approved" ? "Approved" : "Returned"}</span>}
        </div>
      </div>
    );
  };
  return (
    <div className="stack-lg">
      {err && <p className="callout-warn">{err}</p>}
      <section><h2 className="section-title">Waiting for HR</h2>{pending.length ? <div className="req-list">{pending.map((d) => row(d, true))}</div> : <p className="muted">Nothing waiting.</p>}</section>
      {recent.length > 0 && <section><h2 className="section-title">Recently decided</h2><div className="req-list">{recent.map((d) => row(d, false))}</div></section>}
      <p className="muted small">Approving adds them to the person's record. To cover them, change the person's coverage on the HMO tab.</p>
      {returning && <ReturnDialog d={returning} onClose={() => setReturning(null)} />}
    </div>
  );
}

function ReturnDialog({ d, onClose }: { d: Dependent; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [note, setNote] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const save = () => { const r = decideDependent(me.id, d.id, false, note); if (Object.keys(r).length) setErr(r); else onClose(); };
  return (
    <Dialog title={`Return ${d.first_name} ${d.last_name}`} description="Say what's missing. They can declare them again." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Return</Button></>}>
      <div className="form-grid"><div className="span-2"><Field label="What's missing" error={err.note ?? err.body}>{(id, dd) => <textarea id={id} aria-describedby={dd} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}</Field></div></div>
    </Dialog>
  );
}

// ---- Claims ----

function ClaimsTab() {
  const db = useDb();
  const [state, setState] = useState<ClaimStatus | "paid" | "">("submitted");
  const [deciding, setDeciding] = useState<(typeof db.claims)[number] | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const rows = db.claims.filter((c) => !state || claimState(db, c) === state).sort((a, b) => b.filed_at.localeCompare(a.filed_at));
  const owed = db.claims.filter((c) => claimState(db, c) === "approved").reduce((n, c) => n + (c.approved_amount ?? 0), 0);
  return (
    <section className="section">
      {done && <p className="callout-info">{done}</p>}
      <div className="toolbar">
        <div className="filters"><FilterSelect<ClaimStatus | "paid"> label="States" allLabel="All states" value={state} onChange={setState} options={[["submitted", "Submitted"], ["approved", "Approved, not paid yet"], ["paid", "Paid"], ["rejected", "Rejected"], ["cancelled", "Cancelled"]].map(([value, label]) => ({ value: value as ClaimStatus, label }))} /></div>
        <span className="muted small">{peso(owed)} approved for the next payroll</span>
      </div>
      <ClaimList claims={rows} showPerson onDecide={setDeciding} />
      {deciding && <DecideClaimDialog c={deciding} onClose={(m) => { setDeciding(null); if (m) setDone(m); }} />}
    </section>
  );
}

// ---- Setup ----

function SetupTab() {
  const db = useDb();
  const [plan, setPlan] = useState<HmoPlan | "new" | null>(null);
  const [type, setType] = useState<ClaimType | "new" | null>(null);
  return (
    <div className="stack-lg">
      <section>
        <div className="section-head"><h2>HMO plans</h2><Button icon="plus" onClick={() => setPlan("new")}>Add plan</Button></div>
        <div className="req-list">
          {db.hmo_plans.map((p) => (
            <div key={p.id} className="req">
              <div className="req-main"><strong>{p.provider} {p.name}{!p.active && <span className="muted"> · inactive</span>}</strong><span className="muted small">{ROOM_LABEL[p.room]} · {peso(p.annual_limit)} a year · {peso(p.premium)} a month per person · {p.free_dependents} free {p.free_dependents === 1 ? "dependent" : "dependents"} · {p.eligibility === "regular" ? "regular employees" : "from hire"}</span></div>
              <div className="req-side"><Button size="sm" variant="ghost" onClick={() => setPlan(p)}>Edit</Button></div>
            </div>
          ))}
        </div>
      </section>
      <section>
        <div className="section-head"><h2>Claim types</h2><Button icon="plus" onClick={() => setType("new")}>Add claim type</Button></div>
        <div className="req-list">
          {db.claim_types.map((c) => (
            <div key={c.id} className="req">
              <div className="req-main"><strong>{c.name}{!c.active && <span className="muted"> · inactive</span>}</strong><span className="muted small">{c.limit_amount != null ? `${peso(c.limit_amount)} a ${c.limit_per}` : "No limit"} · {c.receipt_required ? "receipt required" : "no receipt needed"} · file within {c.file_within_days} days · {c.eligibility === "regular" ? "regular employees" : "everyone"}</span></div>
              <div className="req-side"><Button size="sm" variant="ghost" onClick={() => setType(c)}>Edit</Button></div>
            </div>
          ))}
        </div>
      </section>
      {plan && <PlanDialog initial={plan === "new" ? null : plan} onClose={() => setPlan(null)} />}
      {type && <ClaimTypeDialog initial={type === "new" ? null : type} onClose={() => setType(null)} />}
    </div>
  );
}

function PlanDialog({ initial, onClose }: { initial: HmoPlan | null; onClose: () => void }) {
  const [p, setP] = useState<Omit<HmoPlan, "id" | "organization_id">>(initial ?? { provider: "", name: "", room: "semi_private", annual_limit: 150000, premium: 0, free_dependents: 1, eligibility: "regular", active: true });
  const [err, setErr] = useState<Record<string, string>>({});
  const save = () => { const r = saveHmoPlan({ ...p, id: initial?.id }); if (Object.keys(r).length) setErr(r); else onClose(); };
  return (
    <Dialog title={initial ? `Edit ${initial.provider} ${initial.name}` : "Add an HMO plan"} description="As on the HMO contract." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <Field label="Provider" error={err.provider}>{(id, d) => <input id={id} aria-describedby={d} value={p.provider} placeholder="Maxicare" onChange={(e) => setP({ ...p, provider: e.target.value })} />}</Field>
        <Field label="Plan" error={err.name}>{(id, d) => <input id={id} aria-describedby={d} value={p.name} placeholder="Gold" onChange={(e) => setP({ ...p, name: e.target.value })} />}</Field>
        <div className="span-2"><Choice legend="Room" value={p.room} onChange={(v) => setP({ ...p, room: v })} options={(Object.keys(ROOM_LABEL) as HmoPlan["room"][]).map((r) => ({ value: r, label: ROOM_LABEL[r] }))} /></div>
        <Field label="Annual limit per person" error={err.annual_limit}>{(id, d) => <input id={id} aria-describedby={d} type="number" value={p.annual_limit || ""} onChange={(e) => setP({ ...p, annual_limit: Number(e.target.value) })} />}</Field>
        <Field label="Premium a month per person" error={err.premium}>{(id, d) => <input id={id} aria-describedby={d} type="number" value={p.premium || ""} onChange={(e) => setP({ ...p, premium: Number(e.target.value) })} />}</Field>
        <Field label="Dependents the company pays for" error={err.free_dependents}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={0} value={p.free_dependents} onChange={(e) => setP({ ...p, free_dependents: Number(e.target.value) })} />}</Field>
        <div className="span-2"><Choice legend="Who" value={p.eligibility} onChange={(v) => setP({ ...p, eligibility: v })} options={[{ value: "regular", label: "Regular employees" }, { value: "from_hire", label: "Everyone from hire" }]} /></div>
        <Toggle label="Active" checked={p.active} onChange={(v) => setP({ ...p, active: v })} />
      </div>
    </Dialog>
  );
}

function ClaimTypeDialog({ initial, onClose }: { initial: ClaimType | null; onClose: () => void }) {
  const [c, setC] = useState<Omit<ClaimType, "id" | "organization_id">>(initial ?? { name: "", description: null, limit_amount: null, limit_per: "year", receipt_required: true, file_within_days: 60, eligibility: "everyone", active: true });
  const [err, setErr] = useState<Record<string, string>>({});
  const save = () => { const r = saveClaimType({ ...c, id: initial?.id }); if (Object.keys(r).length) setErr(r); else onClose(); };
  return (
    <Dialog title={initial ? `Edit ${initial.name}` : "Add a claim type"} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <div className="span-2"><Field label="Name" error={err.name}>{(id, d) => <input id={id} aria-describedby={d} value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} />}</Field></div>
        <div className="span-2"><Field label="What it covers" hint="Shown when filing.">{(id, d) => <input id={id} aria-describedby={d} value={c.description ?? ""} onChange={(e) => setC({ ...c, description: e.target.value || null })} />}</Field></div>
        <Field label="Limit" hint="Empty for no limit." error={err.limit_amount}>{(id, d) => <input id={id} aria-describedby={d} type="number" value={c.limit_amount ?? ""} onChange={(e) => setC({ ...c, limit_amount: e.target.value ? Number(e.target.value) : null })} />}</Field>
        <Field label="Per">{(id, d) => <select id={id} aria-describedby={d} value={c.limit_per} onChange={(e) => setC({ ...c, limit_per: e.target.value as ClaimType["limit_per"] })}><option value="year">Year</option><option value="month">Month</option></select>}</Field>
        <Field label="File within (days)" error={err.file_within_days}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={1} value={c.file_within_days} onChange={(e) => setC({ ...c, file_within_days: Number(e.target.value) })} />}</Field>
        <Field label="Who">{(id, d) => <select id={id} aria-describedby={d} value={c.eligibility} onChange={(e) => setC({ ...c, eligibility: e.target.value as ClaimType["eligibility"] })}><option value="everyone">Everyone</option><option value="regular">Regular employees</option></select>}</Field>
        <Toggle label="Needs a receipt" hint="Receipted claims are liquidated reimbursements and aren't taxed." checked={c.receipt_required} onChange={(v) => setC({ ...c, receipt_required: v })} />
        <Toggle label="Active" checked={c.active} onChange={(v) => setC({ ...c, active: v })} />
      </div>
    </Dialog>
  );
}
