"use client";

import Link from "next/link";
import { useState } from "react";
import { record2316, recordFinalPay, saveExitInterview, tickClearance, today, useCurrentUser, useDb } from "@/lib/store";
import { AREA_LABEL, AREA_ORDER, canTick, caseAccess, caseItems, caseProgress, financeFacts, openPoints, REASON_LABEL, unreturnedNote } from "@/lib/offboarding";
import { finalPay } from "@/lib/finalpay";
import { displayName, formatDate } from "@/lib/format";
import type { ClearanceItem, OffboardingCase } from "@/lib/types";
import { Avatar, Button, Dialog, EmptyState, Field, Icon, Progress } from "@/components/ui";
import { peso } from "@/features/benefits/Claims";
import { FinalPayDue } from "./OffboardingView";

const OWNER: Record<ClearanceItem["owner"], string> = { manager: "Their manager", admin: "Admin", hr: "HR" };

/** One case: clearance by area, final pay and the 2316, the exit interview. */
export function OffboardingCaseView({ id }: { id: string }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [dialog, setDialog] = useState<"pay" | "2316" | "exit" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const k = db.offboarding_cases.find((x) => x.id === id);
  const access = k ? caseAccess(db, me, k) : null;
  if (!k || !access) return <div className="page"><EmptyState title="Case not found" body="It doesn't exist, or it isn't yours to see." /></div>;
  const t = today();
  const e = db.employees.find((x) => x.id === k.employee_id)!;
  const hr = access === "hr";
  const self = access === "self";
  const items = caseItems(db, k.id);
  const p = caseProgress(db, k);
  const left = openPoints(db, k);
  const fin = hr ? financeFacts(db, e, t) : null;
  const tick = (i: ClearanceItem, done: boolean) => { const r = tickClearance(me.id, k.id, i.id, done); setError(r.body ?? null); };
  const resignation = k.resignation_id ? db.resignations.find((r) => r.id === k.resignation_id) : undefined;

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Breadcrumb">
        {self ? <Link href="/my-employment">My employment</Link> : <Link href="/offboarding">Offboarding</Link>}
        <Icon name="chevronRight" size={14} /><span aria-current="page">{displayName(e)}</span>
      </nav>
      <header className="profile-head">
        <Avatar person={e} size={64} />
        <div className="profile-title">
          <h1>{self ? "Your last day" : displayName(e)}</h1>
          <p className="muted">{e.job_title} · {REASON_LABEL[k.reason]} · last day {formatDate(k.last_day)}{k.closed_at ? ` · closed ${formatDate(k.closed_at.slice(0, 10))}` : ""}</p>
        </div>
        {!self && <div className="profile-actions"><Link href={`/employees/${e.id}`} className="btn btn-secondary btn-md">View profile</Link></div>}
      </header>

      <div className="case-grid">
        <div className="stack-lg">
          {error && <p className="callout-warn">{error}</p>}
          {self && <p className="callout-info">Your final pay is due by {formatDate(k.final_pay_due)}, 30 days after your last day, even if clearance isn't finished. Your certificate of employment comes within 3 days of asking, under My employment.</p>}
          <div className="case-progress">
            <div className="case-progress-row">
              <strong className="num">{p.done} of {p.total} clearance items done</strong>
              {!k.closed_at && <span className="muted">{left.length ? `Left: ${left.join(", ")}` : "Ready to close"}</span>}
            </div>
            <Progress value={p.done} max={p.total} label="Clearance progress" />
          </div>
          {AREA_ORDER.map((area) => {
            const rows = items.filter((i) => i.area === area);
            if (!rows.length) return null;
            return (
              <section key={area} className="phase">
                <h2>{AREA_LABEL[area]} <span className="count">{rows.filter((i) => i.done_at).length}/{rows.length}</span></h2>
                <ul className="tasks">
                  {rows.map((i) => {
                    const can = !k.closed_at && canTick(db, me, k, i);
                    const asset = i.asset_id ? db.assets.find((a) => a.id === i.asset_id) : undefined;
                    const by = i.done_by ? db.employees.find((x) => x.id === i.done_by) : undefined;
                    return (
                      <li key={i.id} className={`task clear-task ${i.done_at ? "task-done" : ""}`}>
                        <label className={`task-check ${can ? "" : "task-locked"}`}>
                          <input type="checkbox" checked={!!i.done_at} disabled={!can} onChange={(ev) => tick(i, ev.target.checked)} />
                          <span className="box" aria-hidden="true"><Icon name="check" size={14} /></span>
                          <span className="task-title">{i.title}{asset?.serial ? <span className="muted small"> · {asset.serial}</span> : null}</span>
                        </label>
                        <span className="task-owner">{OWNER[i.owner]}</span>
                        <span className="task-due small">{i.done_at ? `${by ? displayName(by).split(" ")[0] : "Done"}, ${formatDate(i.done_at.slice(0, 10))}` : ""}</span>
                        {hr && !i.done_at && asset && <p className="clear-note muted small">{unreturnedNote(asset)}</p>}
                        {hr && !i.done_at && i.title.startsWith("Settle loans") && fin && <p className="clear-note small">{fin.loans.length ? fin.loans.map((l) => `${l.loan.purpose ?? l.info.label}: ${peso(l.balance)} left`).join("; ") + ". Deducted from final pay only as their signed authorization allows." : "No loans or cash advances."}</p>}
                        {hr && !i.done_at && i.title.startsWith("Liquidate") && fin && <p className="clear-note small">{fin.claims.length ? `${fin.claims.length} open ${fin.claims.length === 1 ? "claim" : "claims"}: ${fin.claims.map((c) => `${peso(c.amount)}, ${c.description}`).join("; ")}. Decide them before final pay.` : "No open claims."}</p>}
                        {i.note && <p className="clear-note muted small">{i.note}</p>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>

        <aside className="stack-lg">
          <section className="panel">
            <h2>Deadlines</h2>
            <dl className="dl dl-stack">
              <div><dt>Final pay</dt><dd><FinalPayDue k={k} />{k.final_pay_amount != null && hr && <span className="cell-sub num">{peso(k.final_pay_amount)}</span>}<span className="cell-sub">Within 30 days of the last day (LA 06-20). Clearance can't hold it.</span></dd></div>
              <div><dt>BIR Form 2316</dt><dd>{k.form_2316_given_on ? `Given ${formatDate(k.form_2316_given_on)}` : <span className={k.last_day < t ? "text-danger" : undefined}>Due {formatDate(k.last_day)}, on the last day</span>}</dd></div>
            </dl>
            {hr && !k.closed_at && (
              <div className="btn-row">
                {!k.final_pay_released_on && <Button size="sm" variant="primary" onClick={() => setDialog("pay")}>Record final pay</Button>}
                {!k.form_2316_given_on && <Button size="sm" onClick={() => setDialog("2316")}>Record 2316 given</Button>}
              </div>
            )}
          </section>
          {resignation && !self && (
            <section className="panel">
              <h2>Resignation</h2>
              <p className="small">Letter dated {formatDate(resignation.letter_date)}{resignation.reason ? `: "${resignation.reason}"` : "."}</p>
              {resignation.waiver_note && <p className="muted small">Shorter notice agreed: {resignation.waiver_note}</p>}
            </section>
          )}
          {hr && (
            <section className="panel">
              <div className="panel-head"><h2>Exit interview</h2><Button size="sm" variant="ghost" onClick={() => setDialog("exit")}>{k.exit_interview ? "Edit" : "Add notes"}</Button></div>
              {k.exit_interview ? <p className="prewrap small">{k.exit_interview}</p> : <p className="muted small">No notes yet. Only admin and HR see them.</p>}
            </section>
          )}
        </aside>
      </div>
      {dialog === "pay" && <FinalPayDialog k={k} onClose={() => setDialog(null)} />}
      {dialog === "2316" && <Form2316Dialog k={k} onClose={() => setDialog(null)} />}
      {dialog === "exit" && <ExitDialog k={k} onClose={() => setDialog(null)} />}
    </div>
  );
}

function FinalPayDialog({ k, onClose }: { k: OffboardingCase; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const e = db.employees.find((x) => x.id === k.employee_id)!;
  const fp = finalPay(db, e, k.last_day, k.reason, `${today()}T00:00:00Z`);
  const [on, setOn] = useState(today());
  const [amount, setAmount] = useState(fp.total);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const unreturned = caseItems(db, k.id).filter((i) => i.asset_id && !i.done_at);
  const save = () => { const r = recordFinalPay(me.id, k.id, { released_on: on, amount }); if (Object.keys(r).length) setErrors(r); else onClose(); };
  return (
    <Dialog title="Record final pay released" description={`Due ${formatDate(k.final_pay_due)}. The amount comes from the final pay statement on ${displayName(e)}'s profile.`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Record</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        {unreturned.length > 0 && <p className="callout-warn span-2">{unreturned.length} {unreturned.length === 1 ? "asset isn't" : "assets aren't"} back. Their value isn't taken from final pay unless {displayName(e)} authorized it in writing (Art. 113), or, for loss or damage, after a hearing and proof (Arts. 114 and 115).</p>}
        <Field label="Released on" error={errors.released_on}>{(id, d) => <input id={id} aria-describedby={d} type="date" max={today()} value={on} onChange={(ev) => setOn(ev.target.value)} />}</Field>
        <Field label="Net amount" error={errors.amount}>{(id, d) => <input id={id} aria-describedby={d} type="number" step="0.01" value={amount} onChange={(ev) => setAmount(Number(ev.target.value))} />}</Field>
      </div>
    </Dialog>
  );
}

function Form2316Dialog({ k, onClose }: { k: OffboardingCase; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [on, setOn] = useState(k.last_day < today() ? k.last_day : today());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => { const r = record2316(me.id, k.id, on); if (Object.keys(r).length) setErrors(r); else onClose(); };
  return (
    <Dialog title="Record BIR Form 2316 given" description="Due on the last day. The year-to-date figures are under Payroll, Year-end." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Record</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="Given on" error={errors.given_on}>{(id, d) => <input id={id} aria-describedby={d} type="date" max={today()} value={on} onChange={(ev) => setOn(ev.target.value)} />}</Field>
      </div>
    </Dialog>
  );
}

function ExitDialog({ k, onClose }: { k: OffboardingCase; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [notes, setNotes] = useState(k.exit_interview ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => { const r = saveExitInterview(me.id, k.id, notes); if (Object.keys(r).length) setErrors(r); else onClose(); };
  return (
    <Dialog title="Exit interview" description="Why they're leaving, what worked, what didn't. Only admin and HR see these notes." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <div className="span-2"><Field label="Notes" error={errors.notes}>{(id, d) => <textarea id={id} aria-describedby={d} rows={6} value={notes} onChange={(ev) => setNotes(ev.target.value)} />}</Field></div>
      </div>
    </Dialog>
  );
}
