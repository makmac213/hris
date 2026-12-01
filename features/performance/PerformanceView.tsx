"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { closeCycle, launchCycle, saveCompetency, saveCycle, saveGoal, startProbationReview, today, useCurrentUser, useDb } from "@/lib/store";
import { cycleProgress, cyclePeople, performanceAlerts, probationRows, ratingText, reviewAccess, STATUS_LABEL, canSeeGoals } from "@/lib/performance";
import { addDays, displayName, formatDate } from "@/lib/format";
import type { Competency, Employee, Goal, ReviewCycle, ReviewStatus } from "@/lib/types";
import { Blank, Button, Dialog, EmptyState, Field, FilterSelect, PersonCell, Progress, SearchInput } from "@/components/ui";
import { Choice, Toggle } from "@/features/payroll/SettingsDialog";
import { ReviewBadge, reviewTitle } from "./ReviewView";

type View = "probation" | "reviews" | "cycles" | "standards";

/** Admin, HR and managers: probation evaluations, review progress, cycles and standards. */
export function PerformanceView() {
  const db = useDb();
  const router = useRouter();
  const { canManage, employee: me } = useCurrentUser();
  const t = today();
  const isManager = db.employees.some((e) => e.manager_id === me.id && e.status !== "offboarded");
  const [view, setView] = useState<View>("probation");
  useEffect(() => {
    const v = new URLSearchParams(window.location.search || window.location.hash.split("?")[1] || "").get("view");
    if (v === "reviews" || v === "cycles" || v === "standards" || v === "probation") setView(v);
  }, []);
  if (!canManage && !isManager) return <div className="page"><EmptyState title="Performance is for managers, admin and HR" body="Your own reviews and goals are under My reviews." /></div>;
  const alerts = performanceAlerts(db, me, t);
  const tabs: [View, string, number | null][] = [["probation", "Probation", null], ["reviews", "Reviews", null], ...(canManage ? [["cycles", "Cycles", null], ["standards", "Standards", null]] as [View, string, null][] : [])];

  return (
    <div className="page page-xl">
      <header className="page-head">
        <div>
          <h1>{canManage ? "Performance" : "Team performance"}</h1>
          <p className="muted">{canManage ? "Reviews, goals and probation evaluations." : "Your team's reviews and probation evaluations."}</p>
        </div>
      </header>
      {alerts.length > 0 && (
        <section className="section perf-alerts" aria-label="Needs action">
          <div className="req-list">
            {alerts.map((a) => (
              <div key={`${a.employee.id}-${a.text}`} className="req">
                <div className="req-main"><Link href={a.link} className="row-anchor"><PersonCell person={a.employee} sub={a.employee.job_title} /></Link><span className={`small ${a.overdue ? "text-danger" : "muted"}`}>{a.text}</span></div>
                <div className="req-side">{a.review ? <Button size="sm" variant="primary" onClick={() => router.push(a.link)}>Open</Button> : <StartButton employee={a.employee} kind={a.text.includes("final") ? "probation_final" : "probation_mid"} />}</div>
              </div>
            ))}
          </div>
        </section>
      )}
      <div className="segmented-tabs case-tabs" role="tablist" aria-label="Performance">
        {tabs.map(([v, label]) => <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "st st-on" : "st"} onClick={() => setView(v)}>{label}</button>)}
      </div>
      {view === "probation" && <ProbationTable />}
      {view === "reviews" && <ReviewsTable />}
      {view === "cycles" && canManage && <CyclesTable />}
      {view === "standards" && canManage && <StandardsTable />}
    </div>
  );
}

function StartButton({ employee, kind }: { employee: Employee; kind: "probation_mid" | "probation_final" }) {
  const { employee: me } = useCurrentUser();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  return <>{err && <span className="text-danger small">{err}</span>}<Button size="sm" variant="primary" onClick={() => { const r = startProbationReview(me.id, employee.id, kind); if (r.id) router.push(`/performance/${r.id}`); else setErr(Object.values(r)[0] ?? null); }}>Start</Button></>;
}

