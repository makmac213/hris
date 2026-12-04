"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
  decideCase, dropCase, extendExplanation, issueNoticeToExplain, saveHearing, startPreventiveSuspension, submitExplanation, today, useCurrentUser, useDb,
} from "@/lib/store";
import {
  ACTION_LABEL, CASE_STATE_LABEL, GRAVITY_LABEL, JUST_CAUSE_LABEL, MAX_SUSPENSION_DAYS, MIN_EXPLANATION_DAYS, PREVENTIVE_UNPAID_DAYS, caseAccess, caseState,
  formatHearing, isOpen, ladderFor, nextAction, nteWarning, ordinal, penaltyLabel, severity, type CaseState,
} from "@/lib/discipline";
import { addDays, displayName, formatDate } from "@/lib/format";
import type { DisciplinaryCase, Employee, PenaltyAction, PenaltyStep } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, Icon, RowMenu } from "@/components/ui";
import { Choice, Toggle } from "@/features/payroll/SettingsDialog";

const STATE_CLASS: Record<CaseState, string> = {
  reported: "badge-onboarding", waiting: "badge-onboarding", no_explanation: "badge-on_leave", explained: "badge-on_leave", hearing: "badge-on_leave", decided: "badge-offboarded", dropped: "badge-offboarded",
};
export const CaseBadge = ({ state }: { state: CaseState }) => <span className={`badge ${STATE_CLASS[state]}`}>{CASE_STATE_LABEL[state]}</span>;

const nowIso = () => `${today()}${new Date().toISOString().slice(10)}`;
const day = (iso: string | null) => (iso ? formatDate(iso.slice(0, 10)) : "");

/** The outcome in a few words: "3-day suspension, Nov 18 to Nov 20" or "Cleared". */
export function outcome(c: DisciplinaryCase): string {
  if (c.dropped_at) return "Dropped";
  if (!c.decided_at) return "";
  if (c.finding === "cleared") return "Cleared";
  if (c.penalty?.action === "suspension") return `${penaltyLabel(c.penalty)}, ${formatDate(c.suspension_start!)} to ${formatDate(c.suspension_end!)}`;
  return `${penaltyLabel(c.penalty)}${c.penalty?.action === "dismissal" ? `, effective ${formatDate(c.effective_date!)}` : ""}`;
}

const REPORTER_STATE: Record<CaseState, string> = {
  reported: "HR hasn't acted on it yet.", waiting: "HR issued a notice to explain.", no_explanation: "HR issued a notice to explain.", explained: "HR is deciding.",
  hearing: "A hearing is set.", decided: "HR has decided it.", dropped: "HR closed it without a decision.",
};

type Step = "nte" | "extend" | "explain" | "hearing" | "held" | "preventive" | "decide" | "drop";

