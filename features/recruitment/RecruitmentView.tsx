"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { addApplicant, saveOpening, setOpeningStatus, today, useCurrentUser, useDb } from "@/lib/store";
import {
  candidateName, canManageOpening, daysIn, hiresFor, INTERVIEW_LABEL, interviewQueue, recruitmentAlerts, monthlyMinimum, OPENING_STATUS_LABEL, offerExpired, PIPELINE, pipelineCounts,
  SOURCE_LABEL, STAGE_LABEL, type CandidateInput, type OpeningInput,
} from "@/lib/recruitment";
import { formatHearing } from "@/lib/discipline";
import { displayName, employmentTypeLabel, formatDate } from "@/lib/format";
import type { Application, CandidateSource, Database, Employee, JobOpening, OpeningStatus } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, Icon, RowMenu } from "@/components/ui";
import { Toggle } from "@/features/payroll/SettingsDialog";
import { nextFor, nowIso, offerText, peso, StageBadge } from "./ApplicationView";

const OPENING_CLASS: Record<OpeningStatus, string> = { requested: "badge-on_leave", open: "badge-active", on_hold: "badge-onboarding", filled: "badge-offboarded", closed: "badge-offboarded" };
export const OpeningBadge = ({ status }: { status: OpeningStatus }) => <span className={`badge ${OPENING_CLASS[status]}`}>{OPENING_STATUS_LABEL[status]}</span>;

const isTeamManager = (db: Database, me: Employee) => db.employees.some((e) => e.manager_id === me.id && e.status !== "offboarded");

type View = "openings" | "interviews";

/** Admin, HR and hiring managers: openings and their pipelines, and interviews. Interviewers see their interviews. */
export function RecruitmentView() {
  const db = useDb();
  const router = useRouter();
  const { employee: me, canManage } = useCurrentUser();
  const t = today();
  const now = nowIso();
  const mine = db.job_openings.filter((o) => canManage || canManageOpening(o, me) || o.requested_by === me.id);
  const interviewer = db.interviews.some((i) => i.interviewer_id === me.id);
  const [view, setView] = useState<View>(mine.length || canManage ? "openings" : "interviews");
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const v = new URLSearchParams(window.location.search || window.location.hash.split("?")[1] || "").get("view");
    if (v === "openings" || v === "interviews") setView(v);
  }, []);
  const manager = isTeamManager(db, me);
  if (!canManage && !mine.length && !interviewer && !manager) return <div className="page"><EmptyState title="Recruitment is for HR and hiring managers" body="Open roles and your referrals are under Jobs." /></div>;
  const alerts = recruitmentAlerts(db, me, t, now);
  const tabs: [View, string][] = [...(canManage || mine.length || manager ? [["openings", "Openings"] as [View, string]] : []), ["interviews", "Interviews"]];

  return (
    <div className="page page-xl">
      <header className="page-head">
        <div>
          <h1>{canManage ? "Recruitment" : "Hiring"}</h1>
          <p className="muted">{canManage ? "Openings, applicants, interviews and offers." : "Your openings and the interviews you're on."}</p>
        </div>
        {(canManage || manager) && <div className="head-actions"><Button variant="primary" icon="plus" onClick={() => setCreating(true)}>{canManage ? "New opening" : "Request an opening"}</Button></div>}
      </header>
      {alerts.length > 0 && (
        <section className="section perf-alerts" aria-label="Needs action">
          <div className="req-list">
            {alerts.map((a) => (
              <div key={a.text} className="req">
                <div className="req-main"><span className={a.overdue ? "text-danger" : ""}>{a.text}</span></div>
                <div className="req-side"><Button size="sm" variant="primary" onClick={() => router.push(a.link)}>Open</Button></div>
              </div>
            ))}
          </div>
        </section>
      )}
      {tabs.length > 1 && (
        <div className="segmented-tabs case-tabs" role="tablist" aria-label="Recruitment">
          {tabs.map(([v, label]) => <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "st st-on" : "st"} onClick={() => setView(v)}>{label}</button>)}
        </div>
      )}
      {view === "openings" && <OpeningsTable openings={mine} />}
      {view === "interviews" && <InterviewsTable />}
      {creating && <OpeningDialog initial={null} onClose={(id) => { setCreating(false); if (id) router.push(`/recruitment/${id}`); }} />}
    </div>
  );
}

