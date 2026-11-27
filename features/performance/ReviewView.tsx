"use client";

import Link from "next/link";
import { useState } from "react";
import { acknowledgeReview, decideProbation, shareReview, submitManagerReview, submitSelfReview, today, useCurrentUser, useDb } from "@/lib/store";
import { KIND_LABEL, RATING_LABEL, STATUS_LABEL, criteria, overallOf, probationDates, ratingText, reviewAccess, reviewFor } from "@/lib/performance";
import { addDays, displayName, formatDate } from "@/lib/format";
import type { PerformanceReview, Ratings, ReviewStatus } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, Icon } from "@/components/ui";
import { Choice } from "@/features/payroll/SettingsDialog";

const STATUS_CLASS: Record<ReviewStatus, string> = { self_review: "badge-onboarding", manager_review: "badge-onboarding", submitted: "badge-on_leave", shared: "badge-active", acknowledged: "badge-offboarded" };
export const ReviewBadge = ({ r }: { r: PerformanceReview }) => (
  r.decision ? <span className={`badge ${r.decision === "regularized" ? "badge-active" : "badge-danger"}`}>{r.decision === "regularized" ? "Regularized" : "Not regularized"}</span>
    : <span className={`badge ${STATUS_CLASS[r.status]}`}>{STATUS_LABEL[r.status]}</span>
);

export const reviewTitle = (db: ReturnType<typeof useDb>, r: PerformanceReview) =>
  r.kind === "cycle" ? db.review_cycles.find((c) => c.id === r.cycle_id)?.name ?? "Review" : KIND_LABEL[r.kind];

/** A rating from 1 to 5 as a row of buttons. */
function RatingInput({ label, sub, value, onChange, other }: { label: string; sub?: string | null; value: number | undefined; onChange: (n: number) => void; other?: { label: string; value: number | undefined } }) {
  return (
    <fieldset className="rating-row">
      <legend><span>{label}</span>{sub && <span className="muted small">{sub}</span>}</legend>
      <div className="rating-scale" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} title={RATING_LABEL[n]} className={value === n ? "rate rate-on" : "rate"} onClick={() => onChange(n)}>{n}</button>
        ))}
      </div>
      {other?.value != null && <span className="muted small rating-other">{other.label}: {other.value}</span>}
    </fieldset>
  );
}

