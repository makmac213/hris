"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { hireApplicant, makeOffer, moveApplication, recordOfferResponse, scheduleInterview, submitFeedback, today, useCurrentUser, useDb } from "@/lib/store";
import {
  applicationAccess, applicationFor, candidateName, INTERVIEW_LABEL, monthlyMinimum, offerExpired, RECOMMENDATION_LABEL, SOURCE_LABEL, STAGE_LABEL, workEmailFor,
} from "@/lib/recruitment";
import { formatHearing } from "@/lib/discipline";
import { localToIso } from "@/lib/time";
import { addDays, displayName, formatDate } from "@/lib/format";
import type { Application, ApplicationStage, Candidate, Database, Interview, InterviewKind, InterviewRecommendation } from "@/lib/types";
import { Blank, Button, Dialog, EmptyState, Field, Icon, RowMenu } from "@/components/ui";
import { Choice } from "@/features/payroll/SettingsDialog";

export const nowIso = () => `${today()}${new Date().toISOString().slice(10)}`;
export const peso = (n: number) => `₱${Math.round(n).toLocaleString("en-PH")}`;

const STAGE_CLASS: Record<ApplicationStage, string> = {
  applied: "badge-offboarded", screening: "badge-onboarding", interview: "badge-onboarding", offer: "badge-on_leave", hired: "badge-active", rejected: "badge-danger", withdrawn: "badge-offboarded",
};
export const StageBadge = ({ stage }: { stage: ApplicationStage }) => <span className={`badge ${STAGE_CLASS[stage]}`}>{STAGE_LABEL[stage]}</span>;

/** The offer's state in words, with "expired" for one past its date. */
export function offerText(a: Application, t: string) {
  if (!a.offer_status) return null;
  if (offerExpired(a, t)) return `Expired ${formatDate(a.offer_expires!)}`;
  return { sent: `Waiting for an answer by ${formatDate(a.offer_expires!)}`, accepted: "Accepted", declined: "Declined", withdrawn: "Withdrawn" }[a.offer_status];
}

/** What happens next for an application, for HR and the hiring manager. */
export function nextFor(db: Database, a: Application, t: string, now: string): string | null {
  if (a.closed_at) return null;
  const ivs = db.interviews.filter((i) => i.application_id === a.id);
  const waiting = ivs.find((i) => !i.submitted_at && i.at < now);
  const upcoming = ivs.filter((i) => !i.submitted_at && i.at >= now).sort((x, y) => x.at.localeCompare(y.at))[0];
  if (a.stage === "applied") return "Screen the resume and move them on, or reject.";
  if (a.stage === "screening") return "Schedule an interview, or reject.";
  if (a.stage === "interview") {
    const who = (i: Interview) => displayName(db.employees.find((e) => e.id === i.interviewer_id)!);
    if (waiting) return `Waiting for ${who(waiting)}'s feedback on the ${INTERVIEW_LABEL[waiting.kind].toLowerCase()}.`;
    if (upcoming) return `${INTERVIEW_LABEL[upcoming.kind]} with ${who(upcoming)} on ${formatHearing(upcoming.at)}.`;
    return ivs.some((i) => i.submitted_at) ? "Make an offer, schedule another interview, or reject." : "Schedule an interview.";
  }
  if (a.stage === "offer") {
    if (offerExpired(a, t)) return "The offer expired without an answer. Make a new one or close the application.";
    if (a.offer_status === "accepted") return "They accepted. Hire them to create their profile and onboarding.";
    return `Waiting for their answer by ${formatDate(a.offer_expires!)}.`;
  }
  return null;
}

type Step = "move" | "interview" | "feedback" | "offer" | "answer" | "reject" | "withdraw";

