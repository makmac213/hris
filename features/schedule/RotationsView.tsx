"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { addShiftPattern, applyShiftPattern, setRestDays, today, updateShiftPattern, useCurrentUser, useDb } from "@/lib/store";
import { addDays, displayName, formatDate, formatShortDate } from "@/lib/format";
import { PATTERN_MAX_DAYS, cycleIndex, patternSummary, planPattern, skippedByReason } from "@/lib/patterns";
import { WEEKDAY_NAMES, WEEK_ORDER, restDaysOf, restDaysText, scheduleWindow, scheduledPeople } from "@/lib/schedule";
import type { Database, ShiftPattern } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, FilterSelect, Icon, PersonCell, RowMenu, SearchInput } from "@/components/ui";

const codeOf = (db: Database, id: string | null) => (id ? db.shift_codes.find((s) => s.id === id)?.code ?? "?" : "Off");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Rotations operations applies to teams, and each person's default rest days. */
export function RotationsView() {
  const db = useDb();
  const { canSchedule } = useCurrentUser();
  const [tab, setTab] = useState<"rotations" | "rest">("rotations");
  const [note, setNote] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);

  if (!canSchedule) {
    return <div className="page"><EmptyState title="Rotations are for operations" body="Operations, admin and HR set rotations and rest days. Your shifts are on the My time page." action={<Link href="/my-time" className="btn btn-secondary btn-md">Go to My time</Link>} /></div>;
  }
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="crumbs"><Link href="/schedule">Schedule</Link></p>
          <h1>Rotations and rest days</h1>
          <p className="muted">A rotation repeats a cycle of shifts and rest days. Applying one schedules the days for the people you pick. Days nobody scheduled follow each person’s default shift and rest days.</p>
        </div>
      </header>
      {note && (
        <div className={`toast toast-${note.tone}`} role="status">
          <Icon name={note.tone === "ok" ? "check" : "alert"} size={18} /><span>{note.text}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNote(null)}><Icon name="x" size={16} /></button>
        </div>
      )}
      <div className="segmented-tabs rot-tabs" role="tablist" aria-label="Show">
        <button type="button" role="tab" aria-selected={tab === "rotations"} className={tab === "rotations" ? "st st-on" : "st"} onClick={() => setTab("rotations")}>Rotations</button>
        <button type="button" role="tab" aria-selected={tab === "rest"} className={tab === "rest" ? "st st-on" : "st"} onClick={() => setTab("rest")}>Default rest days</button>
      </div>
      {tab === "rotations" ? <Rotations db={db} onNote={setNote} /> : <RestDays db={db} onNote={setNote} />}
    </div>
  );
}

// ---- Rotations ----------------------------------------------------------------------------

function Strip({ db, p }: { db: Database; p: Pick<ShiftPattern, "days"> }) {
  return (
    <ol className="rot-strip" aria-label="Days of the cycle">
      {p.days.map((d, i) => <li key={i} className={d ? "rot-day rot-work" : "rot-day rot-off"} title={`Day ${i + 1}: ${d ? codeOf(db, d) : "rest day"}`}>{d ? codeOf(db, d).replace(/^PH-/, "") : "Off"}</li>)}
    </ol>
  );
}

