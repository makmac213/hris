"use client";

import Link from "next/link";
import { useState } from "react";
import { purgeTimePhotos, setOfficeSite, setPunchAnywhere, today, updateTimekeeping, useCurrentUser, useDb } from "@/lib/store";
import { PHOTO_RETENTION, photoRetentionDays, photosToPurge } from "@/lib/privacy";
import { displayName } from "@/lib/format";
import { ACCURACY_LIMITS, RADIUS_LIMITS, hasSite, settingsOf } from "@/lib/geofence";
import type { Location, TimekeepingSettings } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, Icon } from "@/components/ui";
import { formatCoords, mapsUrl } from "./shared";

const GEO_MODES: { value: TimekeepingSettings["geofence_mode"]; label: string; hint: string }[] = [
  { value: "off", label: "Don’t check", hint: "Location is recorded with every punch, but not compared with the office." },
  { value: "flag", label: "Flag for review", hint: "Punches away from the office are recorded and listed for the manager or HR to check." },
  { value: "block", label: "Refuse outside", hint: "Punches clearly away from the office are refused; the person files a correction. A weak GPS fix is flagged, never refused." },
];

/** Where and how time can be recorded: the office geofence and face matching. Admin and HR. */
export function PunchRulesView() {
  const db = useDb();
  const { canManage, employee: me } = useCurrentUser();
  const s = settingsOf(db);
  const [retention, setRetention] = useState(String(photoRetentionDays(db)));
  const [radius, setRadius] = useState(String(s.default_radius_m));
  const [accuracy, setAccuracy] = useState(String(s.max_accuracy_m));
  const [threshold, setThreshold] = useState(String(s.face_threshold));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [site, setSite] = useState<Location | null>(null);
  if (!canManage) return <div className="page"><EmptyState title="Only admins and HR set punch rules" body="Your time is on the My time page." action={<Link href="/my-time" className="btn btn-secondary btn-md">Go to My time</Link>} /></div>;

  const saveNumbers = () => {
    const r = Number(radius), a = Number(accuracy), t = Number(threshold);
    const e: Record<string, string> = {};
    if (!Number.isInteger(r) || r < RADIUS_LIMITS.min || r > RADIUS_LIMITS.max) e.radius = `A whole number of metres from ${RADIUS_LIMITS.min} to ${RADIUS_LIMITS.max}.`;
    if (!Number.isInteger(a) || a < ACCURACY_LIMITS.min || a > ACCURACY_LIMITS.max) e.accuracy = `A whole number of metres from ${ACCURACY_LIMITS.min} to ${ACCURACY_LIMITS.max}.`;
    if (!Number.isFinite(t) || t < 50 || t > 99.9) e.threshold = "From 50 to 99.9.";
    const keep = Number(retention);
    if (!Number.isInteger(keep) || keep < PHOTO_RETENTION.min || keep > PHOTO_RETENTION.max) e.retention = `A whole number of days from ${PHOTO_RETENTION.min} to ${PHOTO_RETENTION.max.toLocaleString("en-US")}.`;
    setErrs(e);
    if (Object.keys(e).length) return;
    updateTimekeeping({ default_radius_m: r, max_accuracy_m: a, face_threshold: t, photo_retention_days: keep });
    setNote("Punch rules saved. They apply to punches from now on.");
  };
  const physical = db.locations.filter((l) => !l.is_remote);
  const missing = physical.filter((l) => !hasSite(l)).length;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="crumbs"><Link href="/time/review">Punch review</Link></p>
          <h1>Punch rules</h1>
          <p className="muted">Every punch already carries a live photo and GPS. These rules decide what is checked, and what happens when a check fails.</p>
        </div>
      </header>
      {note && (
        <div className="toast" role="status">
          <Icon name="check" size={18} /><span>{note}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNote("")}><Icon name="x" size={16} /></button>
        </div>
      )}

      <section className="section">
        <h2>Office geofence</h2>
        <fieldset className="chip-field">
          <legend>Punches away from the office</legend>
          <div className="chips" role="radiogroup" aria-label="Punches away from the office">
            {GEO_MODES.map((m) => <button key={m.value} type="button" role="radio" aria-checked={s.geofence_mode === m.value} className={`chip ${s.geofence_mode === m.value ? "chip-on" : ""}`} onClick={() => { updateTimekeeping({ geofence_mode: m.value }); setNote(`${m.label}: saved.`); }}>{m.label}</button>)}
          </div>
          <p className="muted small">{GEO_MODES.find((m) => m.value === s.geofence_mode)?.hint} People marked as working anywhere, and remote branches, are never checked.</p>
        </fieldset>
        <div className="form-grid detail-note">
          <Field label="Default radius (metres)" hint="How far from the office a punch still counts as there, for branches without their own radius. 150 covers most buildings and their entrances." error={errs.radius}>{(id, d) => <input id={id} aria-describedby={d} inputMode="numeric" value={radius} onChange={(e) => setRadius(e.target.value)} />}</Field>
          <Field label="Weakest GPS to judge by (metres)" hint="A fix less accurate than this can’t place anyone, so the punch is flagged for review instead of judged." error={errs.accuracy}>{(id, d) => <input id={id} aria-describedby={d} inputMode="numeric" value={accuracy} onChange={(e) => setAccuracy(e.target.value)} />}</Field>
        </div>

        <h3 className="section-title detail-note">Offices {missing > 0 && <span className="text-warn small">· {missing} without a position, so punches there aren’t checked</span>}</h3>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Branch</th><th>Position</th><th className="num">Radius</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {db.locations.map((l) => (
                <tr key={l.id}>
                  <td>{l.name}{l.city ? <span className="muted"> · {l.city}</span> : null}</td>
                  <td>{l.is_remote ? <span className="muted">Remote, not checked</span> : hasSite(l) ? <a className="link num" href={mapsUrl(l.latitude, l.longitude)} target="_blank" rel="noreferrer">{formatCoords(l.latitude, l.longitude)}</a> : <span className="text-warn">Not set</span>}</td>
                  <td className="num">{l.is_remote ? "" : `${l.geofence_radius_m ?? s.default_radius_m} m${l.geofence_radius_m == null ? " (default)" : ""}`}</td>
                  <td className="actions-cell">{!l.is_remote && <Button size="sm" onClick={() => setSite(l)}>{hasSite(l) ? "Edit" : "Set position"}</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="section-title detail-note">Working anywhere</h3>
        <p className="muted small">Field staff, client-site work or work from home. Their punches still carry GPS, but aren’t checked against the office.</p>
        <Anywhere />
      </section>

      <section className="section">
        <h2>Face matching</h2>
        <p className="muted small">When on, each punch photo is compared with the person’s reference photo by a face matcher, and the ones that don’t match, or couldn’t be compared, are listed for review. A punch is never refused for its face. Only people who agree on their My time page are checked: a face is personal data under the Data Privacy Act, so say why you use it in your privacy notice. The matcher is set up on the server; until it is, every photo is listed for a person to compare.</p>
        <div className="chips" role="radiogroup" aria-label="Face matching">
          {(["off", "on"] as const).map((v) => <button key={v} type="button" role="radio" aria-checked={s.face_match === v} className={`chip ${s.face_match === v ? "chip-on" : ""}`} onClick={() => { updateTimekeeping({ face_match: v }); setNote(v === "on" ? "Face matching is on for people who agree to it." : "Face matching is off. Reference photos are kept until people withdraw."); }}>{v === "on" ? "On" : "Off"}</button>)}
        </div>
        {s.face_match === "on" && (
          <div className="form-grid detail-note">
            <Field label="Same person at (similarity %)" hint="90 is a common starting point. Higher flags more photos; lower lets more through." error={errs.threshold}>{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />}</Field>
            <p className="muted small">{db.employees.filter((e) => e.status !== "offboarded" && e.face_consent_at).length} people agreed; {db.employees.filter((e) => e.status !== "offboarded" && e.face_consent_at && e.face_reference_path).length} have a reference photo. Pick one from <Link href="/time/review">Punch review</Link>.</p>
          </div>
        )}
      </section>
      <section className="section">
        <h2>Keeping punch photos</h2>
        <p className="muted small">The Data Privacy Act says personal data is kept only as long as it’s needed. A punch photo is needed to settle a dispute about who recorded the time, so it’s deleted after this many days. The time, the position and any flags stay with the record for payroll. Kept longer: reference photos for face matching, flagged punches not yet reviewed, and days with a correction still pending. People see this period in the <Link href="/privacy">privacy notice</Link>.</p>
        <div className="form-grid detail-note">
          <Field label="Delete punch photos after (days)" hint={`From ${PHOTO_RETENTION.min} to ${PHOTO_RETENTION.max.toLocaleString("en-US")}. ${PHOTO_RETENTION.default} covers a few pay periods and most disputes.`} error={errs.retention}>{(id, d) => <input id={id} aria-describedby={d} inputMode="numeric" value={retention} onChange={(e) => setRetention(e.target.value)} />}</Field>
          <PurgeNow actorId={me.id} due={photosToPurge(db, today()).length} onDone={setNote} />
        </div>
      </section>
      <div className="head-actions detail-note"><Button variant="primary" onClick={saveNumbers}>Save changes</Button></div>
      {site && <SiteDialog site={site} defaultRadius={s.default_radius_m} onClose={() => setSite(null)} onDone={(t) => { setSite(null); setNote(t); }} />}
    </div>
  );
}

function SiteDialog({ site, defaultRadius, onClose, onDone }: { site: Location; defaultRadius: number; onClose: () => void; onDone: (t: string) => void }) {
  const [lat, setLat] = useState(site.latitude != null ? String(site.latitude) : "");
  const [lng, setLng] = useState(site.longitude != null ? String(site.longitude) : "");
  const [radius, setRadius] = useState(site.geofence_radius_m != null ? String(site.geofence_radius_m) : "");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [locating, setLocating] = useState(false);
  const here = () => {
    if (!navigator.geolocation) return setErrs({ lat: "This browser can’t share location." });
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setLat(p.coords.latitude.toFixed(6)); setLng(p.coords.longitude.toFixed(6)); setLocating(false); },
      () => { setErrs({ lat: "Couldn’t get this device’s location. Type it in instead." }); setLocating(false); },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };
  const save = () => {
    const e: Record<string, string> = {};
    const la = lat.trim() === "" ? null : Number(lat), lo = lng.trim() === "" ? null : Number(lng), r = radius.trim() === "" ? null : Number(radius);
    if (la !== null && (!Number.isFinite(la) || la < -90 || la > 90)) e.lat = "From -90 to 90.";
    if (lo !== null && (!Number.isFinite(lo) || lo < -180 || lo > 180)) e.lng = "From -180 to 180.";
    if ((la === null) !== (lo === null)) e.lat = "Give both, or clear both.";
    if (r !== null && (!Number.isInteger(r) || r < RADIUS_LIMITS.min || r > RADIUS_LIMITS.max)) e.radius = `A whole number from ${RADIUS_LIMITS.min} to ${RADIUS_LIMITS.max}, or empty for the default.`;
    setErrs(e);
    if (Object.keys(e).length) return;
    setOfficeSite(site.id, { latitude: la, longitude: lo, geofence_radius_m: r });
    onDone(la === null ? `${site.name}: position cleared, so punches there aren’t checked.` : `${site.name} office saved.`);
  };
  return (
    <Dialog title={`${site.name} office`} description="Stand at the entrance and use this device’s location, or copy the coordinates from a map (right-click the spot in most map apps)." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <Field label="Latitude" error={errs.lat}>{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="14.5547" />}</Field>
        <Field label="Longitude" error={errs.lng}>{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="121.0244" />}</Field>
        <Field label="Radius (metres)" hint={`Empty uses the default, ${defaultRadius} m.`} error={errs.radius}>{(id, d) => <input id={id} aria-describedby={d} inputMode="numeric" value={radius} onChange={(e) => setRadius(e.target.value)} />}</Field>
        <div className="field-end"><Button icon="pin" onClick={here} disabled={locating}>{locating ? "Locating…" : "Use this device’s location"}</Button></div>
      </div>
    </Dialog>
  );
}

function PurgeNow({ actorId, due, onDone }: { actorId: string; due: number; onDone: (t: string) => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="stack-md">
      <p className="muted small">{due === 0 ? "No photos are past the period now." : `${due} ${due === 1 ? "photo is" : "photos are"} past the period.`} Delete them at least once a month, or have a scheduled job call the API to do it.</p>
      <Button style={{ alignSelf: "flex-start" }} disabled={due === 0} onClick={() => setConfirm(true)}>Delete old photos now</Button>
      {confirm && (
        <Dialog title={`Delete ${due} punch ${due === 1 ? "photo" : "photos"}?`} description="This can’t be undone. The time, position and flags stay on each record." onClose={() => setConfirm(false)}
          footer={<><Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button><Button variant="primary" onClick={() => { const n = purgeTimePhotos(actorId); setConfirm(false); onDone(`${n} punch ${n === 1 ? "photo" : "photos"} deleted.`); }}>Delete</Button></>}>
          <p className="muted small">Reference photos, unreviewed flagged punches and days with a pending correction are kept.</p>
        </Dialog>
      )}
    </div>
  );
}

function Anywhere() {
  const db = useDb();
  const [pick, setPick] = useState("");
  const people = db.employees.filter((e) => e.status !== "offboarded");
  const on = people.filter((e) => e.punch_anywhere).sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const off = people.filter((e) => !e.punch_anywhere && e.shift_code_id).sort((a, b) => displayName(a).localeCompare(displayName(b)));
  return (
    <div className="stack-md">
      {on.length > 0 && (
        <ul className="chips" aria-label="People who can record time anywhere">
          {on.map((e) => <li key={e.id}><button type="button" className="chip" aria-label={`Check ${displayName(e)} against the office again`} onClick={() => setPunchAnywhere(e.id, false)}>{displayName(e)} <Icon name="x" size={12} /></button></li>)}
        </ul>
      )}
      <div className="inline-form">
        <label className="filter">
          <span className="sr-only">Person</span>
          <select value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Add a person…</option>
            {off.map((e) => <option key={e.id} value={e.id}>{displayName(e)} · {e.job_title}</option>)}
          </select>
          <Icon name="chevronDown" size={16} />
        </label>
        <Button size="sm" disabled={!pick} onClick={() => { setPunchAnywhere(pick, true); setPick(""); }}>Allow anywhere</Button>
      </div>
    </div>
  );
}