function ProbationTable() {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const t = today();
  const rows = probationRows(db, t).filter((p) => canManage || p.employee.manager_id === me.id);
  const cell = (step: { due: string; review: ReturnType<typeof probationRows>[number]["mid"]["review"] }, kind: "probation_mid" | "probation_final", e: Employee) =>
    step.review ? <Link href={`/performance/${step.review.id}`}><ReviewBadge r={step.review} /></Link>
      : <span className="cell-2"><span className={step.due < t ? "text-danger" : ""}>Due {formatDate(step.due)}</span>{step.due <= addDays(t, 30) ? <span><StartButton employee={e} kind={kind} /></span> : null}</span>;
  if (!rows.length) return <p className="muted">Nobody is on probation{canManage ? "" : " on your team"}.</p>;
  return (
    <section className="section">
      <p className="muted small table-intro">Probation lasts up to six months (Art. 296). The final evaluation is due 15 days before it ends, so the decision and notice go out in time.</p>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Name</th><th className="col-md">Started</th><th>Probation ends</th><th>Mid-probation</th><th>Final</th><th className="col-lg">Standards given</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.employee.id}>
                <td><Link href={`/employees/${p.employee.id}?tab=performance`} className="row-anchor"><PersonCell person={p.employee} sub={p.employee.job_title} /></Link></td>
                <td className="col-md num">{formatDate(p.employee.start_date)}</td>
                <td className="num">{formatDate(p.end)}</td>
                <td>{cell(p.mid, "probation_mid", p.employee)}</td>
                <td>{cell(p.final, "probation_final", p.employee)}</td>
                <td className="col-lg">{p.employee.standards_given_on ? formatDate(p.employee.standards_given_on) : <span className="text-danger">Not on file</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ReviewsTable() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const router = useRouter();
  const cycles = db.review_cycles.filter((c) => c.status !== "draft").sort((a, b) => b.period_end.localeCompare(a.period_end));
  const [cycleId, setCycleId] = useState(cycles.find((c) => c.status === "open")?.id ?? cycles[0]?.id ?? "");
  const [status, setStatus] = useState<ReviewStatus | "">("");
  const [q, setQ] = useState("");
  const rows = db.performance_reviews
    .filter((r) => r.cycle_id === cycleId && r.employee_id !== me.id && reviewAccess(db, me, r))
    .map((r) => ({ r, e: db.employees.find((x) => x.id === r.employee_id)! }))
    .filter(({ r, e }) => (!status || r.status === status) && (!q || displayName(e).toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => displayName(a.e).localeCompare(displayName(b.e)));
  const p = cycleProgress(db, cycleId);
  const done = p.submitted + p.shared + p.acknowledged;
  return (
    <section className="section">
      <div className="toolbar" role="search">
        <SearchInput value={q} onChange={setQ} label="Search people" placeholder="Search by name" />
        <div className="filters">
          <label className="filter"><span className="sr-only">Cycle</span><select value={cycleId} onChange={(e) => setCycleId(e.target.value)}>{cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <FilterSelect<ReviewStatus> label="States" allLabel="All states" value={status} onChange={setStatus} options={(Object.keys(STATUS_LABEL) as ReviewStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
        </div>
      </div>
      {p.total > 0 && <div className="cycle-progress"><Progress value={done} max={p.total} label={`${done} of ${p.total} manager reviews done`} /><span className="muted small">{done} of {p.total} manager reviews done · {p.self_review} waiting on self reviews</span></div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Name</th><th className="col-md">Reviewer</th><th>State</th><th className="num r col-md">Overall</th></tr></thead>
          <tbody>
            {rows.map(({ r, e }) => {
              const rev = db.employees.find((x) => x.id === r.reviewer_id);
              return (
                <tr key={r.id} className="row-link" onClick={(ev) => { if (!(ev.target as HTMLElement).closest("a")) router.push(`/performance/${r.id}`); }}>
                  <td><Link href={`/performance/${r.id}`} className="row-anchor"><PersonCell person={e} sub={e.job_title} /></Link></td>
                  <td className="col-md">{rev ? displayName(rev) : <Blank />}</td>
                  <td><ReviewBadge r={r} /></td>
                  <td className="num r col-md">{r.overall != null ? r.overall.toFixed(1) : <Blank text="-" />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="muted">No reviews match.</p>}
    </section>
  );
}

function CyclesTable() {
  const db = useDb();
  const [editing, setEditing] = useState<ReviewCycle | "new" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const t = today();
  const rows = [...db.review_cycles].sort((a, b) => b.period_end.localeCompare(a.period_end));
  return (
    <section className="section">
      <div className="section-head"><p className="muted">Launching a cycle creates a review for everyone active with a manager. People on probation get probation evaluations instead.</p><Button variant="primary" icon="plus" onClick={() => setEditing("new")}>New cycle</Button></div>
      {note && <p className="callout-info">{note}</p>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Cycle</th><th className="col-md">Period</th><th className="col-md">Due</th><th>Progress</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {rows.map((c) => {
              const p = cycleProgress(db, c.id);
              const done = p.submitted + p.shared + p.acknowledged;
              return (
                <tr key={c.id}>
                  <td><span className="cell-2"><span>{c.name}</span><span className="muted">{c.status === "draft" ? "Draft" : c.status === "open" ? "Open" : "Closed"} · goals {c.goal_weight}%</span></span></td>
                  <td className="col-md num">{formatDate(c.period_start)} to {formatDate(c.period_end)}</td>
                  <td className="col-md"><span className="cell-2"><span>Self {formatDate(c.self_due)}</span><span className="muted">Manager {formatDate(c.manager_due)}</span></span></td>
                  <td>{c.status === "draft" ? <span className="muted">{cyclePeople(db, c, t).length} people when launched</span> : <span className="muted small num">{done} of {p.total} done</span>}</td>
                  <td className="r actions-cell">
                    {c.status === "draft" && <><Button size="sm" variant="ghost" onClick={() => setEditing(c)}>Edit</Button><Button size="sm" variant="primary" onClick={() => setNote(`Launched: ${launchCycle(c.id)} reviews created.`)}>Launch</Button></>}
                    {c.status === "open" && <Button size="sm" variant="ghost" onClick={() => closeCycle(c.id)}>Close</Button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editing && <CycleDialog initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function CycleDialog({ initial, onClose }: { initial: ReviewCycle | null; onClose: () => void }) {
  const y = today().slice(0, 4);
  const [c, setC] = useState(initial ?? { name: `${y} annual review`, period_start: `${y}-01-01`, period_end: `${y}-12-31`, self_due: `${y}-12-11`, manager_due: `${y}-12-18`, goal_weight: 60 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: string, v: string | number) => setC({ ...c, [k]: v });
  const save = () => { const e = saveCycle({ ...c, id: initial?.id }); if (Object.keys(e).length) setErrors(e); else onClose(); };
  return (
    <Dialog title={initial ? "Edit cycle" : "New review cycle"} description="It stays a draft until you launch it." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <div className="span-2"><Field label="Name" error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} value={c.name} onChange={(e) => set("name", e.target.value)} />}</Field></div>
        <Field label="Period from">{(id, d) => <input id={id} aria-describedby={d} type="date" value={c.period_start} onChange={(e) => set("period_start", e.target.value)} />}</Field>
        <Field label="To" error={errors.period_end}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={c.period_end} onChange={(e) => set("period_end", e.target.value)} />}</Field>
        <Field label="Self reviews due" error={errors.self_due}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={c.self_due} onChange={(e) => set("self_due", e.target.value)} />}</Field>
        <Field label="Manager reviews due" error={errors.manager_due}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={c.manager_due} onChange={(e) => set("manager_due", e.target.value)} />}</Field>
        <Field label="Goals count for" hint="Percent of the overall rating. Competencies count for the rest." error={errors.goal_weight}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={0} max={100} value={c.goal_weight} onChange={(e) => set("goal_weight", Number(e.target.value))} />}</Field>
      </div>
    </Dialog>
  );
}

function StandardsTable() {
  const db = useDb();
  const [editing, setEditing] = useState<Competency | "core" | "probation" | null>(null);
  const group = (kind: "core" | "probation", title: string, intro: string) => (
    <section className="section">
      <div className="section-head"><div><h2>{title}</h2><p className="muted small">{intro}</p></div><Button icon="plus" onClick={() => setEditing(kind)}>Add</Button></div>
      <div className="req-list">
        {db.competencies.filter((c) => c.kind === kind).map((c) => (
          <div key={c.id} className="req">
            <div className="req-main"><strong>{c.name}{!c.active && <span className="muted"> · inactive</span>}</strong>{c.description && <span className="muted small">{c.description}</span>}</div>
            <div className="req-side"><Button size="sm" variant="ghost" onClick={() => setEditing(c)}>Edit</Button></div>
          </div>
        ))}
      </div>
    </section>
  );
  return (
    <>
      {group("core", "Competencies", "Rated in every review.")}
      {group("probation", "Probation standards", "Rated in probation evaluations. They should match what new hires sign on day one.")}
      {editing && <CompetencyDialog initial={typeof editing === "string" ? null : editing} kind={typeof editing === "string" ? editing : editing.kind} onClose={() => setEditing(null)} />}
    </>
  );
}

function CompetencyDialog({ initial, kind, onClose }: { initial: Competency | null; kind: "core" | "probation"; onClose: () => void }) {
  const [c, setC] = useState(initial ?? { kind, name: "", description: null as string | null, active: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => { const e = saveCompetency({ ...c, id: initial?.id }); if (Object.keys(e).length) setErrors(e); else onClose(); };
  return (
    <Dialog title={initial ? `Edit ${initial.name}` : kind === "core" ? "Add a competency" : "Add a probation standard"} description="Changes apply to reviews written from now on." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <div className="span-2"><Field label="Name" error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} />}</Field></div>
        <div className="span-2"><Field label="What good looks like" hint="Optional. Shown next to the rating.">{(id, d) => <input id={id} aria-describedby={d} value={c.description ?? ""} onChange={(e) => setC({ ...c, description: e.target.value || null })} />}</Field></div>
        <Toggle label="Active" checked={c.active} onChange={(v) => setC({ ...c, active: v })} />
      </div>
    </Dialog>
  );
}

// ---- Goals and a person's reviews, for My reviews and the profile ----

export function GoalsPanel({ employee }: { employee: Employee }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const cycle = db.review_cycles.find((c) => c.status === "open");
  const [editing, setEditing] = useState<Goal | "new" | null>(null);
  if (!cycle || !canSeeGoals(db, me, employee.id)) return null;
  const goals = db.goals.filter((g) => g.employee_id === employee.id && g.cycle_id === cycle.id && g.status !== "dropped");
  const locked = db.performance_reviews.some((r) => r.cycle_id === cycle.id && r.employee_id === employee.id && r.manager_submitted_at);
  const weight = goals.reduce((n, g) => n + g.weight, 0);
  return (
    <section className="panel">
      <div className="panel-head">
        <div><h2>Goals for {cycle.name}</h2><p className="muted small">{goals.length ? `Weights add up to ${weight} of 100.` : "No goals yet. Without goals, the review rates competencies only."}{locked ? " The review is done, so goals are locked." : ""}</p></div>
        {!locked && <Button size="sm" icon="plus" onClick={() => setEditing("new")}>Add goal</Button>}
      </div>
      {goals.length > 0 && (
        <div className="req-list">
          {goals.map((g) => (
            <div key={g.id} className="req">
              <div className="req-main"><strong>{g.title}</strong><span className="muted small">{g.weight}%{g.due_date ? ` · due ${formatDate(g.due_date)}` : ""}{g.status === "done" ? " · done" : ""}</span></div>
              <div className="req-side"><span className="cell-progress"><Progress value={g.progress} max={100} label={`${g.progress}% done`} /><span className="muted small num">{g.progress}%</span></span>{!locked && <Button size="sm" variant="ghost" onClick={() => setEditing(g)}>Edit</Button>}</div>
            </div>
          ))}
        </div>
      )}
      {editing && <GoalDialog employee={employee} cycleId={cycle.id} initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function GoalDialog({ employee, cycleId, initial, onClose }: { employee: Employee; cycleId: string; initial: Goal | null; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const [g, setG] = useState({ title: initial?.title ?? "", description: initial?.description ?? "", weight: initial?.weight ?? 20, due_date: initial?.due_date ?? "", progress: initial?.progress ?? 0, status: initial?.status ?? "active" as Goal["status"] });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const e = saveGoal(me.id, { id: initial?.id, employee_id: employee.id, cycle_id: cycleId, title: g.title, description: g.description || null, weight: g.weight, due_date: g.due_date || null, progress: g.progress, status: g.progress === 100 && g.status === "active" ? "done" : g.status });
    if (Object.keys(e).length) setErrors(e); else onClose();
  };
  return (
    <Dialog title={initial ? "Edit goal" : `Add a goal${me.id === employee.id ? "" : ` for ${displayName(employee)}`}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <div className="span-2"><Field label="Goal" hint="Something you can tell was done: a result, a number, a date." error={errors.title}>{(id, d) => <input id={id} aria-describedby={d} value={g.title} onChange={(e) => setG({ ...g, title: e.target.value })} />}</Field></div>
        <Field label="Weight" hint="Percent." error={errors.weight}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={0} max={100} value={g.weight} onChange={(e) => setG({ ...g, weight: Number(e.target.value) })} />}</Field>
        <Field label="Due" hint="Optional.">{(id, d) => <input id={id} aria-describedby={d} type="date" value={g.due_date} onChange={(e) => setG({ ...g, due_date: e.target.value })} />}</Field>
        <Field label="Progress" hint="Percent done." error={errors.progress}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={0} max={100} value={g.progress} onChange={(e) => setG({ ...g, progress: Number(e.target.value) })} />}</Field>
        {initial && <Choice legend="Status" value={g.status} onChange={(v) => setG({ ...g, status: v })} options={[{ value: "active", label: "Active" }, { value: "done", label: "Done" }, { value: "dropped", label: "Dropped" }]} />}
      </div>
    </Dialog>
  );
}

export function ReviewList({ employee }: { employee: Employee }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const rs = db.performance_reviews.filter((r) => r.employee_id === employee.id && reviewAccess(db, me, r)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (!rs.length) return <p className="muted">No reviews yet.</p>;
  return (
    <div className="req-list">
      {rs.map((r) => {
        const shown = me.id === employee.id && !r.shared_at ? null : r.overall;
        return (
          <div key={r.id} className="req">
            <div className="req-main"><Link href={`/performance/${r.id}`} className="row-anchor"><strong>{reviewTitle(db, r)}</strong></Link><span className="muted small">Due {formatDate(r.due_date)}{shown != null ? ` · overall ${ratingText(shown)}` : ""}</span></div>
            <div className="req-side"><ReviewBadge r={r} /></div>
          </div>
        );
      })}
    </div>
  );
}
