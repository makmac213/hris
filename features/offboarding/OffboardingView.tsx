"use client";

import Link from "next/link";
import { useState } from "react";
import { acceptResignation, issueCoe, requestCoe, startOffboarding, today, useCurrentUser, useDb, withdrawResignation } from "@/lib/store";
import { caseAccess, caseProgress, coeDue, NOTICE_DAYS, offboardingAlerts, REASON_LABEL, separatedWithoutCase, WARN_DAYS } from "@/lib/offboarding";
import { addDays, daysBetween, displayName, formatDate } from "@/lib/format";
import type { CoeRequest, OffboardingCase, Resignation } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, PersonCell, Progress } from "@/components/ui";
import { Toggle } from "@/features/payroll/SettingsDialog";

type View = "cases" | "resignations" | "coe";

/** The final pay deadline in words, flagged a week ahead and when late. Clearance never moves it. */
export function FinalPayDue({ k }: { k: OffboardingCase }) {
  const t = today();
  if (k.final_pay_released_on) return <span className="muted">Released {formatDate(k.final_pay_released_on)}</span>;
  const late = k.final_pay_due < t;
  const soon = !late && k.final_pay_due <= addDays(t, WARN_DAYS);
  return <span className={late ? "text-danger" : soon ? "text-warn" : undefined}>{late ? `Overdue since ${formatDate(k.final_pay_due)}` : `Due ${formatDate(k.final_pay_due)}`}{!late && <span className="muted small"> · in {daysBetween(t, k.final_pay_due)} days</span>}</span>;
}

/** Admin and HR, and managers for their team: offboarding cases, resignations waiting, certificate requests. */
export function OffboardingView() {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const [view, setView] = useState<View>("cases");
  const t = today();
  const cases = db.offboarding_cases.filter((k) => { const a = caseAccess(db, me, k); return a === "hr" || a === "manager"; });
  if (!canManage && !cases.length) return <div className="page"><EmptyState title="No offboarding for you" body="People leaving your team show up here, with what you need to clear." /></div>;
  const alerts = offboardingAlerts(db, me, t);
  const waiting = db.resignations.filter((r) => r.status === "submitted").length;
  const coeOpen = db.coe_requests.filter((r) => !r.issued_at).length;
  const tabs: [View, string, number][] = canManage ? [["cases", "Cases", 0], ["resignations", "Resignations", waiting], ["coe", "Certificates", coeOpen]] : [];
  return (
    <div className="page page-xl">
      <header className="page-head">
        <div>
          <h1>Offboarding</h1>
          <p className="muted">{canManage ? "Resignations, clearance, final pay and certificates of employment. Final pay is due 30 days after the last day, whatever the clearance." : "People leaving your team, and the clearance items that are yours."}</p>
        </div>
        {canManage && <Link href="/assets" className="btn btn-secondary btn-md">Asset register</Link>}
      </header>
      {alerts.length > 0 && (
        <section className="section" aria-label="Needs action">
          <div className="req-list">
            {alerts.map((a) => <div key={a.text} className="req"><div className="req-main"><span className={a.late ? "text-danger" : undefined}>{a.text}</span></div></div>)}
          </div>
        </section>
      )}
      {tabs.length > 0 && (
        <div className="segmented-tabs case-tabs" role="tablist" aria-label="Offboarding">
          {tabs.map(([v, label, n]) => <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "st st-on" : "st"} onClick={() => setView(v)}>{label}{n > 0 && <span className="num"> {n}</span>}</button>)}
        </div>
      )}
      {view === "cases" && <CasesTab cases={cases} />}
      {view === "resignations" && <ResignationsTab />}
      {view === "coe" && <CoeTab />}
    </div>
  );
}

