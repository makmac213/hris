"use client";

import { useEffect, useState } from "react";
import { acknowledgeAnnouncement, markAnnouncementsRead, saveAnnouncement, today, useCurrentUser, useDb } from "@/lib/store";
import { allAnnouncements, announcementState, audienceLabel, feedFor, receiptOf, receiptSummary, type AnnouncementInput, type AnnouncementState } from "@/lib/announcements";
import { displayName, formatDate } from "@/lib/format";
import type { Announcement } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, PersonCell } from "@/components/ui";
import { Toggle } from "@/features/payroll/SettingsDialog";

const nowIso = () => `${today()}${new Date().toISOString().slice(10)}`;
const STATE: Record<AnnouncementState, [string, string]> = { draft: ["Draft", "badge-offboarded"], scheduled: ["Scheduled", "badge-onboarding"], live: ["Live", "badge-active"], expired: ["Expired", "badge-offboarded"] };

/** Everyone: the announcements for me. Admin and HR also post them and see who read them. */
export function AnnouncementsView() {
  const db = useDb();
  const { canManage } = useCurrentUser();
  const [view, setView] = useState<"feed" | "manage">("feed");
  const [editing, setEditing] = useState<Announcement | "new" | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Announcements</h1>
          <p className="muted">{canManage ? "News and policy changes for everyone, or for chosen branches, departments and client teams." : "News and policy changes from the company."}</p>
        </div>
        {canManage && <Button variant="primary" icon="plus" onClick={() => { setDone(null); setEditing("new"); }}>New announcement</Button>}
      </header>
      {done && <p className="callout-info section">{done}</p>}
      {canManage && (
        <div className="segmented-tabs case-tabs" role="tablist" aria-label="Announcements">
          <button type="button" role="tab" aria-selected={view === "feed"} className={view === "feed" ? "st st-on" : "st"} onClick={() => setView("feed")}>For me</button>
          <button type="button" role="tab" aria-selected={view === "manage"} className={view === "manage" ? "st st-on" : "st"} onClick={() => setView("manage")}>All <span className="num">{db.announcements.length}</span></button>
        </div>
      )}
      {view === "feed" ? <Feed /> : <Manage onEdit={(a) => { setDone(null); setEditing(a); }} />}
      {editing && <AnnouncementDialog a={editing === "new" ? null : editing} onClose={(m) => { setEditing(null); if (m) setDone(m); }} />}
    </div>
  );
}