/** One application: the candidate, interviews and feedback, the offer, the history and the next step. */
export function ApplicationView({ id }: { id: string }) {
  const db = useDb();
  const router = useRouter();
  const { employee: me } = useCurrentUser();
  const [step, setStep] = useState<Step | null>(null);
  const [feedbackFor, setFeedbackFor] = useState<Interview | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const raw = db.applications.find((a) => a.id === id);
  const access = raw ? applicationAccess(db, me, raw) : null;
  if (!raw || !access || access === "referrer") return <div className="page"><EmptyState title="Application not found" body="It doesn't exist, or it isn't yours to see." /></div>;
  const a = applicationFor(db, me, raw) as Application & { candidate: Candidate; interviews: Interview[] };
  const c = a.candidate;
  const o = db.job_openings.find((x) => x.id === a.opening_id)!;
  const t = today();
  const now = nowIso();
  const hr = access === "hr";
  const manages = hr || access === "manager";
  const name = (eid: string | null) => (eid ? displayName(db.employees.find((e) => e.id === eid)!) : "Online");
  const hasFeedback = a.interviews.some((i) => i.submitted_at);
  const open = !a.closed_at;
  const mine = a.interviews.find((i) => i.interviewer_id === me.id && !i.submitted_at && i.at <= now);

  const primary: { label: string; run: () => void } | null =
    mine ? { label: "Give feedback", run: () => setFeedbackFor(mine) }
    : !manages || !open ? null
    : a.stage === "applied" ? { label: "Move to screening", run: () => setErrors(moveApplication(me.id, a.id, { stage: "screening" })) }
    : a.stage === "screening" || (a.stage === "interview" && !hasFeedback) ? { label: "Schedule interview", run: () => setStep("interview") }
    : a.stage === "interview" && hr ? { label: "Make offer", run: () => setStep("offer") }
    : a.stage === "offer" && hr && a.offer_status === "sent" ? { label: "Record answer", run: () => setStep("answer") }
    : a.stage === "offer" && hr && a.offer_status === "accepted" ? { label: "Hire", run: () => { const r = hireApplicant(me.id, a.id); if (r.employee_id) router.push(`/employees/${r.employee_id}`); else setErrors(r); } }
    : null;
  const more = manages && open ? [
    ...(a.stage === "interview" && hasFeedback ? [{ label: "Schedule another interview", run: () => setStep("interview") }] : []),
    ...(a.stage === "interview" && !hasFeedback && a.history.some((h) => h.stage === "screening") ? [{ label: "Back to screening", run: () => setErrors(moveApplication(me.id, a.id, { stage: "screening" })) }] : []),
    ...(a.stage === "offer" && hr && offerExpired(a, t) ? [{ label: "Make a new offer", run: () => setStep("offer") }] : []),
    { label: "Reject", run: () => setStep("reject") },
    { label: "Mark withdrawn", run: () => setStep("withdraw") },
  ] : [];
  const next = manages ? nextFor(db, a, t, now) : null;
  const offer = offerText(a, t);

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Breadcrumb">
        {manages ? <><Link href="/recruitment">Recruitment</Link><Icon name="chevronRight" size={14} /><Link href={`/recruitment/${o.id}`}>{o.title}</Link></> : <Link href="/recruitment">Interviews</Link>}
        <Icon name="chevronRight" size={14} /><span aria-current="page">{candidateName(c)}</span>
      </nav>
      <header className="page-head">
        <div>
          <h1>{candidateName(c)}</h1>
          <p className="muted">{o.title} · applied {formatDate(a.created_at)} · <StageBadge stage={a.stage} /></p>
        </div>
        {(primary || more.length > 0) && (
          <div className="head-actions">
            {more.length > 0 && <RowMenu label="More actions" items={more} />}
            {primary && <Button variant="primary" onClick={primary.run}>{primary.label}</Button>}
          </div>
        )}
      </header>
      {errors.body && <p className="callout-warn">{errors.body}</p>}

      <div className="stack-lg">
        {next && primary?.label !== "Give feedback" && <p className="callout-info">{next}</p>}
        {a.stage === "hired" && a.employee_id && <p className="callout-info">Hired. <Link href={`/employees/${a.employee_id}`}>Open their profile</Link> for onboarding and the 201 file.</p>}
        {a.closed_at && a.stage !== "hired" && manages && <p className="callout-info">{STAGE_LABEL[a.stage]} {formatDate(a.closed_at)}: {a.rejection_reason}</p>}

        <div className="app-grid">
          <section className="panel">
            <h2>Candidate</h2>
            <dl className="dl">
              <div><dt>Email</dt><dd>{c.email ?? <Blank text="Removed" />}</dd></div>
              <div><dt>Phone</dt><dd>{c.phone ?? <Blank />}</dd></div>
              <div><dt>Source</dt><dd>{SOURCE_LABEL[c.source]}{c.referred_by ? `, by ${name(c.referred_by)}` : ""}</dd></div>
              <div><dt>Resume</dt><dd>{c.resume_name ?? <Blank />}</dd></div>
              {manages && <div><dt>Future openings</dt><dd>{c.consent_future ? "Agreed to be kept on file" : "Not asked, or declined"}</dd></div>}
              {c.notes && <div><dt>Notes</dt><dd className="prewrap">{c.notes}</dd></div>}
            </dl>
          </section>
          {manages && (
            <section className="panel">
              <div className="panel-head"><h2>Offer</h2>{offer && <span className="muted small">{offer}</span>}</div>
              {a.offer_salary != null ? (
                <dl className="dl">
                  <div><dt>Monthly salary</dt><dd className="num">{peso(a.offer_salary)}</dd></div>
                  <div><dt>Start date</dt><dd>{formatDate(a.offer_start!)}</dd></div>
                  <div><dt>Answer by</dt><dd>{formatDate(a.offer_expires!)}</dd></div>
                  <div><dt>Approved range</dt><dd className="num">{peso(o.salary_min)} to {peso(o.salary_max)}</dd></div>
                </dl>
              ) : <p className="muted">{hasFeedback ? "No offer yet." : "Offers come after at least one interview with feedback."}</p>}
            </section>
          )}
        </div>

        <section className="panel">
          <div className="panel-head"><h2>Interviews</h2>{manages && open && a.stage !== "offer" && primary?.label !== "Schedule interview" && <Button size="sm" icon="plus" onClick={() => setStep("interview")}>Schedule</Button>}</div>
          {a.interviews.length ? (
            <div className="req-list">
              {[...a.interviews].sort((x, y) => x.at.localeCompare(y.at)).map((i) => (
                <div key={i.id} className="req">
                  <div className="req-main">
                    <strong>{INTERVIEW_LABEL[i.kind]} with {name(i.interviewer_id)}</strong>
                    <span className="muted small">{formatHearing(i.at)}{i.place ? ` · ${i.place}` : ""}</span>
                    {i.submitted_at && <p className="prewrap iv-notes">{i.notes ?? <span className="muted">Notes removed under the retention policy.</span>}</p>}
                  </div>
                  <div className="req-side">
                    {i.submitted_at ? <span className="iv-score"><span className="num">{i.rating} of 5</span><span className={`badge ${i.recommendation === "strong_yes" || i.recommendation === "yes" ? "badge-active" : "badge-danger"}`}>{RECOMMENDATION_LABEL[i.recommendation!]}</span></span>
                      : i.at > now ? <span className="muted small">Upcoming</span>
                      : i.interviewer_id === me.id ? <Button size="sm" variant="primary" onClick={() => setFeedbackFor(i)}>Give feedback</Button>
                      : <span className="small text-danger">Waiting for feedback</span>}
                  </div>
                </div>
              ))}
            </div>
          ) : <p className="muted">None yet.</p>}
        </section>

        {manages && (
          <section className="panel">
            <h2>History</h2>
            <ol className="timeline">
              {[...a.history].reverse().map((h, n) => (
                <li key={n}>
                  <span className="timeline-date num">{formatDate(h.at)}</span>
                  <div className="timeline-body"><strong>{h.note === "Accepted" ? "Offer accepted" : STAGE_LABEL[h.stage]}</strong>{h.note && !["Accepted", "Referred"].includes(h.note) && <span>{h.note}</span>}<span className="muted small">{h.by ? name(h.by) : c.referred_by ? `Referred by ${name(c.referred_by)}` : SOURCE_LABEL[c.source]}</span></div>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>

      {step === "interview" && <InterviewDialog a={a} onClose={() => setStep(null)} />}
      {step === "offer" && <OfferDialog a={a} onClose={() => setStep(null)} />}
      {step === "answer" && <AnswerDialog a={a} onClose={() => setStep(null)} />}
      {(step === "reject" || step === "withdraw") && <CloseDialog a={a} stage={step === "reject" ? "rejected" : "withdrawn"} onClose={() => setStep(null)} />}
      {feedbackFor && <FeedbackDialog i={feedbackFor} who={candidateName(c)} onClose={() => setFeedbackFor(null)} />}
    </div>
  );
}

// ---- Dialogs ------------------------------------------------------------------------------

function useSubmit(run: () => Record<string, string>, onClose: () => void) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  return { errors, submit: () => { const e = run(); if (Object.keys(e).length) setErrors(e); else onClose(); } };
}
const footer = (onClose: () => void, label: string, submit: () => void) => <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit}>{label}</Button></>;
const Warn = ({ text }: { text?: string }): ReactNode => (text ? <p className="callout-warn span-2">{text}</p> : null);

function InterviewDialog({ a, onClose }: { a: Application; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const o = db.job_openings.find((x) => x.id === a.opening_id)!;
  const [f, setF] = useState({ kind: (a.stage === "interview" ? "final" : "phone") as InterviewKind, date: addDays(today(), 1), time: "10:00", place: "", interviewer_id: o.hiring_manager_id });
  const people = db.employees.filter((e) => e.status !== "offboarded").sort((x, y) => displayName(x).localeCompare(displayName(y)));
  const { errors, submit } = useSubmit(() => scheduleInterview(me.id, a.id, { kind: f.kind, at: localToIso(f.date, f.time), place: f.place, interviewer_id: f.interviewer_id }), onClose);
  return (
    <Dialog title="Schedule an interview" description="The interviewer sees the candidate and their own interview, and gives feedback after." onClose={onClose} footer={footer(onClose, "Schedule", submit)}>
      <div className="form-grid">
        <Warn text={errors.body} />
        <div className="span-2"><Choice legend="Kind" value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={(Object.keys(INTERVIEW_LABEL) as InterviewKind[]).map((k) => ({ value: k, label: INTERVIEW_LABEL[k] }))} /></div>
        <Field label="Date" error={errors.at}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}</Field>
        <Field label="Time" hint="Philippine time.">{(id, d) => <input id={id} aria-describedby={d} type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />}</Field>
        <Field label="Interviewer" error={errors.interviewer_id}>{(id, d) => <select id={id} aria-describedby={d} value={f.interviewer_id} onChange={(e) => setF({ ...f, interviewer_id: e.target.value })}>{people.map((p) => <option key={p.id} value={p.id}>{displayName(p)}</option>)}</select>}</Field>
        <Field label="Place or link" hint="Optional.">{(id, d) => <input id={id} aria-describedby={d} value={f.place} placeholder="Video call" onChange={(e) => setF({ ...f, place: e.target.value })} />}</Field>
      </div>
    </Dialog>
  );
}

export function FeedbackDialog({ i, who, onClose }: { i: Interview; who: string; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [f, setF] = useState({ rating: 0, recommendation: "" as InterviewRecommendation | "", notes: "" });
  const { errors, submit } = useSubmit(() => submitFeedback(me.id, i.id, { rating: f.rating, recommendation: f.recommendation as InterviewRecommendation, notes: f.notes }), onClose);
  return (
    <Dialog title={`Feedback on ${who}`} description={`${INTERVIEW_LABEL[i.kind]}, ${formatHearing(i.at)}. HR and the hiring manager read it.`} onClose={onClose} footer={footer(onClose, "Submit", submit)}>
      <div className="form-grid">
        <Warn text={errors.body} />
        <fieldset className="rating-row span-2">
          <legend><span>Rating</span><span className="muted small">1 is far below what the role needs, 5 is well above.</span></legend>
          <div className="rating-scale" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={f.rating === n} className={f.rating === n ? "rate rate-on" : "rate"} onClick={() => setF({ ...f, rating: n })}>{n}</button>)}
          </div>
          {errors.rating && <span className="text-danger small">{errors.rating}</span>}
        </fieldset>
        <div className="span-2"><Choice legend="Recommendation" value={f.recommendation} onChange={(v) => setF({ ...f, recommendation: v })} options={(Object.keys(RECOMMENDATION_LABEL) as InterviewRecommendation[]).map((k) => ({ value: k, label: RECOMMENDATION_LABEL[k] }))} /></div>
        <div className="span-2"><Field label="Notes" hint="What they said and did. Evidence, not impressions." error={errors.notes ?? errors.recommendation}>{(id, d) => <textarea id={id} aria-describedby={d} rows={5} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field></div>
      </div>
    </Dialog>
  );
}

function OfferDialog({ a, onClose }: { a: Application; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const o = db.job_openings.find((x) => x.id === a.opening_id)!;
  const t = today();
  const floor = monthlyMinimum(db, o.location_id);
  const [f, setF] = useState({ salary: Math.round((o.salary_min + o.salary_max) / 2 / 500) * 500, start_date: o.target_start && o.target_start > t ? o.target_start : addDays(t, 30), expires: addDays(t, 5) });
  const { errors, submit } = useSubmit(() => makeOffer(me.id, a.id, f), onClose);
  return (
    <Dialog title="Make an offer" description={`Approved range ${peso(o.salary_min)} to ${peso(o.salary_max)} a month${floor ? `; the branch minimum is ${peso(floor)}` : ""}.`} onClose={onClose} footer={footer(onClose, "Send offer", submit)}>
      <div className="form-grid">
        <Warn text={errors.body} />
        <Field label="Monthly salary" error={errors.salary}>{(id, d) => <input id={id} aria-describedby={d} type="number" step={500} value={f.salary} onChange={(e) => setF({ ...f, salary: Number(e.target.value) })} />}</Field>
        <Field label="Start date" error={errors.start_date}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} />}</Field>
        <Field label="Answer by" hint="After this the offer shows as expired." error={errors.expires}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.expires} onChange={(e) => setF({ ...f, expires: e.target.value })} />}</Field>
      </div>
    </Dialog>
  );
}

