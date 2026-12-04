"use client";

import Link from "next/link";
import { useState } from "react";
import { reviewPunch, setFaceReference, useCurrentUser, useDb } from "@/lib/store";
import { displayName, formatDate } from "@/lib/format";
import { distanceText, settingsOf } from "@/lib/geofence";
import { anyFlag, canReview, flagsOf } from "@/lib/face";
import { formatInstant } from "@/lib/time";
import type { Database, TimeRecord } from "@/lib/types";
import { Button, EmptyState, Field, Icon } from "@/components/ui";
import { ProofPhoto, RecordWhere } from "./shared";

/** Punches flagged for where they were recorded or the face check, for managers, admin and HR. */
export function PunchReviewView() {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const [tab, setTab] = useState<"open" | "reviewed">("open");
  const [note, setNote] = useState("");
  const mine = db.time_records.filter((r) => r.source === "device" && anyFlag(r) && canReview(db, me, r.employee_id));
  const rows = mine.filter((r) => (tab === "open" ? !r.review : !!r.review)).sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  const open = mine.filter((r) => !r.review).length;
  const s = settingsOf(db);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Punch review</h1>
          <p className="muted">
            Time recorded away from the office{s.face_match === "on" ? ", or with a photo that didn’t match or couldn’t be checked" : ""}. The time stands either way: mark it fine, or note the problem to follow up. To change the time itself, the person files a correction.
          </p>
        </div>
        {canManage && <div className="head-actions"><Link href="/time/punch-rules" className="btn btn-secondary btn-md"><Icon name="settings" size={18} />Punch rules</Link></div>}
      </header>
      {note && (
        <div className="toast" role="status">
          <Icon name="check" size={18} /><span>{note}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNote("")}><Icon name="x" size={16} /></button>
        </div>
      )}
      <div className="segmented-tabs rot-tabs" role="tablist" aria-label="Show">
        <button type="button" role="tab" aria-selected={tab === "open"} className={tab === "open" ? "st st-on" : "st"} onClick={() => setTab("open")}>To review<span className="num">{open}</span></button>
        <button type="button" role="tab" aria-selected={tab === "reviewed"} className={tab === "reviewed" ? "st st-on" : "st"} onClick={() => setTab("reviewed")}>Reviewed</button>
      </div>
      {rows.length === 0 ? (
        <EmptyState title={tab === "open" ? "Nothing to review" : "Nothing reviewed yet"} body={tab === "open" ? "Every punch was at the office and matched, or someone has already looked." : "Punches you mark fine or a problem show here."} />
      ) : (
        <ul className="pr-list">{rows.map((r) => <PunchCard key={r.id} db={db} r={r} meId={me.id} canSetReference={canManage && r.employee_id !== me.id} onDone={setNote} />)}</ul>
      )}
    </div>
  );
}

function PunchCard({ db, r, meId, canSetReference, onDone }: { db: Database; r: TimeRecord; meId: string; canSetReference: boolean; onDone: (t: string) => void }) {
  const e = db.employees.find((x) => x.id === r.employee_id)!;
  const site = db.locations.find((l) => l.id === e.location_id);
  const tz = db.shift_codes.find((s) => s.id === r.shift_code_id)?.timezone;
  const [problem, setProblem] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const flags = flagsOf({ ...r, review: null });
  const reviewer = r.reviewed_by ? db.employees.find((x) => x.id === r.reviewed_by) : undefined;
  const decide = (v: "ok" | "problem") => {
    const res = reviewPunch(r.id, meId, v, v === "problem" ? text : null);
    const first = Object.values(res)[0];
    if (first) return setErr(first);
    onDone(v === "ok" ? `${displayName(e)}’s ${r.kind === "clock_in" ? "time in" : "time out"} marked fine.` : `Noted as a problem for ${displayName(e)}.`);
  };
  const isReference = !!e.face_reference_path && e.face_reference_path === r.photo_path;
  return (
    <li className="panel pr-card">
      <div className="pr-photos">
        <figure><ProofPhoto path={r.photo_path} size={96} alt={`${displayName(e)}’s photo`} recordId={r.id} /><figcaption className="muted small">This punch</figcaption></figure>
        {r.face && r.face !== "off" && r.face !== "no_consent" && (
          <figure><ProofPhoto path={e.face_reference_path ?? null} size={96} alt={`${displayName(e)}’s reference photo`} referenceFor={e.id} /><figcaption className="muted small">{e.face_reference_path ? "Reference" : "No reference"}</figcaption></figure>
        )}
      </div>
      <div className="pr-body">
        <div className="row-between">
          <div>
            <h3 className="pr-name"><Link href={`/employees/${e.id}`}>{displayName(e)}</Link></h3>
            <p className="muted small">{r.kind === "clock_in" ? "Time in" : "Time out"}, {formatDate(r.work_date)} at {formatInstant(r.recorded_at, tz)} · {r.device ?? "Unknown device"}</p>
          </div>
          <div className="chips">{flags.map((f) => <span key={f} className="badge badge-on_leave">{f}</span>)}</div>
        </div>
        <dl className="pr-facts small">
          {r.distance_m != null && <><dt>Distance</dt><dd>{distanceText(r.distance_m)} from {site?.name ?? "their office"}{r.accuracy_m != null ? `, GPS within ${distanceText(r.accuracy_m)}` : ""}</dd></>}
          <dt>Where</dt><dd><RecordWhere r={r} /></dd>
          {r.face_score != null && <><dt>Face similarity</dt><dd className="num">{r.face_score.toFixed(1)}%</dd></>}
        </dl>
        {r.review ? (
          <p className="small">
            <strong>{r.review === "ok" ? "Marked fine" : "Problem"}</strong>{reviewer ? ` by ${displayName(reviewer)}` : ""}{r.reviewed_at ? `, ${formatDate(r.reviewed_at.slice(0, 10))}` : ""}{r.review_note ? `: ${r.review_note}` : "."}
          </p>
        ) : problem ? (
          <div className="stack-md">
            <Field label="What’s wrong" error={err}>{(id, d) => <textarea id={id} aria-describedby={d} rows={2} value={text} maxLength={500} onChange={(ev) => { setText(ev.target.value); setErr(""); }} placeholder="Not the person in the photo; asked them to explain." />}</Field>
            <div className="head-actions"><Button size="sm" variant="primary" onClick={() => decide("problem")}>Save problem</Button><Button size="sm" variant="ghost" onClick={() => setProblem(false)}>Cancel</Button></div>
          </div>
        ) : (
          <div className="head-actions">
            <Button size="sm" variant="primary" onClick={() => decide("ok")}>Looks fine</Button>
            <Button size="sm" onClick={() => setProblem(true)}>Note a problem</Button>
            {canSetReference && e.face_consent_at && r.photo_path && !isReference && r.face !== "mismatch" && (
              <Button size="sm" variant="ghost" onClick={() => { const why = setFaceReference(e.id, r.id); onDone(why ?? `This photo is now ${displayName(e)}’s reference.`); }}>Use as reference photo</Button>
            )}
            {err && <span className="text-danger small">{err}</span>}
          </div>
        )}
      </div>
    </li>
  );
}