function RatingTable({ items, cols }: { items: { id: string; name: string; sub?: string | null }[]; cols: { label: string; ratings: Ratings }[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Item</th>{cols.map((c) => <th key={c.label} className="num r">{c.label}</th>)}</tr></thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.id}>
              <td><span className="cell-2"><span>{it.name}</span>{it.sub && <span className="muted">{it.sub}</span>}</span></td>
              {cols.map((c) => <td key={c.label} className="num r">{c.ratings[it.id] ?? <span className="muted">-</span>}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One review: the form for whoever's step it is, and the finished parts for whoever may see them. */
export function ReviewView({ id }: { id: string }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const raw = db.performance_reviews.find((r) => r.id === id);
  const access = raw ? reviewAccess(db, me, raw) : null;
  const [deciding, setDeciding] = useState(false);
  const [acking, setAcking] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (!raw || !access) return <div className="page"><EmptyState title="Review not found" body="It doesn't exist, or it isn't yours to see." /></div>;
  const r = reviewFor(db, me, raw)!;
  const t = today();
  const emp = db.employees.find((e) => e.id === r.employee_id)!;
  const reviewer = db.employees.find((e) => e.id === r.reviewer_id);
  const self = access === "self";
  const { competencies, goals } = criteria(db, r);
  const items = [
    ...goals.map((g) => ({ id: g.id, name: g.title, sub: `Goal · ${g.weight}%${g.progress ? ` · ${g.progress}% done` : ""}` })),
    ...competencies.map((c) => ({ id: c.id, name: c.name, sub: c.description })),
  ];
  const probation = r.kind !== "cycle";
  const writeSelf = self && r.status === "self_review";
  const writeManager = !self && (r.status === "manager_review" || (r.status === "self_review" && !!r.self_due && t > r.self_due));
  const canShare = !self && r.status === "submitted";
  const canAck = self && r.status === "shared";
  const canDecide = !self && access === "hr" && r.kind === "probation_final" && !!r.manager_submitted_at && !r.decision;
  const cols = [
    ...(r.self_submitted_at ? [{ label: self ? "You" : "Self", ratings: r.self_ratings }] : []),
    ...(r.manager_submitted_at ? [{ label: self ? reviewer ? displayName(reviewer) : "Manager" : "Manager", ratings: r.manager_ratings }] : []),
  ];

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Breadcrumb">
        {self ? <Link href="/my-reviews">My reviews</Link> : <Link href="/performance">Performance</Link>}
        <Icon name="chevronRight" size={14} /><span aria-current="page">{displayName(emp)}</span>
      </nav>
      <header className="page-head">
        <div>
          <h1>{reviewTitle(db, r)}</h1>
          <p className="muted">{self ? "About you" : displayName(emp)} · reviewed by {reviewer ? displayName(reviewer) : "no manager"} · due {formatDate(r.due_date)} · <ReviewBadge r={raw} /></p>
        </div>
        <div className="head-actions">
          {canShare && <Button variant="primary" onClick={() => { const e = shareReview(r.id, me.id); setErrors(e); }}>Share with {emp.preferred_name ?? emp.first_name}</Button>}
          {canAck && <Button variant="primary" onClick={() => setAcking(true)}>Acknowledge</Button>}
          {canDecide && <Button variant="primary" onClick={() => setDeciding(true)}>Decide</Button>}
        </div>
      </header>
      {errors.body && <p className="callout-warn">{errors.body}</p>}

      <div className="stack-lg">
        {probation && !self && <ProbationFacts r={r} />}
        {self && r.status === "manager_review" && <p className="callout-info">Your self review is in. {reviewer ? displayName(reviewer) : "Your manager"} writes theirs next and talks it through with you.</p>}
        {self && r.status === "submitted" && <p className="callout-info">Your manager has written their review and will share it when you talk.</p>}
        {!self && r.status === "self_review" && !writeManager && <p className="callout-info">Waiting for {displayName(emp)}'s self review, due {formatDate(r.self_due!)}. You can write yours after that date even if it isn't in.</p>}

        {writeSelf && <SelfForm r={r} items={items} />}
        {writeManager && <ManagerForm r={r} items={items} probation={probation} />}

        {cols.length > 0 && !writeManager && (
          <section className="panel">
            <div className="panel-head"><h2>Ratings</h2>{r.overall != null && <span className="muted">Overall {ratingText(r.overall)}</span>}</div>
            <RatingTable items={items} cols={cols} />
          </section>
        )}
        {(r.self_comment || r.strengths || r.employee_comment || r.recommendation || r.decision) && (
          <section className="panel">
            <dl className="dl dl-wide dl-prose">
              {r.self_comment && <div><dt>{self ? "Your self review" : "Self review"}</dt><dd className="prewrap">{r.self_comment}</dd></div>}
              {r.strengths && <div><dt>Strengths</dt><dd className="prewrap">{r.strengths}</dd></div>}
              {r.improvements && <div><dt>To work on</dt><dd className="prewrap">{r.improvements}</dd></div>}
              {r.recommendation && <div><dt>Recommendation</dt><dd>{r.recommendation === "regularize" ? "Regularize" : "Don't regularize"}</dd></div>}
              {r.decision && <div><dt>Decision</dt><dd>{r.decision === "regularized" ? `Regularized from ${formatDate(r.decision_date!)}` : `Not regularized. Last day ${formatDate(r.decision_date!)}`}</dd></div>}
              {r.acknowledged_at && <div><dt>Acknowledged</dt><dd>{formatDate(r.acknowledged_at.slice(0, 10))}{r.employee_comment && <span className="cell-sub prewrap">{r.employee_comment}</span>}</dd></div>}
            </dl>
          </section>
        )}
      </div>

      {acking && <AckDialog r={r} onClose={() => setAcking(false)} />}
      {deciding && <DecisionDialog r={r} onClose={() => setDeciding(false)} />}
    </div>
  );
}

function ProbationFacts({ r }: { r: PerformanceReview }) {
  const db = useDb();
  const e = db.employees.find((x) => x.id === r.employee_id)!;
  const d = probationDates(e);
  return (
    <section className="panel">
      <dl className="dl dl-wide">
        <div><dt>Started</dt><dd>{formatDate(e.start_date)}</dd></div>
        <div><dt>Probation ends</dt><dd>{formatDate(d.end)}<span className="cell-sub">If they work past this date without a decision, they're regular (Art. 296).</span></dd></div>
        <div><dt>Standards given</dt><dd>{e.standards_given_on ? formatDate(e.standards_given_on) : <span className="text-danger">Not on file. Without written standards at hiring, they're regular by law.</span>}</dd></div>
      </dl>
    </section>
  );
}

function SelfForm({ r, items }: { r: PerformanceReview; items: { id: string; name: string; sub?: string | null }[] }) {
  const { employee: me } = useCurrentUser();
  const [ratings, setRatings] = useState<Ratings>({});
  const [comment, setComment] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <section className="panel">
      <div className="panel-head"><h2>Your self review</h2><span className="muted">Due {formatDate(r.self_due!)}</span></div>
      <p className="muted small">Rate yourself on each goal and competency: 1 is unsatisfactory, 3 meets expectations, 5 is outstanding. Your manager sees this when writing theirs.</p>
      <div className="rating-list">{items.map((it) => <RatingInput key={it.id} label={it.name} sub={it.sub} value={ratings[it.id]} onChange={(n) => setRatings({ ...ratings, [it.id]: n })} />)}</div>
      {errors.ratings && <p className="text-danger small">{errors.ratings}</p>}
      <Field label="What went well, and what you want to work on" error={errors.comment}>{(id, d) => <textarea id={id} aria-describedby={d} rows={5} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
      <div className="form-actions"><Button variant="primary" onClick={() => setErrors(submitSelfReview(r.id, me.id, { ratings, comment }))}>Submit self review</Button></div>
    </section>
  );
}

function ManagerForm({ r, items, probation }: { r: PerformanceReview; items: { id: string; name: string; sub?: string | null }[]; probation: boolean }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [ratings, setRatings] = useState<Ratings>({});
  const [strengths, setStrengths] = useState("");
  const [improvements, setImprovements] = useState("");
  const [recommendation, setRecommendation] = useState<"regularize" | "not_regularize">("regularize");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const overall = overallOf(db, r, ratings);
  return (
    <section className="panel">
      <div className="panel-head"><h2>{probation ? "Evaluation against the probation standards" : "Your review"}</h2>{overall != null && <span className="muted">Overall so far {ratingText(overall)}</span>}</div>
      <p className="muted small">{probation ? "Rate each standard the person signed at hiring. Rate a standard not met at 2 or lower." : r.self_submitted_at ? "Their self rating is shown beside each item." : "No self review came in by its due date."}</p>
      <div className="rating-list">{items.map((it) => <RatingInput key={it.id} label={it.name} sub={it.sub} value={ratings[it.id]} onChange={(n) => setRatings({ ...ratings, [it.id]: n })} other={r.self_submitted_at ? { label: "Self", value: r.self_ratings[it.id] } : undefined} />)}</div>
      {errors.ratings && <p className="text-danger small">{errors.ratings}</p>}
      {r.self_comment && <p className="quote small"><span className="muted">They wrote:</span> {r.self_comment}</p>}
      <div className="form-grid">
        <div className="span-2"><Field label="Strengths" hint="With examples." error={errors.strengths}>{(id, d) => <textarea id={id} aria-describedby={d} rows={4} value={strengths} onChange={(e) => setStrengths(e.target.value)} />}</Field></div>
        <div className="span-2"><Field label="To work on" error={errors.improvements}>{(id, d) => <textarea id={id} aria-describedby={d} rows={4} value={improvements} onChange={(e) => setImprovements(e.target.value)} />}</Field></div>
        {probation && <Choice legend="Recommendation" value={recommendation} onChange={setRecommendation} options={[{ value: "regularize", label: "Regularize" }, { value: "not_regularize", label: "Don't regularize" }]} hint={errors.recommendation ? <span className="text-danger">{errors.recommendation}</span> : r.kind === "probation_mid" ? "At mid-probation this is a heads-up, not the decision." : "HR decides after this."} />}
      </div>
      {errors.body && <p className="callout-warn">{errors.body}</p>}
      <div className="form-actions"><Button variant="primary" onClick={() => setErrors(submitManagerReview(r.id, me.id, { ratings, strengths, improvements, recommendation: probation ? recommendation : null }))}>Submit review</Button></div>
    </section>
  );
}

function AckDialog({ r, onClose }: { r: PerformanceReview; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [comment, setComment] = useState("");
  return (
    <Dialog title="Acknowledge your review" description="This confirms you've seen it and talked it through. It doesn't mean you agree; say so below if you don't." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { acknowledgeReview(r.id, me.id, comment); onClose(); }}>Acknowledge</Button></>}>
      <Field label="Your comment" hint="Optional.">{(id, d) => <textarea id={id} aria-describedby={d} rows={4} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
    </Dialog>
  );
}

function DecisionDialog({ r, onClose }: { r: PerformanceReview; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const e = db.employees.find((x) => x.id === r.employee_id)!;
  const end = probationDates(e).end;
  const [decision, setDecision] = useState<"regularized" | "not_regularized">(r.recommendation === "not_regularize" ? "not_regularized" : "regularized");
  const [date, setDate] = useState(r.recommendation === "not_regularize" ? end : addDays(end, 1));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => { const x = decideProbation(r.id, me.id, { decision, date }); if (Object.keys(x).length) setErrors(x); else onClose(); };
  return (
    <Dialog title={`Decide on ${displayName(e)}`} description={`Probation ends ${formatDate(end)}. Their manager recommends ${r.recommendation === "regularize" ? "regularizing" : "not regularizing"}.`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save decision</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Choice legend="Decision" value={decision} onChange={(v) => { setDecision(v); setDate(v === "regularized" ? addDays(end, 1) : end); }} options={[{ value: "regularized", label: "Regularize" }, { value: "not_regularized", label: "Don't regularize" }]} />
        <div className="span-2">
          <Field label={decision === "regularized" ? "Regular from" : "Last day"} hint={decision === "regularized" ? "The day after probation ends, or earlier." : "On or before the probation end date. Give them the written notice today; it's recorded as the notice date."} error={errors.date}>
            {(id, d) => <input id={id} aria-describedby={d} type="date" value={date} onChange={(ev) => setDate(ev.target.value)} />}
          </Field>
        </div>
      </div>
    </Dialog>
  );
}