function Rotations({ db, onNote }: { db: Database; onNote: (n: { text: string; tone: "ok" | "warn" }) => void }) {
  const [edit, setEdit] = useState<ShiftPattern | "new" | null>(null);
  const [apply, setApply] = useState<ShiftPattern | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const rows = db.shift_patterns.filter((p) => showArchived || !p.archived_at).sort((a, b) => Number(!!a.archived_at) - Number(!!b.archived_at) || a.name.localeCompare(b.name));
  const archived = db.shift_patterns.filter((p) => p.archived_at).length;
  return (
    <section className="section">
      <div className="section-head">
        <h2>Rotations <span className="count">{db.shift_patterns.filter((p) => !p.archived_at).length}</span></h2>
        <Button variant="primary" icon="plus" onClick={() => setEdit("new")}>Add rotation</Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState title="No rotations yet" body="Add one, such as five mornings and two days off, then apply it to a team for the next few weeks." action={<Button icon="plus" onClick={() => setEdit("new")}>Add rotation</Button>} />
      ) : (
        <ul className="rot-list">
          {rows.map((p) => {
            const s = patternSummary(p);
            return (
              <li key={p.id} className={`panel rot-card ${p.archived_at ? "row-archived" : ""}`}>
                <div className="row-between">
                  <div>
                    <h3 className="rot-name">{p.name} {p.archived_at && <span className="badge badge-offboarded">Archived</span>}</h3>
                    <p className="muted small">{plural(s.length, "day")} before it repeats: {plural(s.work, "workday")}, {plural(s.rest, "rest day")}.{s.longest > 6 && <span className="text-warn"> Has {s.longest} workdays in a row.</span>}</p>
                  </div>
                  <div className="head-actions">
                    {!p.archived_at && <Button size="sm" onClick={() => setApply(p)}>Apply to people</Button>}
                    <RowMenu label={`More actions for ${p.name}`} items={[
                      ...(!p.archived_at ? [{ label: "Edit", run: () => setEdit(p) }] : []),
                      { label: p.archived_at ? "Restore" : "Archive", run: () => {
                        const e = updateShiftPattern(p.id, { archived: !p.archived_at });
                        const first = Object.values(e)[0];
                        onNote(first ? { tone: "warn", text: first } : { tone: "ok", text: p.archived_at ? `${p.name} restored.` : `${p.name} archived. Days it already scheduled stay as they are.` });
                      } },
                    ]} />
                  </div>
                </div>
                <Strip db={db} p={p} />
              </li>
            );
          })}
        </ul>
      )}
      {archived > 0 && <button type="button" className="link archived-toggle" onClick={() => setShowArchived(!showArchived)}>{showArchived ? "Hide archived rotations" : `Show ${plural(archived, "archived rotation")}`}</button>}
      {edit && <PatternDialog db={db} pattern={edit === "new" ? null : edit} onClose={() => setEdit(null)} onDone={(t) => { setEdit(null); onNote({ tone: "ok", text: t }); }} />}
      {apply && <ApplyDialog db={db} pattern={apply} onClose={() => setApply(null)} onDone={(n) => { setApply(null); onNote(n); }} />}
    </section>
  );
}

function PatternDialog({ db, pattern, onClose, onDone }: { db: Database; pattern: ShiftPattern | null; onClose: () => void; onDone: (msg: string) => void }) {
  const { employee: me } = useCurrentUser();
  const codes = db.shift_codes.filter((s) => !s.archived_at);
  const fallback = codes.find((s) => s.is_default)?.id ?? codes[0]?.id ?? null;
  const [name, setName] = useState(pattern?.name ?? "");
  const [days, setDays] = useState<(string | null)[]>(pattern?.days ?? [fallback, fallback, fallback, fallback, fallback, null, null]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const s = patternSummary({ days });
  const setLength = (n: number) => {
    const len = Math.max(1, Math.min(PATTERN_MAX_DAYS, n));
    setDays((d) => (len <= d.length ? d.slice(0, len) : [...d, ...Array.from({ length: len - d.length }, () => null)]));
  };
  const save = () => {
    if (pattern) {
      const e = updateShiftPattern(pattern.id, { name, days });
      if (Object.keys(e).length) return setErrors(e);
      onDone(`${name.trim()} saved. Days it already scheduled stay as they are; apply it again to change them.`);
    } else {
      const r = addShiftPattern({ name, days }, me.id);
      if (!r.pattern) return setErrors(r.errors);
      onDone(`${r.pattern.name} added. Apply it to people to schedule them.`);
    }
  };
  return (
    <Dialog title={pattern ? `Edit ${pattern.name}` : "Add rotation"} description="Set each day of the cycle. It repeats from the start date you pick when applying it." onClose={onClose} wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>{pattern ? "Save" : "Add rotation"}</Button></>}>
      <div className="form-grid">
        <Field label="Name" error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setErrors({}); }} placeholder="5 mornings, 2 off" />}</Field>
        <Field label="Days in the cycle" hint={`1 to ${PATTERN_MAX_DAYS}. A week is 7.`}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={1} max={PATTERN_MAX_DAYS} value={days.length} onChange={(e) => setLength(Number(e.target.value) || 1)} />}</Field>
        <fieldset className="span-2 chip-field">
          <legend>Each day</legend>
          <ol className="rot-edit">
            {days.map((d, i) => (
              <li key={i}>
                <label className="rot-edit-day">
                  <span className="muted small">Day {i + 1}</span>
                  <select value={d ?? ""} onChange={(e) => { const v = e.target.value || null; setDays((x) => x.map((y, j) => (j === i ? v : y))); setErrors({}); }}>
                    <option value="">Rest day</option>
                    {codes.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.start_time}–{c.end_time}</option>)}
                  </select>
                </label>
              </li>
            ))}
          </ol>
        </fieldset>
      </div>
      <p className={`small detail-note ${errors.days ? "text-danger" : s.longest > 6 ? "text-warn" : "muted"}`}>
        {errors.days ?? (s.longest > 6
          ? `${s.longest} workdays in a row. The Labor Code gives a rest day after six workdays (Art. 91); work on it is paid at least 30% more (Art. 93).`
          : `${plural(s.work, "workday")} and ${plural(s.rest, "rest day")} per cycle.`)}
      </p>
    </Dialog>
  );
}

