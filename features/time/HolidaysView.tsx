"use client";

import Link from "next/link";
import { useState } from "react";
import { addHoliday, removeHoliday, today, updateHoliday, useCurrentUser, useDb } from "@/lib/store";
import { formatDate } from "@/lib/format";
import { HOLIDAY_KINDS, isNationwide, kindLabel, removeError, whereText, type HolidayInput } from "@/lib/holidays";
import type { Database, Holiday } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, FilterSelect, Icon, RowMenu } from "@/components/ui";

const weekday = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-PH", { weekday: "short", timeZone: "UTC" });

/** The holiday calendar: nationwide holidays from the proclamation, and local ones for some branches. */
export function HolidaysView() {
  const db = useDb();
  const { canManage } = useCurrentUser();
  const years = [...new Set([today().slice(0, 4), ...db.holidays.map((h) => h.date.slice(0, 4))])].sort();
  const [year, setYear] = useState(today().slice(0, 4));
  const [branch, setBranch] = useState("");
  const [dialog, setDialog] = useState<Holiday | "new" | null>(null);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);

  const rows = db.holidays
    .filter((h) => h.date.startsWith(year) && (!branch || isNationwide(h) || h.location_ids!.includes(branch)))
    .sort((a, b) => a.date.localeCompare(b.date));
  const local = rows.filter((h) => !isNationwide(h)).length;
  const t = today();

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Holidays</h1>
          <p className="muted">Nationwide holidays apply to everyone. A local holiday, declared for a city or province, applies only to the branches you pick: their people get the day off and the holiday rates. Payroll, leave days and the schedule all follow it.</p>
        </div>
        {canManage && <div className="head-actions"><Button variant="primary" icon="plus" onClick={() => setDialog("new")}>Add holiday</Button></div>}
      </header>
      {note && (
        <div className={`toast toast-${note.tone}`} role="status">
          <Icon name={note.tone === "ok" ? "check" : "alert"} size={18} /><span>{note.text}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNote(null)}><Icon name="x" size={16} /></button>
        </div>
      )}
      <div className="filters">
        <div className="segmented-tabs" role="tablist" aria-label="Year">
          {years.map((y) => <button key={y} type="button" role="tab" aria-selected={y === year} className={y === year ? "st st-on" : "st"} onClick={() => setYear(y)}>{y}</button>)}
        </div>
        {db.locations.length > 1 && <FilterSelect label="Branch" value={branch} onChange={setBranch} allLabel="All branches" options={db.locations.map((l) => ({ value: l.id, label: l.name }))} />}
        <span className="muted small">{rows.length} {rows.length === 1 ? "holiday" : "holidays"}{local ? `, ${local} local` : ""}</span>
      </div>
      {rows.length === 0 ? (
        <EmptyState title={`No holidays for ${year} yet`} body="Add them from the President's proclamation for the year, and any local ones your branches observe." action={canManage ? <Button icon="plus" onClick={() => setDialog("new")}>Add holiday</Button> : undefined} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Holiday</th>
                <th className="col-md">Kind</th>
                <th className="col-lg">Declared by</th>
                <th>Where</th>
                {canManage && <th><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((h) => (
                <tr key={h.id} className={h.date < t ? "row-past" : ""}>
                  <td className="nowrap num">{formatDate(h.date)} <span className="muted">{weekday(h.date)}</span></td>
                  <td>{h.name}</td>
                  <td className="col-md nowrap">{kindLabel(h.kind)}</td>
                  <td className="col-lg muted small">{h.legal_basis ?? ""}</td>
                  <td>{isNationwide(h) ? <span className="muted">Nationwide</span> : <span className="badge badge-onboarding">{whereText(db, h)}</span>}</td>
                  {canManage && (
                    <td className="actions-cell">
                      <RowMenu label={`Actions for ${h.name}`} items={[
                        { label: "Edit", run: () => setDialog(h) },
                        { label: "Remove", run: () => {
                          const why = removeHoliday(h.id);
                          setNote(why ? { tone: "warn", text: why } : { tone: "ok", text: `${h.name} removed.` });
                        } },
                      ]} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small detail-note">Hours worked are paid by the calendar date they fall on. Holidays in a finalized payroll period can’t change. See also <Link href="/schedule">the schedule</Link>.</p>
      {dialog && <HolidayDialog db={db} holiday={dialog === "new" ? null : dialog} onClose={() => setDialog(null)} onDone={(text) => { setDialog(null); setNote({ tone: "ok", text }); }} />}
    </div>
  );
}

function HolidayDialog({ db, holiday, onClose, onDone }: { db: Database; holiday: Holiday | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [f, setF] = useState<HolidayInput>({ date: holiday?.date ?? "", name: holiday?.name ?? "", kind: holiday?.kind ?? "special_non_working", location_ids: holiday?.location_ids ?? null, legal_basis: holiday?.legal_basis ?? "" });
  const [scope, setScope] = useState<"all" | "some">(holiday && !isNationwide(holiday) ? "some" : "all");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const locked = holiday ? removeError(db, holiday) : null;
  const set = <K extends keyof HolidayInput>(k: K, v: HolidayInput[K]) => { setF((p) => ({ ...p, [k]: v })); setErrors({}); };
  const picked = f.location_ids ?? [];
  const save = () => {
    const x = { ...f, location_ids: scope === "all" ? null : picked };
    if (scope === "some" && !picked.length) return setErrors({ location_ids: "Pick the branches that observe it." });
    const e = holiday ? updateHoliday(holiday.id, x) : addHoliday(x);
    if (Object.keys(e).length) return setErrors(e);
    onDone(`${x.name.trim()} ${holiday ? "saved" : "added"}${scope === "some" ? ` for ${whereText(db, x)}` : ", nationwide"}.`);
  };
  return (
    <Dialog title={holiday ? `Edit ${holiday.name}` : "Add holiday"} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!!locked} onClick={save}>{holiday ? "Save" : "Add holiday"}</Button></>}>
      {locked && <p className="text-warn small">{locked}</p>}
      <div className="form-grid">
        <Field label="Date" error={errors.date}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.date} onChange={(e) => set("date", e.target.value)} />}</Field>
        <Field label="Name" error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} value={f.name} maxLength={120} onChange={(e) => set("name", e.target.value)} placeholder="Cebu City Charter Day" />}</Field>
        <Field label="Kind" hint={HOLIDAY_KINDS.find((k) => k.value === f.kind)?.hint} error={errors.kind}>
          {(id, d) => (
            <select id={id} aria-describedby={d} value={f.kind} onChange={(e) => set("kind", e.target.value as HolidayInput["kind"])}>
              {HOLIDAY_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          )}
        </Field>
        <Field label="Declared by" hint="The proclamation or ordinance, so payroll can be traced to it." error={errors.legal_basis}>{(id, d) => <input id={id} aria-describedby={d} value={f.legal_basis ?? ""} maxLength={200} onChange={(e) => set("legal_basis", e.target.value)} placeholder="Proclamation No. 1427" />}</Field>
        <fieldset className="span-2 chip-field">
          <legend>Where</legend>
          <div className="chips" role="radiogroup" aria-label="Where">
            <button type="button" role="radio" aria-checked={scope === "all"} className={`chip ${scope === "all" ? "chip-on" : ""}`} onClick={() => { setScope("all"); setErrors({}); }}>Nationwide</button>
            <button type="button" role="radio" aria-checked={scope === "some"} className={`chip ${scope === "some" ? "chip-on" : ""}`} onClick={() => { setScope("some"); setErrors({}); }}>Some branches only</button>
          </div>
          {scope === "some" && (
            <div className="chips" role="group" aria-label="Branches">
              {db.locations.map((l) => {
                const on = picked.includes(l.id);
                return <button key={l.id} type="button" aria-pressed={on} className={`chip ${on ? "chip-on" : ""}`} onClick={() => set("location_ids", on ? picked.filter((x) => x !== l.id) : [...picked, l.id])}>{l.name}</button>;
              })}
            </div>
          )}
          {errors.location_ids && <p className="text-danger small">{errors.location_ids}</p>}
        </fieldset>
      </div>
    </Dialog>
  );
}
