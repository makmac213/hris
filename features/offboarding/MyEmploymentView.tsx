"use client";

import Link from "next/link";
import { useState } from "react";
import { fileResignation, requestCoe, today, useCurrentUser, useDb, withdrawResignation } from "@/lib/store";
import { ASSET_LABEL, caseProgress, coeDue, NOTICE_DAYS, positions, type ResignationInput } from "@/lib/offboarding";
import { addDays, formatDate } from "@/lib/format";
import type { CoeRequest } from "@/lib/types";
import { Button, Dialog, Field } from "@/components/ui";
import { Toggle } from "@/features/payroll/SettingsDialog";
import { CoeDialog, FinalPayDue } from "./OffboardingView";

/** Everyone: my positions and dates, my certificates, the company assets I hold, and resigning. */
export function MyEmploymentView() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [dialog, setDialog] = useState<"coe" | "resign" | null>(null);
  const [reading, setReading] = useState<CoeRequest | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const ps = positions(db, me);
  const coes = db.coe_requests.filter((r) => r.employee_id === me.id).sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  const assets = db.assets.filter((a) => a.employee_id === me.id);
  const resignation = db.resignations.filter((r) => r.employee_id === me.id && r.status !== "withdrawn").sort((a, b) => b.filed_at.localeCompare(a.filed_at))[0];
  const kase = db.offboarding_cases.find((k) => k.employee_id === me.id);
  const pendingCoe = coes.some((r) => !r.issued_at);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>My employment</h1>
          <p className="muted">Your positions and dates, certificates of employment, and the company things you hold.</p>
        </div>
      </header>
      <div className="stack-lg">
        {done && <p className="callout-info">{done}</p>}
        <section className="panel">
          <h2>Positions</h2>
          <ol className="timeline">
            {[...ps].reverse().map((p, i) => (
              <li key={p.from}>
                <span className="timeline-date num">{formatDate(p.from)}</span>
                <div className="timeline-body"><strong>{p.title}</strong><span className="muted small">{i === 0 ? (me.end_date ? `Until ${formatDate(me.end_date)}` : "Current") : `Until ${formatDate(addDays([...ps].reverse()[i - 1].from, -1))}`}</span></div>
              </li>
            ))}
          </ol>
        </section>

        <section className="panel">
          <div className="panel-head"><h2>Certificates of employment</h2>{!pendingCoe && <Button size="sm" icon="plus" onClick={() => { setDone(null); setDialog("coe"); }}>Ask for one</Button>}</div>
          {coes.length ? (
            <div className="req-list">
              {coes.map((r) => (
                <div key={r.id} className="req">
                  <div className="req-main">
                    <strong>For {r.purpose}</strong>
                    <span className="muted small">{r.issued_at ? `${r.number}, issued ${formatDate(r.issued_at.slice(0, 10))}` : `Asked ${formatDate(r.requested_at.slice(0, 10))}. HR issues it by ${formatDate(coeDue(r))}.`}{r.include_pay ? " States your pay." : ""}</span>
                  </div>
                  <div className="req-side">{r.issued_at ? <Button size="sm" variant="ghost" onClick={() => setReading(r)}>View</Button> : <span className="badge badge-onboarding">With HR</span>}</div>
                </div>
              ))}
            </div>
          ) : <p className="muted">None yet. HR issues one within 3 days of asking, for a loan, a visa or a new job.</p>}
        </section>

        <section className="panel">
          <h2>Company things you hold</h2>
          {assets.length ? (
            <ul className="plain-list">
              {assets.map((a) => <li key={a.id}>{a.name} <span className="muted small">· {ASSET_LABEL[a.kind]}{a.serial ? ` · ${a.serial}` : ""} · since {formatDate(a.issued_on!)}</span></li>)}
            </ul>
          ) : <p className="muted">Nothing on record.</p>}
        </section>

        <section className="panel">
          <div className="panel-head"><h2>Leaving</h2>{!resignation && !me.end_date && <Button size="sm" variant="ghost" onClick={() => { setDone(null); setDialog("resign"); }}>Resign</Button>}</div>
          {kase ? (
            <dl className="dl">
              <div><dt>Last day</dt><dd>{formatDate(kase.last_day)}</dd></div>
              <div><dt>Clearance</dt><dd>{caseProgress(db, kase).done} of {caseProgress(db, kase).total} done. <Link href={`/offboarding/${kase.id}`} className="link">See what's left</Link></dd></div>
              <div><dt>Final pay</dt><dd><FinalPayDue k={kase} /><span className="cell-sub">Within 30 days of your last day, even if clearance isn't finished.</span></dd></div>
            </dl>
          ) : resignation?.status === "submitted" ? (
            <div className="req-list">
              <div className="req">
                <div className="req-main">
                  <strong>Your resignation is with HR</strong>
                  <span className="muted small">Letter dated {formatDate(resignation.letter_date)}, last day {formatDate(resignation.proposed_last_day)}{resignation.short_notice ? ". You asked for a shorter notice; HR decides whether to agree." : "."}</span>
                </div>
                <div className="req-side"><Button size="sm" variant="ghost" onClick={() => { const r = withdrawResignation(me.id, resignation.id); setDone(r.body ?? "Withdrawn. Nothing changes."); }}>Withdraw</Button></div>
              </div>
            </div>
          ) : <p className="muted">To resign, give your letter's date and your last day, at least {NOTICE_DAYS} days after it. You can withdraw it until HR accepts it.</p>}
        </section>
      </div>
      {dialog === "coe" && <CoeRequestDialog onClose={(m) => { setDialog(null); if (m) setDone(m); }} />}
      {dialog === "resign" && <ResignDialog onClose={(m) => { setDialog(null); if (m) setDone(m); }} />}
      {reading && <CoeDialog r={reading} onClose={() => setReading(null)} />}
    </div>
  );
}