function CasesTab({ cases }: { cases: OffboardingCase[] }) {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const [done, setDone] = useState<string | null>(null);
  const t = today();
  const open = cases.filter((k) => !k.closed_at).sort((a, b) => a.final_pay_due.localeCompare(b.final_pay_due));
  const closed = cases.filter((k) => k.closed_at).sort((a, b) => b.last_day.localeCompare(a.last_day));
  const orphans = canManage ? separatedWithoutCase(db, t) : [];
  const table = (rows: OffboardingCase[]) => (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Person</th><th>Last day</th><th>Reason</th><th>Clearance</th><th>Final pay</th><th>2316</th></tr></thead>
        <tbody>
          {rows.map((k) => {
            const e = db.employees.find((x) => x.id === k.employee_id)!;
            const p = caseProgress(db, k);
            return (
              <tr key={k.id}>
                <td><Link href={`/offboarding/${k.id}`} className="row-anchor"><PersonCell person={e} sub={e.job_title} /></Link></td>
                <td className="num">{formatDate(k.last_day)}</td>
                <td>{REASON_LABEL[k.reason]}</td>
                <td><div className="clear-cell"><Progress value={p.done} max={p.total} label={`${p.done} of ${p.total} clearance items done`} /><span className="muted small num">{p.done} of {p.total}</span></div></td>
                <td><FinalPayDue k={k} /></td>
                <td>{k.form_2316_given_on ? <span className="muted">Given {formatDate(k.form_2316_given_on)}</span> : <span className={k.last_day < t ? "text-danger" : undefined}>Due {formatDate(k.last_day)}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className="stack-lg">
      {done && <p className="callout-info">{done}</p>}
      {orphans.length > 0 && (
        <section>
          <h2 className="section-title">Separated without a case</h2>
          <div className="req-list">
            {orphans.map((e) => (
              <div key={e.id} className="req">
                <div className="req-main"><PersonCell person={e} sub={`${REASON_LABEL[e.separation_reason!]} · last day ${formatDate(e.end_date!)}`} /></div>
                <div className="req-side"><Button size="sm" onClick={() => { const r = startOffboarding(me.id, e.id); setDone(r.body ?? `Started ${displayName(e)}'s case with the standard clearance.`); }}>Start a case</Button></div>
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2 className="section-title">Open</h2>
        {open.length ? table(open) : <EmptyState title="Nobody is leaving" body="Accepting a resignation, or recording a separation on a profile, opens a case." />}
      </section>
      {closed.length > 0 && <section><h2 className="section-title">Closed</h2>{table(closed)}</section>}
    </div>
  );
}

function ResignationsTab() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [accepting, setAccepting] = useState<Resignation | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const rows = [...db.resignations].sort((a, b) => (a.status === "submitted" ? 0 : 1) - (b.status === "submitted" ? 0 : 1) || b.filed_at.localeCompare(a.filed_at));
  if (!rows.length) return <EmptyState title="No resignations" body="People resign from My employment. Their letter shows up here for you to accept." />;
  return (
    <div className="stack-lg">
      {done && <p className="callout-info">{done}</p>}
      <div className="req-list">
        {rows.map((r) => {
          const e = db.employees.find((x) => x.id === r.employee_id)!;
          const short = r.proposed_last_day < addDays(r.letter_date, NOTICE_DAYS);
          return (
            <div key={r.id} className="req">
              <div className="req-main">
                <PersonCell person={e} sub={e.job_title} />
                <span className="small">Letter dated {formatDate(r.letter_date)}. {r.status === "accepted" ? `Last day ${formatDate(r.last_day!)}.` : `Proposes ${formatDate(r.proposed_last_day)}${short ? `, ${daysBetween(r.letter_date, r.proposed_last_day)} days' notice` : ""}.`}{r.reason ? ` "${r.reason}"` : ""}</span>
                {r.short_notice && r.status === "submitted" && <span className="small text-warn">Asks for a shorter notice than {NOTICE_DAYS} days. Accepting it early needs a waiver note.</span>}
                {r.waiver_note && <span className="muted small">Shorter notice agreed: {r.waiver_note}</span>}
              </div>
              <div className="req-side">
                {r.status === "submitted" ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => { const x = withdrawResignation(me.id, r.id); setDone(x.body ?? `Withdrew ${displayName(e)}'s resignation.`); }}>Withdraw</Button>
                    {r.employee_id !== me.id && <Button size="sm" variant="primary" onClick={() => { setDone(null); setAccepting(r); }}>Accept</Button>}
                  </>
                ) : <span className={`badge ${r.status === "accepted" ? "badge-offboarded" : "badge-on_leave"}`}>{r.status === "accepted" ? "Accepted" : "Withdrawn"}</span>}
              </div>
            </div>
          );
        })}
      </div>
      {accepting && <AcceptDialog r={accepting} onClose={(m) => { setAccepting(null); if (m) setDone(m); }} />}
    </div>
  );
}

function AcceptDialog({ r, onClose }: { r: Resignation; onClose: (msg?: string) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const e = db.employees.find((x) => x.id === r.employee_id)!;
  const [lastDay, setLastDay] = useState(r.proposed_last_day);
  const [waiver, setWaiver] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const full = addDays(r.letter_date, NOTICE_DAYS);
  const short = /^\d{4}-\d{2}-\d{2}$/.test(lastDay) && lastDay < full;
  const save = () => {
    const x = acceptResignation(me.id, r.id, { last_day: lastDay, waiver_note: short ? waiver : null });
    if (Object.keys(x).length) setErrors(x);
    else onClose(`Accepted. ${displayName(e)}'s last day is ${formatDate(lastDay)}; the offboarding case is open and final pay is due ${formatDate(addDays(lastDay, 30))}.`);
  };
  return (
    <Dialog title={`Accept ${displayName(e)}'s resignation`} description={`Letter dated ${formatDate(r.letter_date)}. The full ${NOTICE_DAYS} days' notice ends ${formatDate(full)} (Art. 300).`} onClose={() => onClose()}
      footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={save}>Accept and open the case</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="Last day" hint={short ? `${daysBetween(r.letter_date, lastDay)} days' notice.` : "The full notice."} error={errors.last_day}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={lastDay} onChange={(ev) => setLastDay(ev.target.value)} />}</Field>
        {short && <div className="span-2"><Field label="Why the company agreed to a shorter notice" hint="Kept on the case. Without it, they serve the full notice." error={errors.waiver_note}>{(id, d) => <textarea id={id} aria-describedby={d} rows={3} value={waiver} onChange={(ev) => setWaiver(ev.target.value)} />}</Field></div>}
      </div>
    </Dialog>
  );
}

function CoeTab() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [recording, setRecording] = useState(false);
  const [reading, setReading] = useState<CoeRequest | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const t = today();
  const open = db.coe_requests.filter((r) => !r.issued_at).sort((a, b) => a.requested_at.localeCompare(b.requested_at));
  const issued = db.coe_requests.filter((r) => r.issued_at).sort((a, b) => b.issued_at!.localeCompare(a.issued_at!));
  const row = (r: CoeRequest) => {
    const e = db.employees.find((x) => x.id === r.employee_id)!;
    const late = !r.issued_at && coeDue(r) < t;
    return (
      <div key={r.id} className="req">
        <div className="req-main">
          <PersonCell person={e} sub={`${e.job_title}${e.status === "offboarded" ? ` · left ${formatDate(e.end_date!)}` : ""}`} />
          <span className="small">For {r.purpose}{r.include_pay ? ", with pay" : ""}. Asked {formatDate(r.requested_at.slice(0, 10))}{r.requested_by !== r.employee_id ? ", recorded by HR" : ""}.</span>
          {r.issued_at ? <span className="muted small">{r.number}, issued {formatDate(r.issued_at.slice(0, 10))}</span> : <span className={`small ${late ? "text-danger" : ""}`}>Due {formatDate(coeDue(r))}{late ? ", overdue" : ""}. Issue it whether or not clearance is done.</span>}
        </div>
        <div className="req-side">
          {r.issued_at ? <Button size="sm" variant="ghost" onClick={() => setReading(r)}>View</Button>
            : <Button size="sm" variant="primary" onClick={() => { const x = issueCoe(me.id, r.id); if (x.body) setDone(x.body); else { setDone(`Issued to ${displayName(e)}.`); } }}>Issue</Button>}
        </div>
      </div>
    );
  };
  return (
    <div className="stack-lg">
      {done && <p className="callout-info">{done}</p>}
      <div className="table-foot"><Button size="sm" icon="plus" onClick={() => { setDone(null); setRecording(true); }}>Record a request</Button></div>
      <section>
        <h2 className="section-title">To issue</h2>
        {open.length ? <div className="req-list">{open.map(row)}</div> : <EmptyState title="Nothing to issue" body="Certificates are due 3 days after the request (Labor Advisory 06-20)." />}
      </section>
      {issued.length > 0 && <section><h2 className="section-title">Issued</h2><div className="req-list">{issued.map(row)}</div></section>}
      {recording && <RecordCoeDialog onClose={(m) => { setRecording(false); if (m) setDone(m); }} />}
      {reading && <CoeDialog r={reading} onClose={() => setReading(null)} />}
    </div>
  );
}

export function CoeDialog({ r, onClose }: { r: CoeRequest; onClose: () => void }) {
  return (
    <Dialog title={r.number ?? "Certificate of employment"} description={`Issued ${formatDate(r.issued_at!.slice(0, 10))}. Kept as issued.`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <pre className="coe-text">{r.text}</pre>
    </Dialog>
  );
}

function RecordCoeDialog({ onClose }: { onClose: (msg?: string) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const people = [...db.employees].sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const [who, setWho] = useState(people.find((e) => e.status === "offboarded")?.id ?? people[0].id);
  const [purpose, setPurpose] = useState("");
  const [pay, setPay] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => { const x = requestCoe(me.id, who, { purpose, include_pay: pay }); if (Object.keys(x).length) setErrors(x); else onClose(`Recorded. Due ${formatDate(addDays(today(), 3))}.`); };
  return (
    <Dialog title="Record a request" description="For former employees, who no longer sign in, or a request that came by email or letter." onClose={() => onClose()}
      footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={save}>Record</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <div className="span-2"><Field label="Person" error={errors.employee_id}>{(id, d) => <select id={id} aria-describedby={d} value={who} onChange={(e) => setWho(e.target.value)}>{people.map((e) => <option key={e.id} value={e.id}>{displayName(e)}{e.status === "offboarded" ? " (former)" : ""}</option>)}</select>}</Field></div>
        <div className="span-2"><Field label="What it's for" error={errors.purpose}>{(id, d) => <input id={id} aria-describedby={d} value={purpose} placeholder="A new job" onChange={(e) => setPurpose(e.target.value)} />}</Field></div>
        <Toggle label="State their pay" checked={pay} onChange={setPay} hint="Only when they ask for it." />
      </div>
    </Dialog>
  );
}
