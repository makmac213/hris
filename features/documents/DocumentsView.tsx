"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { saveDocumentType, today, useCurrentUser, useDb } from "@/lib/store";
import { CATEGORY_LABEL, REQUIRED_LABEL, documentAlerts, fileOf, filePeople, type DocumentAlert } from "@/lib/documents";
import { displayName } from "@/lib/format";
import type { DocumentCategory, DocumentType, EmployeeDocument } from "@/lib/types";
import { Blank, Button, Dialog, EmptyState, Field, FilterSelect, PersonCell, Progress, SearchInput } from "@/components/ui";
import { Choice, Toggle } from "@/features/payroll/SettingsDialog";
import { ReviewDialog, StateBadge, stateDetail } from "./DocumentFile";

type View = "attention" | "people" | "types";

/** Admin and HR: every 201 file, what needs attention, and the document types. */
export function DocumentsView() {
  const db = useDb();
  const router = useRouter();
  const { canManage, employee: me } = useCurrentUser();
  const t = today();
  const [view, setView] = useState<View>("attention");
  useEffect(() => {
    const v = new URLSearchParams(window.location.search || window.location.hash.split("?")[1] || "").get("view");
    if (v === "people" || v === "types" || v === "attention") setView(v);
  }, []);
  const alerts = useMemo(() => documentAlerts(db, t), [db, t]);
  const [reviewing, setReviewing] = useState<EmployeeDocument | null>(null);
  if (!canManage) return <div className="page"><EmptyState title="Only admins and HR see everyone's 201 file" body="Your own documents are under My documents." /></div>;

  const review = alerts.filter((a) => a.requirement.state === "submitted");
  const missing = alerts.filter((a) => a.requirement.state === "overdue" || a.requirement.state === "rejected");
  const expiry = alerts.filter((a) => a.requirement.state === "expiring" || a.requirement.state === "expired").sort((a, b) => (a.requirement.expires ?? "").localeCompare(b.requirement.expires ?? ""));
  const people = filePeople(db);
  const complete = people.filter((e) => fileOf(db, e, t).complete).length;

  const alertRow = ({ employee: e, requirement: r }: DocumentAlert) => (
    <div key={`${e.id}-${r.type.id}`} className="req">
      <div className="req-main">
        <Link href={`/employees/${e.id}?tab=documents`} className="row-anchor"><PersonCell person={e} sub={r.type.name} /></Link>
        <span className={`small ${r.state === "rejected" ? "text-danger" : "muted"}`}>{stateDetail(r)}</span>
      </div>
      <div className="req-side">
        <StateBadge state={r.state} />
        {r.state === "submitted" && (e.id === me.id ? <span className="muted small">Your own: another admin or HR checks it</span> : <Button size="sm" variant="primary" onClick={() => setReviewing(r.doc)}>Review</Button>)}
      </div>
    </div>
  );
  const group = (title: string, rows: DocumentAlert[], empty: string) => (
    <section className="section">
      <div className="section-head"><h2>{title}{rows.length ? <span className="muted"> · {rows.length}</span> : null}</h2></div>
      {rows.length ? <div className="req-list">{rows.map(alertRow)}</div> : <p className="muted">{empty}</p>}
    </section>
  );

  return (
    <div className="page page-xl">
      <header className="page-head">
        <div>
          <h1>Documents</h1>
          <p className="muted">{complete} of {people.length} 201 files complete. Private documents are seen only by the person, admin and HR.</p>
        </div>
      </header>
      <div className="segmented-tabs docs-tabs" role="tablist" aria-label="Documents">
        {([["attention", "Needs attention", review.length + missing.length + expiry.length], ["people", "People", null], ["types", "Document types", null]] as [View, string, number | null][]).map(([v, label, n]) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "st st-on" : "st"} onClick={() => setView(v)}>{label}{n !== null && <> <span className="num">{n}</span></>}</button>
        ))}
      </div>

      {view === "attention" && (
        <>
          {group("Waiting for review", review, "Nothing to review. Uploads from employees show here.")}
          {group("Expiring and expired", expiry, `Nothing expires in the next 30 days.`)}
          <section className="section">
            <div className="section-head"><h2>Overdue or returned{missing.length ? <span className="muted"> · {missing.length}</span> : null}</h2></div>
            {missing.length === 0 ? <p className="muted">Every required document is in.</p> : (
              <div className="req-list">
                {[...new Set(missing.map((a) => a.employee))].map((e) => {
                  const mine = missing.filter((a) => a.employee === e);
                  const returned = mine.filter((a) => a.requirement.state === "rejected");
                  return (
                    <div key={e.id} className="req">
                      <div className="req-main">
                        <Link href={`/employees/${e.id}?tab=documents`} className="row-anchor"><PersonCell person={e} sub={e.status === "onboarding" ? "New hire" : e.job_title} /></Link>
                        <span className="muted small">{mine.map((a) => a.requirement.type.name).join(", ")}</span>
                        {returned.map((a) => <span key={a.requirement.type.id} className="small text-danger">{stateDetail(a.requirement)}</span>)}
                      </div>
                      <div className="req-side">
                        {returned.length ? <StateBadge state="rejected" /> : null}
                        {mine.length > returned.length && <span className="badge badge-danger">{mine.length - returned.length} overdue</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
      {view === "people" && <PeopleTable onOpen={(id) => router.push(`/employees/${id}?tab=documents`)} />}
      {view === "types" && <TypesTable />}

      {reviewing && <ReviewDialog doc={reviewing} onClose={() => setReviewing(null)} />}
    </div>
  );
}

function PeopleTable({ onOpen }: { onOpen: (id: string) => void }) {
  const db = useDb();
  const t = today();
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [show, setShow] = useState<"incomplete" | "complete" | "">("");
  const rows = filePeople(db)
    .map((e) => ({ e, f: fileOf(db, e, t) }))
    .filter(({ e }) => !dept || e.department_id === dept)
    .filter(({ f }) => !show || (show === "complete" ? f.complete : !f.complete))
    .filter(({ e }) => !q.trim() || [displayName(e), e.employee_number].join(" ").toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.f.done / (a.f.total || 1) - b.f.done / (b.f.total || 1) || displayName(a.e).localeCompare(displayName(b.e)));
  return (
    <section className="section">
      <div className="toolbar" role="search">
        <SearchInput value={q} onChange={setQ} label="Search people" placeholder="Search by name or ID" />
        <div className="filters">
          <FilterSelect label="Departments" value={dept} onChange={setDept} options={db.departments.map((d) => ({ value: d.id, label: d.name }))} />
          <FilterSelect<"incomplete" | "complete"> label="Files" allLabel="All files" value={show} onChange={setShow} options={[{ value: "incomplete", label: "Incomplete" }, { value: "complete", label: "Complete" }]} />
        </div>
      </div>
      <div className="table-meta"><span aria-live="polite">{rows.length} {rows.length === 1 ? "person" : "people"}</span></div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Name</th><th>201 file</th><th className="num r col-md">Overdue</th><th className="num r col-md">Expiring or expired</th><th className="num r col-lg">To review</th></tr></thead>
          <tbody>
            {rows.map(({ e, f }) => (
              <tr key={e.id} className="row-link" onClick={(ev) => { if (!(ev.target as HTMLElement).closest("a")) onOpen(e.id); }}>
                <td><Link href={`/employees/${e.id}?tab=documents`} className="row-anchor"><PersonCell person={e} sub={e.job_title} /></Link></td>
                <td><span className="cell-progress"><Progress value={f.done} max={f.total} label={`${f.done} of ${f.total} verified`} /><span className="muted small num">{f.done} of {f.total}</span></span></td>
                <td className="num r col-md">{f.counts.overdue || <Blank text="0" />}</td>
                <td className="num r col-md">{f.counts.expiring + f.counts.expired || <Blank text="0" />}</td>
                <td className="num r col-lg">{f.counts.submitted || <Blank text="0" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TypesTable() {
  const db = useDb();
  const [editing, setEditing] = useState<DocumentType | "new" | null>(null);
  const rows = [...db.document_types].sort((a, b) => Number(b.active) - Number(a.active) || ["all", "ph", "optional"].indexOf(a.required) - ["all", "ph", "optional"].indexOf(b.required) || a.name.localeCompare(b.name));
  return (
    <section className="section">
      <div className="section-head"><p className="muted">What each 201 file needs. Changes apply to everyone at once.</p><Button variant="primary" icon="plus" onClick={() => setEditing("new")}>Add document type</Button></div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Name</th><th className="col-md">Category</th><th>Required</th><th className="col-lg">Due</th><th className="col-lg">Expires</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className={t.active ? "" : "row-muted"}>
                <td><span className="cell-2"><span>{t.name}{!t.active && <span className="muted"> · inactive</span>}</span><span className="muted">{[t.sensitive && "Private", !t.employee_can_upload && "HR adds it"].filter(Boolean).join(" · ") || "Employee can upload"}</span></span></td>
                <td className="col-md">{CATEGORY_LABEL[t.category]}</td>
                <td>{REQUIRED_LABEL[t.required]}</td>
                <td className="col-lg">{t.required === "optional" ? <Blank /> : t.due_days === 0 ? "Start date" : t.due_days > 0 ? `${t.due_days} days after start` : `${-t.due_days} days before start`}</td>
                <td className="col-lg">{t.validity_months ? `${t.validity_months} months` : t.id === "dt-gov-id" ? "By its own date" : <Blank text="No" />}</td>
                <td className="r"><Button size="sm" variant="ghost" onClick={() => setEditing(t)}>Edit</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <TypeDialog initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function TypeDialog({ initial, onClose }: { initial: DocumentType | null; onClose: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState<DocumentCategory>(initial?.category ?? "other");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [required, setRequired] = useState<DocumentType["required"]>(initial?.required ?? "all");
  const [due, setDue] = useState(String(initial?.due_days ?? 0));
  const [validity, setValidity] = useState(initial?.validity_months ? String(initial.validity_months) : "");
  const [sensitive, setSensitive] = useState(initial?.sensitive ?? false);
  const [upload, setUpload] = useState(initial?.employee_can_upload ?? true);
  const [active, setActive] = useState(initial?.active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const e = saveDocumentType({
      id: initial?.id, name, category, description: description.trim() || null, required, due_days: Number(due), validity_months: validity ? Number(validity) : null,
      sensitive, employee_can_upload: upload, sets_probation_standards: initial?.sets_probation_standards ?? false, active,
    });
    if (Object.keys(e).length) return setErrors(e);
    onClose();
  };
  return (
    <Dialog wide title={initial ? "Edit document type" : "Add a document type"} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <Field label="Name" error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} value={name} onChange={(ev) => setName(ev.target.value)} />}</Field>
        <Field label="Category">{(id, d) => <select id={id} aria-describedby={d} value={category} onChange={(ev) => setCategory(ev.target.value as DocumentCategory)}>{Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <Choice legend="Required for" value={required} onChange={setRequired} options={(["all", "ph", "optional"] as const).map((v) => ({ value: v, label: REQUIRED_LABEL[v] }))} hint="Philippine staff are people at a branch in a Philippine region." />
        <Field label="Due, days from the start date" hint="0 is day one. Use a negative number for before." error={errors.due_days}>{(id, d) => <input id={id} aria-describedby={d} inputMode="numeric" value={due} onChange={(ev) => setDue(ev.target.value)} />}</Field>
        <Field label="Valid for, months" hint="Leave empty if it doesn't expire." error={errors.validity_months}>{(id, d) => <input id={id} aria-describedby={d} inputMode="numeric" value={validity} onChange={(ev) => setValidity(ev.target.value)} />}</Field>
        <div className="span-2"><Field label="Description" hint="Optional. Shown to employees.">{(id, d) => <input id={id} aria-describedby={d} value={description} onChange={(ev) => setDescription(ev.target.value)} />}</Field></div>
        <Toggle label="Private" checked={sensitive} onChange={setSensitive} hint="Government IDs, medical results and tax forms are sensitive personal information (Data Privacy Act). The whole 201 file is already hidden from managers; this marks the document for stricter handling." />
        <Toggle label="Employees can upload it" checked={upload} onChange={setUpload} hint="Turn off for documents only HR issues, like the contract." />
        <Toggle label="Active" checked={active} onChange={setActive} hint="Inactive types aren't required from anyone. Documents already on file stay." />
      </div>
    </Dialog>
  );
}
