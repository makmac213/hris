"use client";

import { useState } from "react";
import { acknowledgePrivacy, updatePrivacyContact, useCurrentUser, useDb } from "@/lib/store";
import { privacyNotice } from "@/lib/privacy";
import { formatDate } from "@/lib/format";
import { Button, Dialog, Field } from "@/components/ui";

/**
 * The company's privacy notice (Data Privacy Act, Sec. 16): what is collected about each person, why, who receives it,
 * how long it's kept, their rights and the Data Protection Officer. Everyone reads it; admin sets the officer and notes.
 */
export function PrivacyNoticeView() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const n = privacyNotice(db);
  const [editing, setEditing] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const ack = db.employees.find((e) => e.id === me.id)?.privacy_ack_at ?? null;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Privacy notice</h1>
          <p className="muted">How {n.controller} uses your personal data, under the Data Privacy Act of 2012 (RA 10173).</p>
        </div>
        {me.role === "admin" && <div className="head-actions"><Button icon="pencil" onClick={() => { setDone(null); setEditing(true); }}>Edit officer and notes</Button></div>}
      </header>
      <div className="stack-lg">
        {done && <p className="callout-info" role="status">{done}</p>}

        <section className="panel">
          <h2>What we collect, why, and for how long</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>What</th><th>Why</th><th>How long</th></tr></thead>
              <tbody>{n.rows.map((r) => <tr key={r.what}><td>{r.what}</td><td>{r.why}</td><td>{r.kept}</td></tr>)}</tbody>
            </table>
          </div>
          <p className="muted small">You give most of this when you’re hired. Time photos and GPS are taken only when you record time in or out, never in between.</p>
        </section>

        <section className="panel">
          <h2>Who receives it</h2>
          <ul className="notice-list">{n.recipients.map((x) => <li key={x}>{x}</li>)}</ul>
          <div className="detail-note">
            <h3 className="section-title">Service providers that store or process it for the company</h3>
            <ul className="notice-list">{n.processors.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
          <p className="muted small">Each works under a written agreement and only on the company’s instructions.</p>
        </section>

        <section className="panel">
          <h2>Your rights</h2>
          <ul className="notice-list">{n.rights.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>

        <section className="panel">
          <h2>Data Protection Officer</h2>
          {n.dpo.name || n.dpo.email
            ? <p>{n.dpo.name ?? "The Data Protection Officer"}{n.dpo.email && <>, <a className="link" href={`mailto:${n.dpo.email}`}>{n.dpo.email}</a></>}</p>
            : <p className="muted">{me.role === "admin" ? "Not set yet. Name your Data Protection Officer so people know who to ask." : "Ask HR who the company’s Data Protection Officer is."}</p>}
          <p className="muted small">Write to the officer to see, correct or object to your data, or to report a problem. If it isn’t resolved, you can complain to the National Privacy Commission.</p>
        </section>

        {n.notes && (
          <section className="panel">
            <h2>From {n.controller}</h2>
            <p className="prewrap">{n.notes}</p>
          </section>
        )}

        <section className="panel">
          {ack
            ? <p className="muted">You acknowledged this notice on {formatDate(ack.slice(0, 10))}.</p>
            : <div className="panel-head"><p>Please confirm you’ve read this notice.</p><Button variant="primary" onClick={() => { acknowledgePrivacy(me.id); setDone("Thanks. Your acknowledgement is recorded."); }}>I’ve read this notice</Button></div>}
        </section>
      </div>
      {editing && <EditDialog onClose={() => setEditing(false)} onDone={() => { setEditing(false); setDone("Privacy notice saved."); }} />}
    </div>
  );
}

function EditDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const o = db.organization;
  const [name, setName] = useState(o.dpo_name ?? "");
  const [email, setEmail] = useState(o.dpo_email ?? "");
  const [notes, setNotes] = useState(o.privacy_notes ?? "");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const save = () => {
    const e = updatePrivacyContact(me.id, { dpo_name: name, dpo_email: email, privacy_notes: notes });
    setErrs(e);
    if (!Object.keys(e).length) onDone();
  };
  return (
    <Dialog title="Privacy notice" description="The Data Privacy Act requires a Data Protection Officer that people can reach. Register them with the National Privacy Commission if your company has 250 or more people, or processes sensitive data of 1,000 or more." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <Field label="Data Protection Officer" error={errs.dpo_name ?? errs.body}>{(id, d) => <input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />}</Field>
        <Field label="Their email" error={errs.dpo_email}>{(id, d) => <input id={id} aria-describedby={d} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="dpo@company.ph" />}</Field>
      </div>
      <Field label="Anything else people should know" hint="Optional. For example, CCTV in the office, or other systems that hold employee data." error={errs.privacy_notes}>{(id, d) => <textarea id={id} aria-describedby={d} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
    </Dialog>
  );
}
