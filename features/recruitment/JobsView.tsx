"use client";

import { useState } from "react";
import { referCandidate, useCurrentUser, useDb } from "@/lib/store";
import { candidateName, STAGE_LABEL } from "@/lib/recruitment";
import { displayName, employmentTypeLabel, formatDate } from "@/lib/format";
import type { JobOpening } from "@/lib/types";
import { Button, Dialog, Field } from "@/components/ui";
import { Toggle } from "@/features/payroll/SettingsDialog";
import { StageBadge } from "./ApplicationView";

/** Everyone: open roles, refer someone, and the people you referred. */
export function JobsView() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [referring, setReferring] = useState<JobOpening | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const open = db.job_openings.filter((o) => o.status === "open").sort((a, b) => b.created_at.localeCompare(a.created_at));
  const mine = new Set(db.candidates.filter((c) => c.referred_by === me.id).map((c) => c.id));
  const referrals = db.applications.filter((a) => mine.has(a.candidate_id)).sort((a, b) => b.created_at.localeCompare(a.created_at));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Jobs</h1>
          <p className="muted">Roles we're hiring for. Know someone good? Refer them and follow where they are.</p>
        </div>
      </header>
      {done && <p className="callout-info">{done}</p>}
      <div className="stack-lg">
        <section>
          <h2 className="section-title">Open roles</h2>
          {open.length ? (
            <div className="req-list">
              {open.map((o) => {
                const loc = db.locations.find((l) => l.id === o.location_id);
                const dept = db.departments.find((d) => d.id === o.department_id);
                return (
                  <div key={o.id} className="req job">
                    <div className="req-main">
                      <strong>{o.title}</strong>
                      <span className="muted small">{[dept?.name, loc?.name, employmentTypeLabel[o.employment_type]].filter(Boolean).join(" · ")}{o.target_start ? ` · starts ${formatDate(o.target_start)}` : ""}</span>
                      <p className="job-desc">{o.description}</p>
                    </div>
                    <div className="req-side"><Button size="sm" onClick={() => { setDone(null); setReferring(o); }}>Refer someone</Button></div>
                  </div>
                );
              })}
            </div>
          ) : <p className="muted">Nothing open right now.</p>}
        </section>
        <section>
          <h2 className="section-title">My referrals</h2>
          {referrals.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th><th className="col-md">Role</th><th>Stage</th><th className="col-md">Referred</th></tr></thead>
                <tbody>
                  {referrals.map((a) => {
                    const c = db.candidates.find((x) => x.id === a.candidate_id)!;
                    const o = db.job_openings.find((x) => x.id === a.opening_id)!;
                    return (
                      <tr key={a.id}>
                        <td><span className="cell-2"><span>{candidateName(c)}</span><span className="muted col-sm-only">{o.title}</span></span></td>
                        <td className="col-md">{o.title}</td>
                        <td><StageBadge stage={a.stage} /></td>
                        <td className="col-md num">{formatDate(a.created_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">None yet. You see only the stage of the people you refer; their details stay with HR.</p>}
        </section>
      </div>
      {referring && <ReferDialog opening={referring} onClose={(name) => { setReferring(null); if (name) setDone(`Thanks. ${name} is with HR as ${STAGE_LABEL.applied.toLowerCase()}; you'll see their stage below.`); }} />}
    </div>
  );
}

function ReferDialog({ opening, onClose }: { opening: JobOpening; onClose: (name?: string) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [f, setF] = useState({ first_name: "", last_name: "", email: "", phone: "", notes: "", consent_future: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const hm = db.employees.find((e) => e.id === opening.hiring_manager_id)!;
  const save = () => {
    const e = referCandidate(me.id, opening.id, { ...f, phone: f.phone || null, notes: f.notes || null });
    if (Object.keys(e).length) setErrors(e); else onClose(`${f.first_name} ${f.last_name}`);
  };
  return (
    <Dialog title={`Refer someone for ${opening.title}`} description={`HR and ${displayName(hm)} see your note. Tell them you're referring them first.`} onClose={() => onClose()} footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={save}>Refer</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        {errors.opening_id && <p className="callout-warn span-2">{errors.opening_id}</p>}
        <Field label="First name" error={errors.first_name}>{(id, d) => <input id={id} aria-describedby={d} value={f.first_name} onChange={(e) => setF({ ...f, first_name: e.target.value })} />}</Field>
        <Field label="Last name" error={errors.last_name}>{(id, d) => <input id={id} aria-describedby={d} value={f.last_name} onChange={(e) => setF({ ...f, last_name: e.target.value })} />}</Field>
        <Field label="Email" error={errors.email}>{(id, d) => <input id={id} aria-describedby={d} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <Field label="Phone" hint="Optional.">{(id, d) => <input id={id} aria-describedby={d} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}</Field>
        <div className="span-2"><Field label="Why they'd be good" hint="Optional. How you know them, what they're strong at.">{(id, d) => <textarea id={id} aria-describedby={d} rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field></div>
        <Toggle label="They agreed to be kept on file for future openings" checked={f.consent_future} onChange={(v) => setF({ ...f, consent_future: v })} />
      </div>
    </Dialog>
  );
}