function AnswerDialog({ a, onClose }: { a: Application; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const c = db.candidates.find((x) => x.id === a.candidate_id)!;
  const [accepted, setAccepted] = useState<"yes" | "no">("yes");
  const { errors, submit } = useSubmit(() => recordOfferResponse(me.id, a.id, accepted === "yes"), onClose);
  return (
    <Dialog title={`${c.first_name}'s answer`} description={`Offer of ${peso(a.offer_salary!)} a month, starting ${formatDate(a.offer_start!)}.`} onClose={onClose} footer={footer(onClose, "Save", submit)}>
      <div className="form-grid">
        <Warn text={errors.body} />
        <div className="span-2"><Choice legend="They" value={accepted} onChange={setAccepted} options={[{ value: "yes", label: "Accepted" }, { value: "no", label: "Declined" }]} hint={accepted === "yes" ? `Next, Hire creates their profile with ${workEmailFor(db, c)} and starts onboarding.` : "The application closes as withdrawn."} /></div>
      </div>
    </Dialog>
  );
}

function CloseDialog({ a, stage, onClose }: { a: Application; stage: "rejected" | "withdrawn"; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [note, setNote] = useState("");
  const { errors, submit } = useSubmit(() => moveApplication(me.id, a.id, { stage, note }), onClose);
  return (
    <Dialog title={stage === "rejected" ? "Reject" : "Mark withdrawn"} description={stage === "rejected" ? "The reason stays internal. It helps when they apply again." : "They pulled out of the process."} onClose={onClose} footer={footer(onClose, stage === "rejected" ? "Reject" : "Save", submit)}>
      <div className="form-grid">
        <Warn text={errors.body} />
        <div className="span-2"><Field label={stage === "rejected" ? "Reason" : "Why"} error={errors.note ?? errors.stage}>{(id, d) => <textarea id={id} aria-describedby={d} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}</Field></div>
      </div>
    </Dialog>
  );
}
