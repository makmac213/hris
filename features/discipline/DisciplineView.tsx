"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { reportIncident, saveOffenseType, today, useCurrentUser, useDb } from "@/lib/store";
import {
  ACTION_LABEL, GRAVITY_LABEL, JUST_CAUSE_LABEL, MAX_SUSPENSION_DAYS, OFFENSE_CATEGORY_LABEL, canReport, caseAlerts, caseState, isOpen, penaltyLabel, type CaseState,
} from "@/lib/discipline";
import { displayName, formatDate } from "@/lib/format";
import type { Employee, JustCause, OffenseCategory, OffenseGravity, OffenseType, PenaltyAction, PenaltyStep } from "@/lib/types";
import { Blank, Button, Dialog, EmptyState, Field, FilterSelect, PersonCell, SearchInput } from "@/components/ui";
import { Toggle } from "@/features/payroll/SettingsDialog";
import { CaseBadge, outcome } from "./CaseView";

type View = "attention" | "cases" | "code";

/** Admin and HR: what's waiting on them, every case, and the code of conduct. */
export function DisciplineView() {
  const db = useDb();
  const router = useRouter();
  const { canManage, employee: me } = useCurrentUser();
  const t = today();
  const [view, setView] = useState<View>("attention");
  const [reporting, setReporting] = useState(false);
  useEffect(() => {
    const v = new URLSearchParams(window.location.search || window.location.hash.split("?")[1] || "").get("view");
    if (v === "cases" || v === "code" || v === "attention") setView(v);
  }, []);
  const alerts = useMemo(() => caseAlerts(db, t, `${t}${new Date().toISOString().slice(10)}`).filter((a) => a.employee.id !== me.id), [db, t, me.id]);
  if (!canManage) return <div className="page"><EmptyState title="Only admins and HR handle discipline cases" body="To report something about someone on your team, open their profile." /></div>;
  const open = db.disciplinary_cases.filter((c) => isOpen(c, t) && c.employee_id !== me.id);

  return (
    <div className="page page-xl">
      <header className="page-head">
        <div>
          <h1>Discipline</h1>
          <p className="muted">{open.length} open {open.length === 1 ? "case" : "cases"}. Every penalty goes through a notice to explain, a chance to be heard, and a written decision.</p>
        </div>
        <Button variant="primary" icon="plus" onClick={() => setReporting(true)}>Report an incident</Button>
      </header>
      <div className="segmented-tabs case-tabs" role="tablist" aria-label="Discipline">
        {([["attention", "Needs action", alerts.length], ["cases", "All cases", null], ["code", "Code of conduct", null]] as [View, string, number | null][]).map(([v, label, n]) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "st st-on" : "st"} onClick={() => setView(v)}>{label}{n !== null && <> <span className="num">{n}</span></>}</button>
        ))}
      </div>

      {view === "attention" && (
        <section className="section">
          {alerts.length === 0 ? <p className="muted">Nothing is waiting on you. New reports and explanations show here.</p> : (
            <div className="req-list">
              {alerts.map(({ case: c, employee: e, state, action }) => {
                const type = db.offense_types.find((x) => x.id === c.offense_type_id)!;
                return (
                  <div key={c.id} className="req">
                    <div className="req-main">
                      <Link href={`/discipline/${c.id}`} className="row-anchor"><PersonCell person={e} sub={`${type.code}, ${type.name}`} /></Link>
                      <span className="small muted">{action}{state === "explained" && c.explained_at ? `. Explained ${formatDate(c.explained_at.slice(0, 10))}` : state === "reported" ? `. Reported ${formatDate(c.reported_at.slice(0, 10))}` : ""}</span>
                    </div>
                    <div className="req-side"><CaseBadge state={state} /><Button size="sm" variant="secondary" onClick={() => router.push(`/discipline/${c.id}`)}>Open</Button></div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
      {view === "cases" && <CasesTable onOpen={(id) => router.push(`/discipline/${id}`)} />}
      {view === "code" && <CodeTable />}
      {reporting && <ReportDialog onClose={() => setReporting(false)} />}
    </div>
  );
}

function CasesTable({ onOpen }: { onOpen: (id: string) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const t = today();
  const [q, setQ] = useState("");
  const [state, setState] = useState<CaseState | "">("");
  const [offense, setOffense] = useState("");
  const rows = db.disciplinary_cases
    .filter((c) => c.employee_id !== me.id)
    .map((c) => ({ c, e: db.employees.find((x) => x.id === c.employee_id)!, type: db.offense_types.find((x) => x.id === c.offense_type_id)!, s: caseState(c, t) }))
    .filter(({ e, s, c }) => (!state || s === state) && (!offense || c.offense_type_id === offense) && (!q || displayName(e).toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.c.incident_date.localeCompare(a.c.incident_date));
  return (
    <section className="section">
      <div className="toolbar" role="search">
        <SearchInput value={q} onChange={setQ} label="Search people" placeholder="Search by name" />
        <div className="filters">
          <FilterSelect<CaseState> label="States" allLabel="All states" value={state} onChange={setState} options={(["reported", "waiting", "no_explanation", "explained", "hearing", "decided", "dropped"] as CaseState[]).map((s) => ({ value: s, label: { reported: "Reported", waiting: "Waiting for explanation", no_explanation: "No explanation", explained: "Explained", hearing: "Hearing", decided: "Decided", dropped: "Dropped" }[s] }))} />
          <FilterSelect label="Offenses" allLabel="All offenses" value={offense} onChange={setOffense} options={db.offense_types.map((o) => ({ value: o.id, label: `${o.code}, ${o.name}` }))} />
        </div>
      </div>
      <div className="table-meta"><span aria-live="polite">{rows.length} {rows.length === 1 ? "case" : "cases"}</span></div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Name</th><th>Offense</th><th className="col-md">Incident</th><th>State</th><th className="col-lg">Outcome</th></tr></thead>
          <tbody>
            {rows.map(({ c, e, type, s }) => (
              <tr key={c.id} className="row-link" onClick={(ev) => { if (!(ev.target as HTMLElement).closest("a")) onOpen(c.id); }}>
                <td><Link href={`/discipline/${c.id}`} className="row-anchor"><PersonCell person={e} sub={e.job_title} /></Link></td>
                <td><span className="cell-2"><span>{type.name}</span><span className="muted">{type.code} · {GRAVITY_LABEL[type.gravity]}</span></span></td>
                <td className="col-md num">{formatDate(c.incident_date)}</td>
                <td><CaseBadge state={s} /></td>
                <td className="col-lg">{outcome(c) || <Blank />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CodeTable() {
  const db = useDb();
  const [editing, setEditing] = useState<OffenseType | "new" | null>(null);
  const rows = [...db.offense_types].sort((a, b) => Number(b.active) - Number(a.active) || a.code.localeCompare(b.code, undefined, { numeric: true }));
  return (
    <section className="section">
      <div className="section-head"><p className="muted">Each offense and what the 1st, 2nd and later offenses lead to. Past the last step, the last step repeats.</p><Button variant="primary" icon="plus" onClick={() => setEditing("new")}>Add offense</Button></div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Offense</th><th className="col-md">Gravity</th><th>Penalties</th><th className="col-lg">Just cause</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id} className={o.active ? "" : "row-muted"}>
                <td><span className="cell-2"><span>{o.code}, {o.name}{!o.active && <span className="muted"> · inactive</span>}</span><span className="muted">{OFFENSE_CATEGORY_LABEL[o.category]}</span></span></td>
                <td className="col-md">{GRAVITY_LABEL[o.gravity]}</td>
                <td><ol className="ladder">{o.ladder.map((p, i) => <li key={i}>{penaltyLabel(p)}</li>)}</ol></td>
                <td className="col-lg">{o.just_cause ? JUST_CAUSE_LABEL[o.just_cause] : <Blank text="None" />}</td>
                <td className="r"><Button size="sm" variant="ghost" onClick={() => setEditing(o)}>Edit</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <OffenseDialog initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

const ACTIONS: PenaltyAction[] = ["verbal_warning", "written_warning", "suspension", "dismissal"];

function OffenseDialog({ initial, onClose }: { initial: OffenseType | null; onClose: () => void }) {
  const [o, setO] = useState<Omit<OffenseType, "id" | "organization_id"> & { id?: string }>(initial ?? {
    code: "", name: "", category: "conduct", gravity: "minor", just_cause: null, ladder: [{ action: "written_warning", days: null }], reset_months: 12, description: null, active: true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof typeof o>(k: K, v: (typeof o)[K]) => setO({ ...o, [k]: v });
  const setStep = (i: number, p: PenaltyStep) => set("ladder", o.ladder.map((x, j) => (j === i ? p : x)));
  const save = () => { const e = saveOffenseType(o); if (Object.keys(e).length) setErrors(e); else onClose(); };
  return (
    <Dialog wide title={initial ? `Edit ${initial.code}` : "Add an offense"} description="Changes apply to cases decided from now on." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <Field label="Code" error={errors.code}>{(id, d) => <input id={id} aria-describedby={d} value={o.code} onChange={(e) => set("code", e.target.value)} />}</Field>
        <Field label="Category">{(id, d) => <select id={id} aria-describedby={d} value={o.category} onChange={(e) => set("category", e.target.value as OffenseCategory)}>{Object.entries(OFFENSE_CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <div className="span-2"><Field label="Offense" error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} value={o.name} onChange={(e) => set("name", e.target.value)} />}</Field></div>
        <Field label="Gravity">{(id, d) => <select id={id} aria-describedby={d} value={o.gravity} onChange={(e) => set("gravity", e.target.value as OffenseGravity)}>{Object.entries(GRAVITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <Field label="Just cause (Art. 297)" hint="Needed for dismissal." error={errors.just_cause}>{(id, d) => <select id={id} aria-describedby={d} value={o.just_cause ?? ""} onChange={(e) => set("just_cause", (e.target.value || null) as JustCause | null)}><option value="">None</option>{Object.entries(JUST_CAUSE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <fieldset className="span-2 ladder-edit">
          <legend>Penalties</legend>
          {o.ladder.map((p, i) => (
            <div key={i} className="ladder-row">
              <span className="muted">{["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"][i]}</span>
              <select aria-label={`Penalty for offense ${i + 1}`} value={p.action} onChange={(e) => setStep(i, { action: e.target.value as PenaltyAction, days: e.target.value === "suspension" ? p.days ?? 3 : null })}>{ACTIONS.map((a) => <option key={a} value={a}>{ACTION_LABEL[a]}</option>)}</select>
              {p.action === "suspension" && <input aria-label={`Suspension days for offense ${i + 1}`} type="number" min={1} max={MAX_SUSPENSION_DAYS} value={p.days ?? 1} onChange={(e) => setStep(i, { ...p, days: Number(e.target.value) })} />}
              {o.ladder.length > 1 && <Button size="sm" variant="ghost" onClick={() => set("ladder", o.ladder.filter((_, j) => j !== i))}>Remove</Button>}
            </div>
          ))}
          {o.ladder.length < 8 && <Button size="sm" variant="ghost" icon="plus" onClick={() => set("ladder", [...o.ladder, o.ladder[o.ladder.length - 1]])}>Add a step</Button>}
          {errors.ladder && <p className="text-danger small">{errors.ladder}</p>}
        </fieldset>
        <Field label="Counts for" hint="Months an earlier offense counts toward the next step." error={errors.reset_months}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={1} max={60} value={o.reset_months} onChange={(e) => set("reset_months", Number(e.target.value))} />}</Field>
        <div />
        <div className="span-2"><Field label="Description" hint="Optional.">{(id, d) => <input id={id} aria-describedby={d} value={o.description ?? ""} onChange={(e) => set("description", e.target.value || null)} />}</Field></div>
        <Toggle label="Active" checked={o.active} onChange={(v) => set("active", v)} hint="Inactive offenses can't be chosen for new reports." />
      </div>
    </Dialog>
  );
}

/** Report an incident. HR picks anyone; a manager picks someone on their team, or reports about `about`. */
export function ReportDialog({ about, onClose }: { about?: Employee; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const people = db.employees.filter((e) => e.status !== "offboarded" && canReport(db, me, e.id)).sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const [employeeId, setEmployeeId] = useState(about?.id ?? "");
  const [offense, setOffense] = useState("");
  const [date, setDate] = useState(today());
  const [description, setDescription] = useState("");
  const [witnesses, setWitnesses] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const e = reportIncident(me.id, { employee_id: employeeId, offense_type_id: offense, incident_date: date, description, witnesses: witnesses || null });
    if (Object.keys(e).length) setErrors(e); else onClose();
  };
  return (
    <Dialog wide title={about ? `Report an incident about ${displayName(about)}` : "Report an incident"} description="HR reviews it and decides whether to issue a notice to explain. The employee isn't told until then." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Report</Button></>}>
      <div className="form-grid">
        {!about && <Field label="Who" error={errors.employee_id}>{(id, d) => <select id={id} aria-describedby={d} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}><option value="">Choose a person</option>{people.map((e) => <option key={e.id} value={e.id}>{displayName(e)}</option>)}</select>}</Field>}
        <Field label="When it happened" error={errors.incident_date}>{(id, d) => <input id={id} aria-describedby={d} type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        {about && <div />}
        <div className="span-2"><Field label="Rule broken" error={errors.offense_type_id}>{(id, d) => <select id={id} aria-describedby={d} value={offense} onChange={(e) => setOffense(e.target.value)}><option value="">Choose from the code of conduct</option>{db.offense_types.filter((o) => o.active).map((o) => <option key={o.id} value={o.id}>{o.code}, {o.name}</option>)}</select>}</Field></div>
        <div className="span-2"><Field label="What happened" hint="Facts only: what, when, where. HR builds the notice from this." error={errors.description}>{(id, d) => <textarea id={id} aria-describedby={d} rows={5} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field></div>
        <div className="span-2"><Field label="Witnesses and evidence" hint="Optional. Names, call recordings, logs.">{(id, d) => <input id={id} aria-describedby={d} value={witnesses} onChange={(e) => setWitnesses(e.target.value)} />}</Field></div>
      </div>
    </Dialog>
  );
}
