"use client";

import Link from "next/link";
import { useState } from "react";
import { importEmployees, previewImport, useCurrentUser } from "@/lib/store";
import { IMPORT_COLUMNS, IMPORT_LIMITS, IMPORT_TEMPLATE, importSummary, parseDate, type ImportPlan, type ImportRow } from "@/lib/import";
import { formatDate } from "@/lib/format";
import { Button, EmptyState, FilterSelect, Icon } from "@/components/ui";

type Show = "problems" | "create" | "update" | "unchanged";
const SHOW_LABEL: Record<Show, string> = { problems: "With problems", create: "New people", update: "Updates", unchanged: "No change" };
const ACTION_LABEL = { create: "New", update: "Update", unchanged: "No change" } as const;

const download = (name: string, text: string) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

const newText = (r: ImportRow) => {
  const v = r.values;
  const start = parseDate(v.start_date ?? "");
  return `${v.job_title}, ${v.department}, ${v.branch}. Starts ${start ? formatDate(start) : v.start_date}.`;
};

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const shows = (r: ImportRow, s: Show | "") =>
  !s || (s === "problems" ? r.errors.length > 0 : !r.errors.length && r.action === s);

/** Import people and their pay from a CSV: check every row first, then save the good ones (docs/imports.md). */
export function ImportView() {
  const { canManage } = useCurrentUser();
  const [fileName, setFileName] = useState("");
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [show, setShow] = useState<Show | "">("");
  const [note, setNote] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const [columns, setColumns] = useState(false);

  if (!canManage) return <div className="page"><EmptyState title="Only admin and HR can import" body="Ask HR to add or update people in bulk." /></div>;

  const onFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0];
    ev.target.value = "";
    if (!f) return;
    const t = await f.text();
    setFileName(f.name);
    setText(t);
    setPlan(previewImport(t));
    setShow("");
    setNote(null);
  };
  const reset = () => { setFileName(""); setText(""); setPlan(null); setShow(""); };

  const sum = plan ? importSummary(plan) : null;
  const saving = sum ? sum.create + sum.update : 0;
  const run = () => {
    const out = importEmployees(text);
    if ("error" in out) { setNote({ tone: "warn", text: out.error }); return; }
    const s = out.summary;
    const parts = [s.create && `${s.create} added`, s.update && `${s.update} updated`, s.skipped && `${s.skipped} skipped`].filter(Boolean);
    setNote({ tone: s.skipped ? "warn" : "ok", text: `Import done: ${parts.join(", ")}.` });
    reset();
  };
  const rows = plan?.rows.filter((r) => shows(r, show)) ?? [];
  const warned = plan?.rows.filter((r) => !r.errors.length && r.warnings.length).length ?? 0;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="muted small"><Link href="/employees" className="link">Employees</Link></p>
          <h1>Import employees</h1>
          <p className="muted">Add your people and their pay from a spreadsheet, or update many at once. Each row is one person, matched by work email. Every row is checked first, and nothing is saved until you press Import. Rows with problems are skipped, so you can fix them and import the same file again.</p>
        </div>
        <div className="head-actions">
          <Button icon="download" onClick={() => download("pinoyhris-employee-import-template.csv", IMPORT_TEMPLATE)}>Download template</Button>
        </div>
      </header>

      <div className="stack-md">
      {note && (
        <div className={`toast toast-${note.tone}`} role="status">
          <Icon name={note.tone === "ok" ? "check" : "alert"} size={18} /><span>{note.text}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNote(null)}><Icon name="x" size={16} /></button>
        </div>
      )}

      <label className="dropzone">
        <input type="file" accept=".csv,text/csv" onChange={onFile} />
        <Icon name="upload" />
        <span>
          <strong>{fileName || "Choose a CSV file"}</strong>
          <span className="muted">{fileName ? "Choose another file" : `Save your spreadsheet as CSV (UTF-8). Up to ${IMPORT_LIMITS.rows.toLocaleString()} rows.`}</span>
        </span>
      </label>

      {!plan && (
        <section className="panel">
          <div className="panel-head">
            <h2>Columns</h2>
            <button type="button" className="link" onClick={() => setColumns(!columns)}>{columns ? "Hide" : `Show all ${IMPORT_COLUMNS.length}`}</button>
          </div>
          <p className="muted">Only work_email is always needed. For someone new you also need first_name, last_name, job_title, department, branch and start_date. For people already here, leave a cell empty to keep what's on file. Pay needs pay_basis and rate.</p>
          {columns && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Column</th><th>What goes in it</th></tr></thead>
                <tbody>{IMPORT_COLUMNS.map((c) => <tr key={c.key}><td className="nowrap"><code>{c.key}</code></td><td className="muted">{c.hint}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {plan && plan.fileErrors.length > 0 && (
        <div className="toast toast-danger" role="alert"><Icon name="alert" size={18} /><span>{plan.fileErrors.join(" ")}</span></div>
      )}

      {plan && sum && !plan.fileErrors.length && (
        <>
          <div className="kpis">
            <div className="kpi"><span className="kpi-label">New people</span><span className="kpi-value">{sum.create}</span></div>
            <div className="kpi"><span className="kpi-label">Updates</span><span className="kpi-value">{sum.update}</span></div>
            <div className="kpi"><span className="kpi-label">No change</span><span className="kpi-value">{sum.unchanged}</span></div>
            <div className="kpi"><span className="kpi-label">With problems</span><span className="kpi-value">{sum.skipped}</span>{sum.skipped > 0 && <span className="kpi-note">Skipped on import</span>}</div>
          </div>
          {(plan.newDepartments.length > 0 || plan.ignoredColumns.length > 0 || warned > 0) && (
            <ul className="import-notes">
              {plan.newDepartments.length > 0 && <li>New departments will be added: {plan.newDepartments.join(", ")}.</li>}
              {plan.ignoredColumns.length > 0 && <li>These columns aren't used and will be ignored: {plan.ignoredColumns.join(", ")}.</li>}
              {warned > 0 && <li>{warned} {warned === 1 ? "row imports" : "rows import"} with a warning. Check them below.</li>}
            </ul>
          )}
          <div className="filters">
            <FilterSelect<Show> label="Rows" allLabel="All rows" value={show} onChange={setShow} options={(Object.keys(SHOW_LABEL) as Show[]).map((s) => ({ value: s, label: SHOW_LABEL[s] }))} />
            <span className="muted small">{rows.length} of {plan.rows.length} rows</span>
            <span className="import-actions">
              <Button variant="ghost" onClick={reset}>Cancel</Button>
              <Button variant="primary" disabled={!saving} onClick={run}>{saving ? `Import ${saving} ${saving === 1 ? "row" : "rows"}` : "Nothing to import"}</Button>
            </span>
          </div>
          <div className="table-wrap">
            <table className="table import-table">
              <thead>
                <tr><th className="num">Line</th><th>Person</th><th>Result</th><th>Details</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line}>
                    <td className="num muted">{r.line}</td>
                    <td><div>{r.name || <span className="muted">No name</span>}</div><div className="muted small">{r.email || "No work email"}</div></td>
                    <td className="nowrap">
                      {r.errors.length
                        ? <span className="badge badge-danger">Skipped</span>
                        : <span className={`badge ${r.action === "create" ? "badge-active" : r.action === "update" ? "badge-onboarding" : "badge-offboarded"}`}>{ACTION_LABEL[r.action]}</span>}
                    </td>
                    <td>
                      {r.errors.map((e) => <div key={e} className="text-danger small">{e}</div>)}
                      {r.warnings.map((w) => <div key={w} className="text-warn small">{w}</div>)}
                      {!r.errors.length && r.action === "create" && <div className="muted small">{newText(r)}</div>}
                      {!r.errors.length && r.changes.length > 0 && <div className="muted small">{r.action === "create" ? cap(r.changes.join("; ")) : `Changes ${r.changes.join("; ")}`}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      </div>
    </div>
  );
}