function ApplyDialog({ db, pattern, onClose, onDone }: { db: Database; pattern: ShiftPattern; onClose: () => void; onDone: (n: { text: string; tone: "ok" | "warn" }) => void }) {
  const { employee: me } = useCurrentUser();
  const now = today();
  const win = scheduleWindow(db, now);
  const [start, setStart] = useState(addDays(now, 1));
  const [end, setEnd] = useState(() => { const e = addDays(now, 28); return e > win.last ? win.last : e; });
  const [stagger, setStagger] = useState("0");
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [client, setClient] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const people = scheduledPeople(db, now, win.last, { department_id: dept, client_id: client, q });
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const st = Number(stagger);
  const input = { employee_ids: picked, start_date: start, end_date: end, stagger_days: Number.isInteger(st) ? st : -1 };
  const plan = useMemo(() => planPattern(db, pattern, input, now), [db, pattern, start, end, st, picked.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const errs = plan.errors;
  const reasons = skippedByReason(plan.skipped);
  const warnings = Object.values(plan.warnings);
  const preview = Array.from({ length: Math.min(14, Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1)) }, (_, i) => addDays(start, i));
  const byId = new Map(db.employees.map((e) => [e.id, e]));
  const skippedSet = new Set(plan.skipped.map((s) => `${s.employee_id}|${s.date}`));

  const save = () => {
    const r = applyShiftPattern(pattern.id, input, me.id);
    if (Object.keys(r.errors).length) return;
    const n = r.entries.length;
    onDone({
      tone: r.skipped.length || Object.keys(r.warnings).length ? "warn" : "ok",
      text: `${pattern.name}: ${plural(n, "day")} scheduled for ${plural(picked.length, "person", "people")}, ${formatShortDate(start)} to ${formatShortDate(end)}.${r.skipped.length ? ` ${plural(r.skipped.length, "day")} skipped (leave, finalized payroll or covers).` : ""}${Object.keys(r.warnings).length ? " Some people would work more than six days in a row." : ""}`,
    });
  };
  const errorFor = (k: string) => (picked.length || k !== "employee_ids" ? errs[k] : undefined);
  const blocking = Object.keys(errs).length > 0;

  return (
    <Dialog title={`Apply ${pattern.name}`} description="Pick people and dates. Days that can’t be scheduled, such as approved leave or finalized payroll, are skipped and listed below." onClose={onClose} wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={blocking || !plan.entries.length} onClick={save}>{plan.entries.length ? `Schedule ${plural(plan.entries.length, "day")}` : "Schedule"}</Button></>}>
      <div className="stack-md">
        <div className="form-grid rot-dates">
          <Field label="First day" error={errorFor("start_date")}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={start} min={now} max={win.last} onChange={(e) => setStart(e.target.value)} />}</Field>
          <Field label="Last day" hint={`Up to ${formatDate(win.last)}.`} error={errorFor("end_date")}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={end} min={start} max={win.last} onChange={(e) => setEnd(e.target.value)} />}</Field>
          <Field label="Stagger (days)" hint="0 starts everyone on day 1. With 2, the next person starts on day 3." error={errorFor("stagger_days")}>{(id, d) => <input id={id} aria-describedby={d} inputMode="numeric" value={stagger} onChange={(e) => setStagger(e.target.value)} />}</Field>
        </div>
        {errs.pattern && <p className="text-danger">{errs.pattern}</p>}
        <div>
          <div className="filters">
            <SearchInput value={q} onChange={setQ} label="Search people" placeholder="Search people" />
            <FilterSelect label="Departments" value={dept} onChange={setDept} options={db.departments.map((d) => ({ value: d.id, label: d.name }))} />
            {db.clients.some((c) => !c.archived_at) && <FilterSelect label="Clients" value={client} onChange={setClient} options={db.clients.filter((c) => !c.archived_at).map((c) => ({ value: c.id, label: c.name }))} />}
            <Button size="sm" variant="ghost" onClick={() => setPicked((p) => [...p, ...people.map((e) => e.id).filter((id) => !p.includes(id))])}>Select all shown</Button>
            {picked.length > 0 && <Button size="sm" variant="ghost" onClick={() => setPicked([])}>Clear</Button>}
          </div>
          <ul className="pick-list scroll-list rot-people" aria-label="People">
            {people.map((e) => {
              const i = picked.indexOf(e.id);
              return (
                <li key={e.id}>
                  <label className="pick">
                    <input type="checkbox" checked={i >= 0} onChange={() => toggle(e.id)} />
                    <span className="box" aria-hidden="true"><Icon name="check" size={14} /></span>
                    <PersonCell person={e} sub={e.job_title} />
                    <span className="pick-meta muted">{i >= 0 && st > 0 ? `Starts on day ${((i * st) % pattern.days.length) + 1}` : `Rest ${restDaysText(e.rest_days)}`}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {picked.length === 0 && <p className="muted small detail-note">Pick the people to put on this rotation.</p>}
        </div>

        {picked.length > 0 && !blocking && (
          <>
            <div className="table-wrap rot-preview" tabIndex={0} aria-label="Preview of the first two weeks">
              <table className="table">
                <thead><tr><th>Person</th>{preview.map((d) => <th key={d} className="num">{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-PH", { weekday: "narrow", day: "numeric", timeZone: "UTC" })}</th>)}</tr></thead>
                <tbody>
                  {picked.slice(0, 8).map((id, i) => (
                    <tr key={id}>
                      <th scope="row">{displayName(byId.get(id)!)}</th>
                      {preview.map((d) => {
                        const skipped = skippedSet.has(`${id}|${d}`);
                        const code = pattern.days[cycleIndex(pattern, start, d, i, st)];
                        return <td key={d} className={`num rot-cell ${skipped ? "rot-skip" : code ? "rot-work" : "rot-off"}`} title={skipped ? plan.skipped.find((s) => s.employee_id === id && s.date === d)?.reason : undefined}>{skipped ? "Kept" : codeOf(db, code).replace(/^PH-/, "")}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {picked.length > 8 && <p className="muted small">Showing the first 8 of {picked.length} people.</p>}
            <p className="small">
              <strong>{plural(plan.entries.length, "day")}</strong> will be scheduled: {plural(plan.entries.filter((e) => e.shift_code_id).length, "shift")} and {plural(plan.entries.filter((e) => !e.shift_code_id).length, "rest day")}. This replaces what was scheduled on those days.
            </p>
            {reasons.length > 0 && (
              <div className="panel rot-skipped">
                <p className="small"><strong>{plural(plan.skipped.length, "day")} kept as they are</strong></p>
                <ul className="small muted">{reasons.slice(0, 6).map((r) => <li key={r.reason}>{plural(r.days, "day")}: {r.reason}</li>)}</ul>
              </div>
            )}
            {warnings.length > 0 && <p className="text-warn small">{warnings[0]}{warnings.length > 1 ? ` ${plural(warnings.length - 1, "other person", "other people")} too.` : ""}</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}

// ---- Default rest days -------------------------------------------------------------------

function RestDays({ db, onNote }: { db: Database; onNote: (n: { text: string; tone: "ok" | "warn" }) => void }) {
  const now = today();
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [client, setClient] = useState("");
  const [onlyCustom, setOnlyCustom] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [days, setDays] = useState<number[]>([0, 6]);
  const [err, setErr] = useState("");
  const people = scheduledPeople(db, now, now, { department_id: dept, client_id: client, q }).filter((e) => !onlyCustom || !!e.rest_days);
  const toggle = (id: string) => {
    // The first person picked sets the chips to their current rest days, as a starting point.
    if (!picked.size) { const e = db.employees.find((x) => x.id === id); if (e) setDays(restDaysOf(e)); }
    setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  };
  const allShown = people.length > 0 && people.every((e) => picked.has(e.id));
  const save = (value: number[] | null) => {
    const why = setRestDays([...picked], value);
    if (why) return setErr(why);
    onNote({ tone: "ok", text: `${plural(picked.size, "person", "people")} now rest on ${restDaysText(value, false)}. Days already scheduled keep what was scheduled.` });
    setPicked(new Set());
    setErr("");
  };
  const custom = db.employees.filter((e) => e.status !== "offboarded" && e.rest_days).length;
  return (
    <section className="section">
      <div className="section-head">
        <h2>Default rest days</h2>
        <span className="muted small">{custom ? `${plural(custom, "person", "people")} rest on days other than Saturday and Sunday.` : "Everyone rests on Saturday and Sunday."}</span>
      </div>
      <p className="muted small">Used on days operations hasn’t scheduled: for leave days, absences, the rest day premium and the schedule. Days already scheduled keep what was scheduled.</p>
      <div className="filters">
        <SearchInput value={q} onChange={setQ} label="Search people" placeholder="Search people" />
        <FilterSelect label="Departments" value={dept} onChange={setDept} options={db.departments.map((d) => ({ value: d.id, label: d.name }))} />
        {db.clients.some((c) => !c.archived_at) && <FilterSelect label="Clients" value={client} onChange={setClient} options={db.clients.filter((c) => !c.archived_at).map((c) => ({ value: c.id, label: c.name }))} />}
        <label className="toggle-inline small"><input type="checkbox" checked={onlyCustom} onChange={(e) => setOnlyCustom(e.target.checked)} /> Only people with their own rest days</label>
      </div>
      {people.length === 0 ? <EmptyState title="No one matches" body="Try other filters." /> : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="col-check"><input type="checkbox" aria-label="Select everyone shown" checked={allShown} onChange={() => setPicked((s) => { const n = new Set(s); for (const e of people) if (allShown) n.delete(e.id); else n.add(e.id); return n; })} /></th>
                <th>Person</th>
                <th>Rest days</th>
                <th className="col-md">Branch</th>
              </tr>
            </thead>
            <tbody>
              {people.map((e) => (
                <tr key={e.id} className={picked.has(e.id) ? "row-selected" : ""}>
                  <td className="col-check"><input type="checkbox" aria-label={`Select ${displayName(e)}`} checked={picked.has(e.id)} onChange={() => toggle(e.id)} /></td>
                  <td><PersonCell person={e} sub={[db.clients.find((c) => c.id === e.client_id)?.name, e.job_title].filter(Boolean).join(" · ")} /></td>
                  <td>{restDaysText(restDaysOf(e))}{e.rest_days ? "" : <span className="muted"> (default)</span>}</td>
                  <td className="col-md">{db.locations.find((l) => l.id === e.location_id)?.name ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {picked.size > 0 && <RestBar count={picked.size} days={days} setDays={(d) => { setDays(d); setErr(""); }} err={err} onSave={() => save(days)} onReset={() => save(null)} onClear={() => setPicked(new Set())} />}
    </section>
  );
}

function RestBar({ count, days, setDays, err, onSave, onReset, onClear }: { count: number; days: number[]; setDays: (d: number[]) => void; err: string; onSave: () => void; onReset: () => void; onClear: () => void }) {
  return (
    <div className="sched-bar rot-bar" role="region" aria-label="Set rest days">
      <strong className="num">{count} selected</strong>
      <div className="chips" role="group" aria-label="Rest days">
        {WEEK_ORDER.map((d) => (
          <button key={d} type="button" className={`chip ${days.includes(d) ? "chip-on" : ""}`} aria-pressed={days.includes(d)} aria-label={WEEKDAY_NAMES[d]}
            onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{WEEKDAY_NAMES[d].slice(0, 3)}</button>
        ))}
      </div>
      <Button variant="primary" size="sm" onClick={onSave}>Set rest days</Button>
      <Button size="sm" variant="ghost" onClick={onReset}>Use Sat and Sun</Button>
      <Button size="sm" variant="ghost" onClick={onClear}>Clear selection</Button>
      {err && <span className="text-danger small" role="alert">{err}</span>}
    </div>
  );
}


