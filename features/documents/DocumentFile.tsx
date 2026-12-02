"use client";

import { useState } from "react";
import { addDocument, reviewDocument, today, useCurrentUser, useDb, useSignedIn } from "@/lib/store";
import { api } from "@/lib/web-api";
import { CATEGORY_LABEL, STATE_LABEL, expiryOf, fileOf, type Requirement, type RequirementState } from "@/lib/documents";
import { displayName, formatBytes, formatDate } from "@/lib/format";
import type { DocumentType, Employee, EmployeeDocument } from "@/lib/types";
import { Button, Dialog, Field, Icon, Progress } from "@/components/ui";

const STATE_CLASS: Partial<Record<RequirementState, string>> = { submitted: "badge-onboarding", expiring: "badge-on_leave", overdue: "badge-danger", rejected: "badge-danger", expired: "badge-danger" };
export const StateBadge = ({ state }: { state: RequirementState }) =>
  state === "verified" || state === "missing" ? <span className="muted">{state === "missing" ? "Not yet due" : STATE_LABEL[state]}</span> : <span className={`badge ${STATE_CLASS[state]}`}>{STATE_LABEL[state]}</span>;

/** Signed in, opens the stored file through a one-minute link from the API (the prototype has no files). */
export function DownloadButton({ doc }: { doc: EmployeeDocument }) {
  const signedIn = useSignedIn();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!signedIn) return null;
  const open = () => {
    setBusy(true);
    setFailed(false);
    api<{ url: string }>("GET", `/documents/${encodeURIComponent(doc.id)}/download`)
      .then((r) => window.location.assign(r.url))
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  return <Button size="sm" variant="ghost" icon="download" disabled={busy} onClick={open}>{failed ? "Try again" : "Download"}</Button>;
}

/** What the row says under the document name. */
export function stateDetail(r: Requirement): string {
  const d = r.doc;
  switch (r.state) {
    case "missing": return `Due ${formatDate(r.due)}`;
    case "overdue": return `Was due ${formatDate(r.due)}`;
    case "rejected": return `Returned: ${r.history[0]?.review_note ?? "upload it again"}`;
    case "submitted": return `${d!.name}, uploaded ${formatDate(d!.uploaded_at.slice(0, 10))}`;
    case "expired": return `${d!.name}, expired ${formatDate(r.expires!)}`;
    case "expiring": return `${d!.name}, expires ${formatDate(r.expires!)}`;
    default: return [d!.name, r.expires ? `valid until ${formatDate(r.expires)}` : null, d!.reference_no].filter(Boolean).join(" · ");
  }
}