function Feed() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const feed = feedFor(db, me, nowIso());
  const unread = feed.filter((a) => !receiptOf(db, a, me.id)).map((a) => a.id);
  // What was unread when the page opened stays marked "New" until they leave.
  const [fresh] = useState(() => new Set(unread));
  useEffect(() => { if (unread.length) markAnnouncementsRead(me.id, unread); }, [me.id, unread.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!feed.length) return <EmptyState title="Nothing yet" body="Announcements from the company show up here." />;
  return (
    <div className="stack-lg">
      {feed.map((a) => {
        const r = receiptOf(db, a, me.id);
        const by = db.employees.find((e) => e.id === a.created_by);
        return (
          <article key={a.id} className="panel ann">
            <div className="ann-head">
              <h2>{a.title}</h2>
              <div className="ann-tags">{a.pinned && <span className="badge badge-onboarding">Pinned</span>}{fresh.has(a.id) && <span className="badge badge-active">New</span>}</div>
            </div>
            <p className="muted small">{formatDate(a.publish_at.slice(0, 10))}{by ? ` · ${displayName(by)}` : ""} · {audienceLabel(db, a.audience)}{a.expires_on ? ` · until ${formatDate(a.expires_on)}` : ""}</p>
            <p className="prewrap ann-body">{a.body}</p>
            {a.requires_ack && (
              <div className="ann-ack">
                {r?.acknowledged_at ? <span className="muted small">You acknowledged this on {formatDate(r.acknowledged_at.slice(0, 10))}.</span>
                  : <><span className="small">Please confirm you've read this.</span><Button size="sm" variant="primary" onClick={() => acknowledgeAnnouncement(me.id, a.id)}>Acknowledge</Button></>}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function Manage({ onEdit }: { onEdit: (a: Announcement) => void }) {
  const db = useDb();
  const [who, setWho] = useState<Announcement | null>(null);
  const rows = allAnnouncements(db);
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Announcement</th><th>For</th><th>Published</th><th>State</th><th className="num r">Read</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {rows.map((a) => {
            const st = announcementState(a, nowIso());
            const s = receiptSummary(db, a);
            return (
              <tr key={a.id}>
                <td>{a.title}{(a.pinned || a.requires_ack) && <span className="cell-sub">{[a.pinned && "Pinned", a.requires_ack && "Asks to acknowledge"].filter(Boolean).join(" · ")}</span>}</td>
                <td>{audienceLabel(db, a.audience)}</td>
                <td className="num">{a.draft ? "" : formatDate(a.publish_at.slice(0, 10))}</td>
                <td><span className={`badge ${STATE[st][1]}`}>{STATE[st][0]}</span></td>
                <td className="num r">{st === "live" || st === "expired" ? <button type="button" className="link" onClick={() => setWho(a)}>{s.read.length} of {s.audience.length}{a.requires_ack ? `, ${s.acked.length} acknowledged` : ""}</button> : ""}</td>
                <td className="r"><Button size="sm" variant="ghost" onClick={() => onEdit(a)}>Edit</Button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {who && <ReceiptsDialog a={who} onClose={() => setWho(null)} />}
    </div>
  );
}

function ReceiptsDialog({ a, onClose }: { a: Announcement; onClose: () => void }) {
  const db = useDb();
  const s = receiptSummary(db, a);
  const waiting = a.requires_ack ? s.notAcked : s.notRead;
  return (
    <Dialog title={a.title} description={`${s.read.length} of ${s.audience.length} read${a.requires_ack ? `, ${s.acked.length} acknowledged` : ""}.`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <h3 className="section-title">{a.requires_ack ? "Haven't acknowledged" : "Haven't read"} ({waiting.length})</h3>
      {waiting.length ? <div className="req-list scroll-list">{waiting.map((e) => <div key={e.id} className="req"><PersonCell person={e} sub={`${e.job_title}${receiptOf(db, a, e.id) ? " · read it" : ""}`} /></div>)}</div> : <p className="muted">Everyone has.</p>}
    </Dialog>
  );
}

function AnnouncementDialog({ a, onClose }: { a: Announcement | null; onClose: (msg?: string) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [f, setF] = useState<AnnouncementInput>(a ? { ...a, publish_at: a.publish_at } : { title: "", body: "", audience: { location_ids: [], department_ids: [], client_ids: [] }, pinned: false, requires_ack: false, publish_at: null, expires_on: null, draft: false });
  const [later, setLater] = useState(!!a && a.publish_at > nowIso());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const toggle = (k: keyof AnnouncementInput["audience"], id: string) => setF({ ...f, audience: { ...f.audience, [k]: f.audience[k].includes(id) ? f.audience[k].filter((x) => x !== id) : [...f.audience[k], id] } });
  const save = (draft: boolean) => {
    const input = { ...f, draft, publish_at: later && f.publish_at ? f.publish_at : a && !a.draft ? a.publish_at : null, id: a?.id };
    const r = saveAnnouncement(me.id, input);
    if (Object.keys(r).length) setErrors(r);
    else onClose(draft ? "Saved as a draft." : later ? `Scheduled for ${formatDate(input.publish_at!.slice(0, 10))}.` : a ? "Saved." : "Posted.");
  };
  const chips = (k: keyof AnnouncementInput["audience"], items: { id: string; name: string }[], legend: string) => (
    <fieldset className="span-2 chip-field">
      <legend className="small">{legend}</legend>
      <div className="chips">{items.map((x) => <button key={x.id} type="button" className={`chip ${f.audience[k].includes(x.id) ? "chip-on" : ""}`} aria-pressed={f.audience[k].includes(x.id)} onClick={() => toggle(k, x.id)}>{x.name}</button>)}</div>
    </fieldset>
  );
  return (
    <Dialog wide title={a ? "Edit announcement" : "New announcement"} onClose={() => onClose()}
      footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button>{(!a || a.draft) && <Button onClick={() => save(true)}>Save draft</Button>}<Button variant="primary" onClick={() => save(false)}>{a && !a.draft ? "Save" : later ? "Schedule" : "Post"}</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <div className="span-2"><Field label="Title" error={errors.title}>{(id, d) => <input id={id} aria-describedby={d} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field></div>
        <div className="span-2"><Field label="Text" error={errors.body_text}>{(id, d) => <textarea id={id} aria-describedby={d} rows={6} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />}</Field></div>
        <p className="span-2 small muted">For: {audienceLabel(db, f.audience)}. Leave everything off for everyone; within a row, any of the chosen; across rows, all of them.</p>
        {chips("location_ids", db.locations, "Branches")}
        {chips("department_ids", db.departments, "Departments")}
        {chips("client_ids", db.clients.filter((c) => !c.archived_at), "Client teams")}
        {errors.audience && <p className="span-2 small text-danger">{errors.audience}</p>}
        <Toggle label="Pin it to the top" checked={!!f.pinned} onChange={(v) => setF({ ...f, pinned: v })} />
        <Toggle label="Ask people to acknowledge it" checked={!!f.requires_ack} onChange={(v) => setF({ ...f, requires_ack: v })} hint="For policy changes and memos people must confirm they've read." />
        {(!a || a.draft || a.publish_at > nowIso()) && <Toggle label="Publish later" checked={later} onChange={(v) => { setLater(v); if (v && !f.publish_at) setF({ ...f, publish_at: `${today()}T09:00:00+08:00` }); }} />}
        {later && <Field label="Publish on" error={errors.publish_at}>{(id, d) => <input id={id} aria-describedby={d} type="date" min={today()} value={(f.publish_at ?? "").slice(0, 10)} onChange={(e) => setF({ ...f, publish_at: `${e.target.value}T09:00:00+08:00` })} />}</Field>}
        <Field label="Expires on" hint="Optional. It leaves the feed after this day." error={errors.expires_on}>{(id, d) => <input id={id} aria-describedby={d} type="date" min={today()} value={f.expires_on ?? ""} onChange={(e) => setF({ ...f, expires_on: e.target.value || null })} />}</Field>
      </div>
    </Dialog>
  );
}