function OpeningsTable({ openings }: { openings: JobOpening[] }) {
  const db = useDb();
  const router = useRouter();
  const [showClosed, setShowClosed] = useState(false);
  const order: OpeningStatus[] = ["requested", "open", "on_hold", "filled", "closed"];
  const rows = openings.filter((o) => showClosed || (o.status !== "filled" && o.status !== "closed")).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.created_at.localeCompare(a.created_at));
  const hidden = openings.length - openings.filter((o) => o.status !== "filled" && o.status !== "closed").length;
  if (!openings.length) return <p className="muted">No openings yet.</p>;
  return (
    <section className="section">
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Role</th><th className="col-md">Hiring manager</th><th>State</th>{PIPELINE.slice(0, 4).map((s) => <th key={s} className="num r col-lg">{STAGE_LABEL[s]}</th>)}<th className="num r">Hired</th></tr></thead>
          <tbody>
            {rows.map((o) => {
              const n = pipelineCounts(db, o.id);
              const hm = db.employees.find((e) => e.id === o.hiring_manager_id)!;
              const loc = db.locations.find((l) => l.id === o.location_id);
              const client = db.clients.find((c) => c.id === o.client_id);
              return (
                <tr key={o.id} className="row-link" onClick={(ev) => { if (!(ev.target as HTMLElement).closest("a")) router.push(`/recruitment/${o.id}`); }}>
                  <td><Link href={`/recruitment/${o.id}`} className="row-anchor"><span className="cell-2"><span>{o.title}</span><span className="muted">{[client?.name, loc?.name].filter(Boolean).join(" · ")}</span></span></Link></td>
                  <td className="col-md">{displayName(hm)}</td>
                  <td><OpeningBadge status={o.status} /></td>
                  {PIPELINE.slice(0, 4).map((s) => <td key={s} className="num r col-lg">{n[s] || <span className="muted">0</span>}</td>)}
                  <td className="num r">{n.hired} of {o.headcount}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hidden > 0 && <div className="table-foot"><Button size="sm" variant="ghost" onClick={() => setShowClosed(!showClosed)}>{showClosed ? "Hide filled and closed" : `Show ${hidden} filled or closed`}</Button></div>}
    </section>
  );
}

function InterviewsTable() {
  const db = useDb();
  const router = useRouter();
  const { employee: me } = useCurrentUser();
  const rows = interviewQueue(db, me, nowIso());
  if (!rows.length) return <p className="muted">No interviews coming up or waiting for feedback.</p>;
  return (
    <section className="section">
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>When</th><th>Candidate</th><th className="col-md">Interview</th><th className="col-md">Interviewer</th><th>State</th></tr></thead>
          <tbody>
            {rows.map(({ interview: i, application: a, candidate: c, opening: o, waiting }) => (
              <tr key={i.id} className="row-link" onClick={(ev) => { if (!(ev.target as HTMLElement).closest("a")) router.push(`/applications/${a.id}`); }}>
                <td className="num">{formatHearing(i.at)}</td>
                <td><Link href={`/applications/${a.id}`} className="row-anchor"><span className="cell-2"><span>{candidateName(c)}</span><span className="muted">{o.title}</span></span></Link></td>
                <td className="col-md">{INTERVIEW_LABEL[i.kind]}</td>
                <td className="col-md">{i.interviewer_id === me.id ? "You" : displayName(db.employees.find((e) => e.id === i.interviewer_id)!)}</td>
                <td>{waiting ? <span className="text-danger small">Waiting for feedback</span> : <span className="muted small">Upcoming</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---- One opening: its board ------------------------------------------------------------------

export function OpeningView({ id }: { id: string }) {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const o = db.job_openings.find((x) => x.id === id);
  if (!o || !(canManage || canManageOpening(o, me) || o.requested_by === me.id)) return <div className="page"><EmptyState title="Opening not found" body="It doesn't exist, or it isn't yours to manage." /></div>;
  const t = today();
  const now = nowIso();
  const apps = db.applications.filter((a) => a.opening_id === o.id);
  const closed = apps.filter((a) => a.stage === "rejected" || a.stage === "withdrawn").sort((a, b) => (b.closed_at ?? "").localeCompare(a.closed_at ?? ""));
  const hm = db.employees.find((e) => e.id === o.hiring_manager_id)!;
  const loc = db.locations.find((l) => l.id === o.location_id);
  const client = db.clients.find((c) => c.id === o.client_id);
  const dept = db.departments.find((d) => d.id === o.department_id);
  const status = (s: "open" | "on_hold" | "closed") => () => { const e = setOpeningStatus(me.id, o.id, s); setErr(e.body ?? null); };
  const more = canManage ? [
    { label: "Edit", run: () => setEditing(true) },
    ...(o.status === "open" ? [{ label: "Put on hold", run: status("on_hold") }] : []),
    ...(o.status === "on_hold" ? [{ label: "Reopen", run: status("open") }] : []),
    ...(o.status !== "filled" && o.status !== "closed" ? [{ label: "Close without filling", run: status("closed") }] : []),
  ] : [];
  const canAdd = o.status === "open" && canManageOpening(o, me);

  return (
    <div className="page page-xl">
      <nav className="crumbs" aria-label="Breadcrumb"><Link href="/recruitment">Recruitment</Link><Icon name="chevronRight" size={14} /><span aria-current="page">{o.title}</span></nav>
      <header className="page-head">
        <div>
          <h1>{o.title}</h1>
          <p className="muted">{[dept?.name, client?.name, loc?.name].filter(Boolean).join(" · ")} · {hiresFor(db, o.id)} of {o.headcount} hired · <OpeningBadge status={o.status} /></p>
        </div>
        <div className="head-actions">
          {more.length > 0 && <RowMenu label="More actions" items={more} />}
          {canManage && o.status === "requested" && <Button variant="primary" onClick={status("open")}>Approve</Button>}
          {canAdd && <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add applicant</Button>}
        </div>
      </header>
      {err && <p className="callout-warn">{err}</p>}
      {o.status === "requested" && <p className="callout-info">{displayName(db.employees.find((e) => e.id === o.requested_by)!)} requested this on {formatDate(o.created_at)}. It takes applicants once admin or HR approves it.</p>}
      {o.status === "on_hold" && <p className="callout-info">On hold. Applicants stay where they are; nobody new can be added.</p>}

      <div className="board" aria-label="Applicants by stage">
        {PIPELINE.map((s) => {
          const col = apps.filter((a) => a.stage === s).sort((a, b) => a.created_at.localeCompare(b.created_at));
          return (
            <section key={s} className="board-col" aria-label={STAGE_LABEL[s]}>
              <h2 className="board-head"><span>{STAGE_LABEL[s]}</span><span className="muted num">{col.length}</span></h2>
              <div className="board-cards">
                {col.map((a) => <AppCard key={a.id} a={a} t={t} now={now} />)}
                {!col.length && <p className="muted small board-empty">None</p>}
              </div>
            </section>
          );
        })}
      </div>

      <div className="app-grid">
        <section className="panel">
          <h2>The role</h2>
          <dl className="dl">
            <div><dt>Hiring manager</dt><dd>{displayName(hm)}</dd></div>
            <div><dt>Type</dt><dd>{employmentTypeLabel[o.employment_type]}</dd></div>
            {(canManage || canManageOpening(o, me)) && <div><dt>Monthly salary</dt><dd className="num">{peso(o.salary_min)} to {peso(o.salary_max)}</dd></div>}
            {o.target_start && <div><dt>Target start</dt><dd>{formatDate(o.target_start)}</dd></div>}
            <div><dt>Description</dt><dd className="prewrap">{o.description}</dd></div>
          </dl>
        </section>
        <section className="panel">
          <h2>Not moving forward</h2>
          {closed.length ? (
            <div className="req-list">
              {closed.map((a) => {
                const c = db.candidates.find((x) => x.id === a.candidate_id)!;
                return (
                  <div key={a.id} className="req">
                    <div className="req-main"><Link href={`/applications/${a.id}`} className="row-anchor"><strong>{candidateName(c)}</strong></Link><span className="muted small">{a.rejection_reason}</span></div>
                    <div className="req-side"><StageBadge stage={a.stage} /></div>
                  </div>
                );
              })}
            </div>
          ) : <p className="muted">Nobody yet.</p>}
        </section>
      </div>

      {editing && <OpeningDialog initial={o} onClose={() => setEditing(false)} />}
      {adding && <ApplicantDialog opening={o} onClose={() => setAdding(false)} />}
    </div>
  );
}

function AppCard({ a, t, now }: { a: Application; t: string; now: string }) {
  const db = useDb();
  const c = db.candidates.find((x) => x.id === a.candidate_id)!;
  const next = nextFor(db, a, t, now);
  const offer = a.stage === "offer" ? offerText(a, t) : null;
  const late = (next?.startsWith("Waiting for") && next.includes("feedback")) || (a.stage === "offer" && offerExpired(a, t));
  return (
    <Link href={`/applications/${a.id}`} className="board-card">
      <strong>{candidateName(c)}</strong>
      <span className="muted small">{SOURCE_LABEL[c.source]} · {a.stage === "hired" ? `hired ${formatDate(a.closed_at!)}` : `${daysIn(a, t)}d in stage`}</span>
      {(offer || (a.stage === "interview" && next)) && <span className={`small ${late ? "text-danger" : ""}`}>{offer ?? next}</span>}
    </Link>
  );
}

// ---- Dialogs ----------------------------------------------------------------------------------

function OpeningDialog({ initial, onClose }: { initial: JobOpening | null; onClose: (id?: string) => void }) {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const [f, setF] = useState<OpeningInput>(initial ?? {
    title: "", department_id: me.department_id ?? db.departments[0].id, location_id: me.location_id ?? db.locations[0].id, client_id: null, hiring_manager_id: me.id, headcount: 1, employment_type: "full_time",
    salary_min: 0, salary_max: 0, description: "", target_start: null,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const floor = monthlyMinimum(db, f.location_id);
  const managers = db.employees.filter((e) => e.status !== "offboarded" && db.employees.some((x) => x.manager_id === e.id)).sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const set = <K extends keyof OpeningInput>(k: K, v: OpeningInput[K]) => setF({ ...f, [k]: v });
  const save = () => { const r = saveOpening(me.id, { ...f, id: initial?.id }); if (r.id) onClose(initial ? undefined : r.id); else setErrors(r); };
  return (
    <Dialog wide title={initial ? "Edit opening" : canManage ? "New opening" : "Request an opening"} description={canManage ? "It opens for applicants right away." : "Admin or HR approves it before it takes applicants."} onClose={() => onClose()} footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={save}>{initial ? "Save" : canManage ? "Create" : "Send request"}</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <div className="span-2"><Field label="Role" error={errors.title}>{(id, d) => <input id={id} aria-describedby={d} value={f.title} placeholder="Customer Service Representative, Northwind Mobile" onChange={(e) => set("title", e.target.value)} />}</Field></div>
        <Field label="Department" error={errors.department_id}>{(id, d) => <select id={id} aria-describedby={d} value={f.department_id} onChange={(e) => set("department_id", e.target.value)}>{db.departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
        <Field label="Branch" error={errors.location_id}>{(id, d) => <select id={id} aria-describedby={d} value={f.location_id} onChange={(e) => set("location_id", e.target.value)}>{db.locations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
        <Field label="Client account" hint="For agent roles." error={errors.client_id}>{(id, d) => <select id={id} aria-describedby={d} value={f.client_id ?? ""} onChange={(e) => set("client_id", e.target.value || null)}><option value="">None</option>{db.clients.filter((c) => !c.archived_at).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
        <Field label="Hiring manager" error={errors.hiring_manager_id}>{(id, d) => <select id={id} aria-describedby={d} value={f.hiring_manager_id} disabled={!canManage} onChange={(e) => set("hiring_manager_id", e.target.value)}>{(canManage ? managers : [me]).map((x) => <option key={x.id} value={x.id}>{displayName(x)}</option>)}</select>}</Field>
        <Field label="Headcount" error={errors.headcount}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={1} value={f.headcount} onChange={(e) => set("headcount", Number(e.target.value))} />}</Field>
        <Field label="Type">{(id, d) => <select id={id} aria-describedby={d} value={f.employment_type} onChange={(e) => set("employment_type", e.target.value as OpeningInput["employment_type"])}>{Object.entries(employmentTypeLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <Field label="Monthly salary from" hint={floor ? `At least ${peso(floor)}, the branch minimum wage.` : undefined} error={errors.salary_min}>{(id, d) => <input id={id} aria-describedby={d} type="number" step={500} value={f.salary_min || ""} onChange={(e) => set("salary_min", Number(e.target.value))} />}</Field>
        <Field label="To" error={errors.salary_max}>{(id, d) => <input id={id} aria-describedby={d} type="number" step={500} value={f.salary_max || ""} onChange={(e) => set("salary_max", Number(e.target.value))} />}</Field>
        <Field label="Target start" hint="Optional.">{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.target_start ?? ""} onChange={(e) => set("target_start", e.target.value || null)} />}</Field>
        <div className="span-2"><Field label="Description" hint="What they'll do and what it takes. No age ranges or limits (RA 10911)." error={errors.description}>{(id, d) => <textarea id={id} aria-describedby={d} rows={5} value={f.description} onChange={(e) => set("description", e.target.value)} />}</Field></div>
      </div>
    </Dialog>
  );
}

function ApplicantDialog({ opening, onClose }: { opening: JobOpening; onClose: () => void }) {
  const { employee: me } = useCurrentUser();
  const router = useRouter();
  const [f, setF] = useState<CandidateInput>({ first_name: "", last_name: "", email: "", phone: "", source: "job_board", resume_name: "", consent_future: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof CandidateInput>(k: K, v: CandidateInput[K]) => setF({ ...f, [k]: v });
  const save = () => { const r = addApplicant(me.id, opening.id, { ...f, phone: f.phone || null, resume_name: f.resume_name || null }); if (r.id) { onClose(); router.push(`/applications/${r.id}`); } else setErrors(r); };
  return (
    <Dialog title="Add an applicant" description="Someone who applied already is matched by email." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Add</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="First name" error={errors.first_name}>{(id, d) => <input id={id} aria-describedby={d} value={f.first_name} onChange={(e) => set("first_name", e.target.value)} />}</Field>
        <Field label="Last name" error={errors.last_name}>{(id, d) => <input id={id} aria-describedby={d} value={f.last_name} onChange={(e) => set("last_name", e.target.value)} />}</Field>
        <Field label="Email" error={errors.email}>{(id, d) => <input id={id} aria-describedby={d} type="email" value={f.email} onChange={(e) => set("email", e.target.value)} />}</Field>
        <Field label="Phone" hint="Optional.">{(id, d) => <input id={id} aria-describedby={d} value={f.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />}</Field>
        <Field label="Source">{(id, d) => <select id={id} aria-describedby={d} value={f.source} onChange={(e) => set("source", e.target.value as CandidateSource)}>{(["career_site", "job_board", "walk_in", "agency"] as CandidateSource[]).map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select>}</Field>
        <Field label="Resume" hint="File name, for now.">{(id, d) => <input id={id} aria-describedby={d} value={f.resume_name ?? ""} onChange={(e) => set("resume_name", e.target.value)} />}</Field>
        <div className="span-2"><Toggle label="Agreed to be kept on file for future openings" checked={!!f.consent_future} onChange={(v) => set("consent_future", v)} /></div>
      </div>
    </Dialog>
  );
}