/** One case: its steps as a timeline, and the next action for whoever is looking. */
export function CaseView({ id }: { id: string }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [step, setStep] = useState<Step | null>(null);
  const c = db.disciplinary_cases.find((x) => x.id === id);
  const access = c ? caseAccess(me, c) : null;
  if (!c || !access) return <div className="page"><EmptyState title="Case not found" body="It doesn't exist, or it isn't yours to see." /></div>;

  const t = today();
  const emp = db.employees.find((e) => e.id === c.employee_id)!;
  const type = db.offense_types.find((x) => x.id === c.offense_type_id)!;
  const state = caseState(c, t);
  const open = isOpen(c, t);
  const hr = access === "full";
  const self = access === "subject";
  const l = ladderFor(db, c);
  const next = hr ? nextAction(c, t, nowIso()) : null;
  const name = (eid: string | null) => (eid ? displayName(db.employees.find((e) => e.id === eid)!) : "");

  const primary: { label: string; step: Step } | null = hr
    ? state === "reported" ? { label: "Issue notice to explain", step: "nte" }
      : state === "hearing" && !c.hearing_at ? { label: "Schedule hearing", step: "hearing" }
      : state === "hearing" && c.hearing_at! <= nowIso() ? { label: "Record hearing", step: "held" }
      : state === "explained" || state === "no_explanation" ? { label: "Decide", step: "decide" }
      : null
    : self && open && !c.explained_at ? { label: "Write your explanation", step: "explain" } : null;
  const more: { label: string; run: () => void }[] = hr && open ? [
    ...(state === "waiting" || state === "no_explanation" ? [{ label: "Extend the due date", run: () => setStep("extend") }] : []),
    ...(c.nte_issued_at && !c.explained_at ? [{ label: "Record a paper explanation", run: () => setStep("explain") }] : []),
    ...(c.nte_issued_at && !c.hearing_at ? [{ label: "Schedule a hearing", run: () => setStep("hearing") }] : []),
    ...(c.hearing_at && !c.hearing_held && primary?.step !== "held" && c.hearing_at <= nowIso() ? [{ label: "Record the hearing", run: () => setStep("held") }] : []),
    ...(c.nte_issued_at && !c.preventive_start ? [{ label: "Preventive suspension", run: () => setStep("preventive") }] : []),
    { label: "Close without a decision", run: () => setStep("drop") },
  ] : [];

  const items: { when: string; title: string; body: ReactNode; pending?: boolean }[] = [];
  if (hr) items.push({ when: day(c.reported_at), title: `Reported by ${name(c.reported_by)}`, body: <><p>{c.description}</p>{c.witnesses && <p className="muted small">Witnesses and evidence: {c.witnesses}</p>}</> });
  if (c.nte_issued_at) items.push({
    when: day(c.nte_issued_at), title: "Notice to explain",
    body: <><p>{c.nte_text}</p><p className="muted small">{nteWarning(c, type)} Explanation due {formatDate(c.explanation_due!)}.{hr ? ` Issued by ${name(c.nte_issued_by)}.` : ""}</p></>,
  });
  else if (open && hr) items.push({ when: "", title: "Notice to explain", body: <p className="muted">Not issued yet. The employee hasn't been told.</p>, pending: true });
  if (c.preventive_start) items.push({
    when: day(c.preventive_start), title: "Preventive suspension",
    body: <><p>{formatDate(c.preventive_start)} to {formatDate(c.preventive_end!)}. Unpaid up to day {PREVENTIVE_UNPAID_DAYS}; paid after.</p>{hr && <p className="muted small">{c.preventive_reason}</p>}</>,
  });
  if (c.explained_at) items.push({
    when: day(c.explained_at), title: c.explanation_recorded_by ? `Explanation, recorded by ${name(c.explanation_recorded_by)}` : "Explanation",
    body: <><p className="prewrap">{c.explanation}</p>{c.hearing_requested && <p className="muted small">Asked for a hearing.</p>}</>,
  });
  else if (c.nte_issued_at && open) items.push({ when: "", title: "Explanation", body: <p className="muted">{state === "no_explanation" ? `None came in by ${formatDate(c.explanation_due!)}.` : `Due ${formatDate(c.explanation_due!)}.`}</p>, pending: true });
  if (c.hearing_at) items.push({
    when: day(c.hearing_at), title: c.hearing_held ? "Hearing held" : "Hearing scheduled",
    body: c.hearing_held ? <p className="prewrap">{c.hearing_notes}</p> : <p>{formatHearing(c.hearing_at)}, {c.hearing_place}. {self ? "You can bring a representative." : "The employee can bring a representative."}</p>,
    pending: !c.hearing_held,
  });
  else if (c.hearing_requested && open) items.push({ when: "", title: "Hearing", body: <p className="muted">Asked for. Not scheduled yet.</p>, pending: true });
  if (c.decided_at) items.push({
    when: day(c.decided_at), title: `Decision: ${outcome(c)}`,
    body: <><p className="prewrap">{c.decision_reasons}</p>{hr && <p className="muted small">Decided by {name(c.decided_by)}.</p>}</>,
  });
  if (c.dropped_at) items.push({ when: day(c.dropped_at), title: "Closed without a decision", body: <p>{c.dropped_reason}</p> });

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Breadcrumb">
        {self ? <Link href="/my-cases">My cases</Link> : hr ? <Link href="/discipline">Discipline</Link> : <Link href="/employees">Employees</Link>}
        <Icon name="chevronRight" size={14} /><span aria-current="page">{displayName(emp)}</span>
      </nav>
      <header className="page-head">
        <div>
          <h1>{type.name}</h1>
          <p className="muted">{self ? "About you" : displayName(emp)} · {type.code} · {formatDate(c.incident_date)} · <CaseBadge state={state} /></p>
        </div>
        {(primary || more.length > 0) && (
          <div className="head-actions">
            {more.length > 0 && <RowMenu label="More actions" items={more} />}
            {primary && <Button variant="primary" onClick={() => setStep(primary.step)}>{primary.label}</Button>}
          </div>
        )}
      </header>

      {access === "reporter" ? (
        <section className="panel">
          <p>You reported this on {day(c.reported_at)}. {REPORTER_STATE[state]} HR handles the case; the details stay between HR and {displayName(emp)}.</p>
        </section>
      ) : (
        <div className="stack-lg">
          {next && next !== "Decide" && next !== "Issue the notice to explain" && <p className="callout-info">{next}.</p>}
          {self && state === "waiting" && <p className="callout-info">Write your side by {formatDate(c.explanation_due!)}. HR decides only after reading it, and you can ask for a hearing.</p>}
          <section className="panel">
            <dl className="dl dl-wide">
              {!self && <div><dt>Employee</dt><dd><Link href={`/employees/${emp.id}?tab=conduct`}>{displayName(emp)}</Link><span className="cell-sub">{emp.job_title}</span></dd></div>}
              <div><dt>Rule</dt><dd>{type.code}, {type.name}<span className="cell-sub">{GRAVITY_LABEL[type.gravity]}{type.just_cause ? ` · just cause: ${JUST_CAUSE_LABEL[type.just_cause].toLowerCase()}` : ""}</span></dd></div>
              {hr && <div><dt>Offense</dt><dd>{ordinal(l.n)} within {type.reset_months} months{l.prior.length > 0 && <span className="cell-sub">Earlier: {l.prior.map((p) => `${formatDate(p.incident_date)}, ${penaltyLabel(p.penalty).toLowerCase()}`).join("; ")}</span>}</dd></div>}
              <div><dt>{c.decided_at ? "Outcome" : "Can lead to"}</dt><dd>{c.decided_at || c.dropped_at ? outcome(c) : penaltyLabel(c.nte_possible_penalty ?? l.max)}</dd></div>
            </dl>
          </section>
          <section className="panel">
            <h2>Steps</h2>
            <ol className="timeline">
              {items.map((it, i) => (
                <li key={i} className={it.pending ? "timeline-pending" : undefined}>
                  <span className="timeline-date num">{it.when || "Next"}</span>
                  <div className="timeline-body"><strong>{it.title}</strong>{it.body}</div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}

      {step === "nte" && <NteDialog c={c} emp={emp} onClose={() => setStep(null)} />}
      {step === "extend" && <ExtendDialog c={c} onClose={() => setStep(null)} />}
      {step === "explain" && <ExplainDialog c={c} self={self} emp={emp} onClose={() => setStep(null)} />}
      {(step === "hearing" || step === "held") && <HearingDialog c={c} held={step === "held"} onClose={() => setStep(null)} />}
      {step === "preventive" && <PreventiveDialog c={c} emp={emp} onClose={() => setStep(null)} />}
      {step === "decide" && <DecisionDialog c={c} emp={emp} onClose={() => setStep(null)} />}
      {step === "drop" && <DropDialog c={c} onClose={() => setStep(null)} />}
    </div>
  );
}

// ---- Dialogs -------------------------------------------------------------------------------

function useSubmit(run: () => Record<string, string>, onClose: () => void) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  return { errors, submit: () => { const e = run(); if (Object.keys(e).length) setErrors(e); else onClose(); } };
}
const footer = (onClose: () => void, label: string, submit: () => void) => <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit}>{label}</Button></>;

function NteDialog({ c, emp, onClose }: { c: DisciplinaryCase; emp: Employee; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const l = ladderFor(db, c);
  const [text, setText] = useState(`On ${formatDate(c.incident_date)}, ${c.description.charAt(0).toLowerCase()}${c.description.slice(1)} This breaks rule ${l.type.code}, ${l.type.name.toLowerCase()}.`);
  const [due, setDue] = useState(addDays(today(), MIN_EXPLANATION_DAYS));
  const { errors, submit } = useSubmit(() => issueNoticeToExplain(c.id, me.id, { nte_text: text, explanation_due: due }), onClose);
  return (
    <Dialog wide title={`Notice to explain for ${displayName(emp)}`} description={`${displayName(emp)} is notified and can answer in PinoyHRIS. This is the first of the two written notices.`} onClose={onClose} footer={footer(onClose, "Issue notice", submit)}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <div className="span-2"><Field label="What they're asked to explain" hint="The specific acts, when and where, and the rule. A general charge isn't enough." error={errors.nte_text}>{(id, d) => <textarea id={id} aria-describedby={d} rows={6} value={text} onChange={(e) => setText(e.target.value)} />}</Field></div>
        <Field label="Explanation due" hint={`At least ${MIN_EXPLANATION_DAYS} calendar days.`} error={errors.explanation_due}>{(id, d) => <input id={id} aria-describedby={d} type="date" min={addDays(today(), MIN_EXPLANATION_DAYS)} value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
        <div><p className="small muted">The notice also says:</p><p className="small">{nteWarning({ ...c, nte_possible_penalty: l.max }, l.type)}</p><p className="small muted">{ordinal(l.n)} offense within {l.type.reset_months} months.</p></div>
      </div>
    </Dialog>
  );
}

function ExtendDialog({ c, onClose }: { c: DisciplinaryCase; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [due, setDue] = useState(addDays(c.explanation_due! < today() ? today() : c.explanation_due!, 3));
  const { errors, submit } = useSubmit(() => extendExplanation(c.id, me.id, due), onClose);
  return (
    <Dialog title="Give more time to explain" description={`Now due ${formatDate(c.explanation_due!)}. The employee is told the new date.`} onClose={onClose} footer={footer(onClose, "Extend", submit)}>
      {errors.body && <p className="callout-warn">{errors.body}</p>}
      <Field label="New due date" error={errors.explanation_due}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
    </Dialog>
  );
}

function ExplainDialog({ c, self, emp, onClose }: { c: DisciplinaryCase; self: boolean; emp: Employee; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [text, setText] = useState("");
  const [hearing, setHearing] = useState(false);
  const { errors, submit } = useSubmit(() => submitExplanation(c.id, me.id, { explanation: text, hearing_requested: hearing }), onClose);
  return (
    <Dialog wide title={self ? "Your explanation" : `Record ${displayName(emp)}'s explanation`} description={self ? "Tell your side: what happened and why. HR reads it before deciding anything." : "For an explanation given on paper. Attach the signed copy to their 201 file."} onClose={onClose} footer={footer(onClose, self ? "Submit" : "Record", submit)}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <div className="span-2"><Field label="Explanation" error={errors.explanation}>{(id, d) => <textarea id={id} aria-describedby={d} rows={8} value={text} onChange={(e) => setText(e.target.value)} />}</Field></div>
        <Toggle label={self ? "I'd like a hearing to explain in person" : "They asked for a hearing"} checked={hearing} onChange={setHearing} hint="HR then holds one before deciding. You can bring a representative." />
      </div>
    </Dialog>
  );
}

/** "2026-12-02T10:00" in Manila to an instant, and back. */
const fromLocal = (v: string) => (v ? new Date(`${v}:00+08:00`).toISOString() : "");
const toLocal = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16);

function HearingDialog({ c, held, onClose }: { c: DisciplinaryCase; held: boolean; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [at, setAt] = useState(c.hearing_at ? toLocal(c.hearing_at) : `${addDays(today(), 3)}T10:00`);
  const [place, setPlace] = useState(c.hearing_place ?? "");
  const [notes, setNotes] = useState("");
  const { errors, submit } = useSubmit(() => saveHearing(c.id, me.id, { hearing_at: fromLocal(at), hearing_place: place, held, notes }), onClose);
  return (
    <Dialog wide title={held ? "Record the hearing" : "Schedule a hearing"} description={held ? "The minutes: who attended and what was said. They become part of the record." : "The employee is notified and can bring a representative."} onClose={onClose} footer={footer(onClose, held ? "Save" : "Schedule", submit)}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label={held ? "Held on" : "Date and time"} hint="Philippine time." error={errors.hearing_at}>{(id, d) => <input id={id} aria-describedby={d} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />}</Field>
        <Field label="Place" hint={held ? "Optional." : "A room, or the video call link."} error={errors.hearing_place}>{(id, d) => <input id={id} aria-describedby={d} value={place} onChange={(e) => setPlace(e.target.value)} />}</Field>
        {held && <div className="span-2"><Field label="Minutes" error={errors.notes}>{(id, d) => <textarea id={id} aria-describedby={d} rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field></div>}
      </div>
    </Dialog>
  );
}

function PreventiveDialog({ c, emp, onClose }: { c: DisciplinaryCase; emp: Employee; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [start, setStart] = useState(today());
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState("");
  const { errors, submit } = useSubmit(() => startPreventiveSuspension(c.id, me.id, { start, days, reason }), onClose);
  return (
    <Dialog wide title={`Preventive suspension for ${displayName(emp)}`} description="Only when their presence is a serious and imminent threat to the life or property of the company or co-workers. It isn't a penalty, and it ends when the case is decided." onClose={onClose} footer={footer(onClose, "Start", submit)}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="Starts" error={errors.start}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
        <Field label="Calendar days" hint={days > PREVENTIVE_UNPAID_DAYS ? `Days ${PREVENTIVE_UNPAID_DAYS + 1} to ${days} are paid.` : `Unpaid. Up to ${PREVENTIVE_UNPAID_DAYS}; past that the law says pay them.`} error={errors.days}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={1} value={days} onChange={(e) => setDays(Number(e.target.value))} />}</Field>
        <div className="span-2"><Field label="Why it's needed" error={errors.reason}>{(id, d) => <textarea id={id} aria-describedby={d} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field></div>
      </div>
    </Dialog>
  );
}

const ACTIONS: PenaltyAction[] = ["verbal_warning", "written_warning", "suspension", "dismissal"];

function DecisionDialog({ c, emp, onClose }: { c: DisciplinaryCase; emp: Employee; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const l = ladderFor(db, c);
  const [finding, setFinding] = useState<"liable" | "cleared">("liable");
  const [action, setAction] = useState<PenaltyAction>(l.max.action);
  const [days, setDays] = useState(l.max.days ?? 1);
  const [start, setStart] = useState(addDays(today(), 1));
  const [effective, setEffective] = useState(today());
  const [reasons, setReasons] = useState("");
  const penalty: PenaltyStep = { action, days: action === "suspension" ? days : null };
  const allowed = ACTIONS.filter((a) => severity({ action: a, days: a === "suspension" ? 1 : null }) <= severity(l.max) && (a !== "dismissal" || !!l.type.just_cause));
  const { errors, submit } = useSubmit(() => decideCase(c.id, me.id, { finding, penalty: finding === "liable" ? penalty : null, suspension_start: start, effective_date: effective, reasons }), onClose);
  return (
    <Dialog wide title={`Decision for ${displayName(emp)}`} description="The notice of decision, the second written notice. The employee is notified." onClose={onClose} footer={footer(onClose, "Issue decision", submit)}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        {!c.explained_at && <p className="callout-warn span-2">No explanation came in by {formatDate(c.explanation_due!)}. The record will show they were given the chance.</p>}
        <Choice legend="Finding" value={finding} onChange={setFinding} options={[{ value: "liable", label: "Liable" }, { value: "cleared", label: "Cleared" }]} />
        {finding === "liable" && (
          <>
            <Choice legend="Penalty" value={action} onChange={setAction} options={allowed.map((a) => ({ value: a, label: ACTION_LABEL[a] }))}
              hint={`${ordinal(l.n)} offense within ${l.type.reset_months} months: the code of conduct allows up to a ${penaltyLabel(l.max).toLowerCase()}.${c.preventive_start ? " Weigh the preventive suspension already served." : ""}`} />
            {action === "suspension" && <>
              <Field label="Workdays" hint={`1 to ${Math.min(MAX_SUSPENSION_DAYS, l.max.action === "suspension" ? l.max.days! : MAX_SUSPENSION_DAYS)}.`} error={errors.penalty}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={1} value={days} onChange={(e) => setDays(Number(e.target.value))} />}</Field>
              <Field label="Starts" hint="Their next scheduled workdays from this date, unpaid." error={errors.suspension_start}>{(id, d) => <input id={id} aria-describedby={d} type="date" min={today()} value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
            </>}
            {action === "dismissal" && <div className="span-2"><Field label="Last day" hint="Sets their separation: dismissal for just cause. Final pay follows." error={errors.effective_date}>{(id, d) => <input id={id} aria-describedby={d} type="date" min={today()} value={effective} onChange={(e) => setEffective(e.target.value)} />}</Field></div>}
            {action !== "suspension" && errors.penalty && <p className="text-danger small span-2">{errors.penalty}</p>}
          </>
        )}
        <div className="span-2"><Field label="Reasons" hint="The facts found, how the explanation was weighed, and why this outcome." error={errors.reasons}>{(id, d) => <textarea id={id} aria-describedby={d} rows={6} value={reasons} onChange={(e) => setReasons(e.target.value)} />}</Field></div>
      </div>
    </Dialog>
  );
}

function DropDialog({ c, onClose }: { c: DisciplinaryCase; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [reason, setReason] = useState("");
  const { errors, submit } = useSubmit(() => dropCase(c.id, me.id, reason), onClose);
  return (
    <Dialog title="Close without a decision" description={c.nte_issued_at ? "The employee sees that the case was closed." : "The employee was never notified, and won't be."} onClose={onClose} footer={footer(onClose, "Close case", submit)}>
      {errors.body && <p className="callout-warn">{errors.body}</p>}
      <Field label="Why" error={errors.reason}>{(id, d) => <textarea id={id} aria-describedby={d} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
    </Dialog>
  );
}

/** A person's cases, for the profile and My cases. */
export function CaseList({ cases, mine }: { cases: DisciplinaryCase[]; mine?: boolean }) {
  const db = useDb();
  const t = today();
  if (!cases.length) return <p className="muted">{mine ? "Nothing on record." : "No discipline cases."}</p>;
  return (
    <div className="req-list">
      {cases.map((c) => {
        const type = db.offense_types.find((x) => x.id === c.offense_type_id)!;
        const s = caseState(c, t);
        return (
          <div key={c.id} className="req">
            <div className="req-main">
              <Link href={mine ? `/discipline/${c.id}` : `/discipline/${c.id}`} className="row-anchor"><strong>{type.name}</strong></Link>
              <span className="small muted">{type.code} · {formatDate(c.incident_date)}{outcome(c) ? ` · ${outcome(c)}` : ""}</span>
            </div>
            <div className="req-side"><CaseBadge state={s} />{mine && s === "waiting" && !c.explained_at && <span className="small muted">Due {formatDate(c.explanation_due!)}</span>}</div>
          </div>
        );
      })}
    </div>
  );
}