/** One person's 201 file: each requirement and its status, other documents, uploading and review. */
export function DocumentFile({ employee }: { employee: Employee }) {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const t = today();
  const f = fileOf(db, employee, t);
  const [upload, setUpload] = useState<{ type?: DocumentType } | null>(null);
  const [reviewing, setReviewing] = useState<EmployeeDocument | null>(null);
  const self = me.id === employee.id;
  const canUpload = (type?: DocumentType) => canManage || (self && (!type || type.employee_can_upload));
  const required = f.requirements.filter((r) => r.required);
  const optional = f.requirements.filter((r) => !r.required);

  const row = (r: Requirement) => {
    const needsUpload = ["missing", "overdue", "rejected", "expired", "expiring"].includes(r.state);
    return (
      <div key={r.type.id} className="req">
        <div className="req-main">
          <strong>{r.type.name}{r.type.sensitive && <span className="muted"> · private</span>}</strong>
          <span className={`small ${r.state === "rejected" ? "text-danger" : "muted"}`}>{stateDetail(r)}</span>
          {r.history.length > 0 && canManage && <span className="muted small">{r.history.length} earlier version{r.history.length === 1 ? "" : "s"} kept</span>}
        </div>
        <div className="req-side">
          <StateBadge state={r.state} />
          {r.doc && <DownloadButton doc={r.doc} />}
          {r.state === "submitted" && canManage && !self && <Button size="sm" variant="primary" onClick={() => setReviewing(r.doc)}>Review</Button>}
          {r.state !== "submitted" && canUpload(r.type) && <Button size="sm" variant={needsUpload ? "secondary" : "ghost"} onClick={() => setUpload({ type: r.type })}>{r.doc ? "Replace" : "Upload"}</Button>}
          {r.state !== "submitted" && !canUpload(r.type) && needsUpload && <span className="muted small">HR adds this</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="stack-lg">
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>201 file</h2>
            <p className="muted small">{f.total ? `${f.done} of ${f.total} required documents verified${f.complete ? ". Complete." : "."}` : "Nothing is required for this person."}</p>
          </div>
          {canUpload() && <Button size="sm" icon="upload" onClick={() => setUpload({})}>Upload document</Button>}
        </div>
        <div className="stack-md">
          {f.total > 0 && <Progress value={f.done} max={f.total} label={`${f.done} of ${f.total} verified`} />}
          {self && !canManage && <p className="muted small">Private documents, like government IDs and medical results, are seen only by you, admin and HR. Your manager doesn’t see your 201 file.</p>}
        </div>
      </section>

      <section>
        <h3 className="sub-h">Required</h3>
        <div className="req-list">{required.map(row)}</div>
      </section>
      {optional.length > 0 && (
        <section>
          <h3 className="sub-h">Also on file</h3>
          <div className="req-list">{optional.map(row)}</div>
        </section>
      )}
      {f.other.length > 0 && (
        <section>
          <h3 className="sub-h">Other documents</h3>
          <div className="req-list">
            {f.other.map((d) => (
              <div key={d.id} className="req">
                <div className="req-main"><span className="doc"><Icon name="file" size={18} />{d.name}</span><span className="muted small">{CATEGORY_LABEL[d.category]} · {formatDate(d.uploaded_at.slice(0, 10))} · {formatBytes(d.size_bytes)}</span></div>
                <div className="req-side"><DownloadButton doc={d} />{d.status === "submitted" ? (canManage && !self ? <Button size="sm" variant="primary" onClick={() => setReviewing(d)}>Review</Button> : <StateBadge state="submitted" />) : d.status === "rejected" ? <StateBadge state="rejected" /> : null}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {upload && <UploadDialog employee={employee} preset={upload.type} onClose={() => setUpload(null)} />}
      {reviewing && <ReviewDialog doc={reviewing} onClose={() => setReviewing(null)} />}
    </div>
  );
}

export function UploadDialog({ employee, preset, onClose }: { employee: Employee; preset?: DocumentType; onClose: () => void }) {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const types = db.document_types.filter((t) => t.active && (canManage || t.employee_can_upload));
  const [typeId, setTypeId] = useState(preset?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [issued, setIssued] = useState("");
  const [expires, setExpires] = useState("");
  const [ref, setRef] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const type = types.find((x) => x.id === typeId);
  const own = me.id === employee.id;
  const save = () => {
    const e = addDocument(employee.id, me.id, { type_id: typeId || null, name: file?.name ?? "", size_bytes: file?.size ?? 0, issued_on: issued || null, expires_on: expires || null, reference_no: ref || null }, file ?? undefined);
    if (Object.keys(e).length) return setErrors(e);
    onClose();
  };
  return (
    <Dialog title={preset ? `Upload ${preset.name}` : "Upload a document"} description={canManage && !own ? `To ${displayName(employee)}'s 201 file. Documents you add count as verified.` : "HR checks it before it counts toward your 201 file."} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Upload</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        {!preset && (
          <div className="span-2">
            <Field label="Document" error={errors.type_id}>
              {(id, d) => <select id={id} aria-describedby={d} value={typeId} onChange={(ev) => setTypeId(ev.target.value)}><option value="">Something else</option>{types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
            </Field>
          </div>
        )}
        <div className="span-2">
          <Field label="File" hint={file ? `${file.name}, ${formatBytes(file.size)}` : "PDF, JPG or PNG, up to 10 MB."} error={errors.name}>
            {(id, d) => <input id={id} aria-describedby={d} type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(ev) => { const x = ev.target.files?.[0]; setFile(x ?? null); }} />}
          </Field>
        </div>
        <Field label="Issued on" hint={type?.validity_months ? `Valid for ${type.validity_months} months from this date.` : "Optional."} error={errors.issued_on}>
          {(id, d) => <input id={id} aria-describedby={d} type="date" max={today()} value={issued} onChange={(ev) => setIssued(ev.target.value)} />}
        </Field>
        <Field label="Expires on" hint="If the document shows one." error={errors.expires_on}>
          {(id, d) => <input id={id} aria-describedby={d} type="date" value={expires} onChange={(ev) => setExpires(ev.target.value)} />}
        </Field>
        <div className="span-2"><Field label="ID or certificate number" hint="Optional.">{(id, d) => <input id={id} aria-describedby={d} value={ref} onChange={(ev) => setRef(ev.target.value)} />}</Field></div>
      </div>
    </Dialog>
  );
}

export function ReviewDialog({ doc, onClose }: { doc: EmployeeDocument; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const type = db.document_types.find((t) => t.id === doc.type_id);
  const owner = db.employees.find((e) => e.id === doc.employee_id)!;
  const [issued, setIssued] = useState(doc.issued_on ?? "");
  const [expires, setExpires] = useState(doc.expires_on ?? "");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const computed = expiryOf({ ...doc, issued_on: issued || null, expires_on: expires || null }, type);
  const decide = (verify: boolean) => {
    const e = reviewDocument(doc.id, me.id, { verify, note, issued_on: issued || null, expires_on: expires || null });
    if (Object.keys(e).length) return setErrors(e);
    onClose();
  };
  return (
    <Dialog title={`${type?.name ?? doc.name} for ${displayName(owner)}`} description={`${doc.name}, ${formatBytes(doc.size_bytes)}, uploaded ${formatDate(doc.uploaded_at.slice(0, 10))}. Check it against the original before verifying.`} onClose={onClose}
      footer={<><DownloadButton doc={doc} /><Button variant="ghost" onClick={() => decide(false)}>Return</Button><Button variant="primary" onClick={() => decide(true)}>Verify</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="Issued on" error={errors.issued_on}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={issued} onChange={(ev) => setIssued(ev.target.value)} />}</Field>
        <Field label="Expires on" hint={computed ? `Counts as valid until ${formatDate(computed)}.` : "Doesn't expire."} error={errors.expires_on}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={expires} onChange={(ev) => setExpires(ev.target.value)} />}</Field>
        {doc.reference_no && <p className="span-2 muted small">Number on the document: {doc.reference_no}</p>}
        {type?.sets_probation_standards && !owner.standards_given_on && <p className="span-2 muted small">Verifying records the date the probation standards were given (Art. 296).</p>}
        <div className="span-2"><Field label="Note" hint="Needed when you return it: say what to fix." error={errors.note}>{(id, d) => <input id={id} aria-describedby={d} value={note} onChange={(ev) => setNote(ev.target.value)} />}</Field></div>
      </div>
    </Dialog>
  );
}