function CoeRequestDialog({ onClose }: { onClose: (msg?: string) => void }) {
  const { employee: me } = useCurrentUser();
  const [purpose, setPurpose] = useState("");
  const [pay, setPay] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => { const r = requestCoe(me.id, me.id, { purpose, include_pay: pay }); if (Object.keys(r).length) setErrors(r); else onClose(`Sent to HR. They issue it by ${formatDate(addDays(today(), 3))}.`); };
  return (
    <Dialog title="Ask for a certificate of employment" description="It states your positions and dates, and your pay only if you ask. It never states why anyone left." onClose={() => onClose()}
      footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={save}>Send to HR</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <div className="span-2"><Field label="What it's for" error={errors.purpose}>{(id, d) => <input id={id} aria-describedby={d} value={purpose} placeholder="A Pag-IBIG housing loan" onChange={(e) => setPurpose(e.target.value)} />}</Field></div>
        <Toggle label="State my pay" checked={pay} onChange={setPay} hint="Banks and embassies usually ask for it." />
      </div>
    </Dialog>
  );
}

function ResignDialog({ onClose }: { onClose: (msg?: string) => void }) {
  const { employee: me } = useCurrentUser();
  const t = today();
  const [f, setF] = useState<ResignationInput>({ letter_date: t, proposed_last_day: addDays(t, NOTICE_DAYS), reason: "", short_notice: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => { const r = fileResignation(me.id, f); if (Object.keys(r).length) setErrors(r); else onClose("Sent to HR. You can withdraw it until they accept it."); };
  return (
    <Dialog title="Resign" description={`The law asks for at least ${NOTICE_DAYS} days' notice (Labor Code Art. 300). If you need to leave sooner, ask; HR decides.`} onClose={() => onClose()}
      footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={save}>Send to HR</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="Date on your letter" error={errors.letter_date}>{(id, d) => <input id={id} aria-describedby={d} type="date" max={t} value={f.letter_date} onChange={(e) => setF({ ...f, letter_date: e.target.value })} />}</Field>
        <Field label="Your last day" error={errors.proposed_last_day}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.proposed_last_day} onChange={(e) => setF({ ...f, proposed_last_day: e.target.value })} />}</Field>
        <Toggle label="Ask for a shorter notice" checked={!!f.short_notice} onChange={(v) => setF({ ...f, short_notice: v })} hint="Until HR agrees, the full notice applies." />
        <div className="span-2"><Field label="Reason" hint="Optional. Only HR and your manager see it.">{(id, d) => <textarea id={id} aria-describedby={d} rows={3} value={f.reason ?? ""} onChange={(e) => setF({ ...f, reason: e.target.value })} />}</Field></div>
      </div>
    </Dialog>
  );
}
