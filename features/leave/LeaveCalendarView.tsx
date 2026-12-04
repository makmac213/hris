"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { today, useCurrentUser, useDb } from "@/lib/store";
import { displayName, formatDate } from "@/lib/format";
import { isWeekend } from "@/lib/time";
import { isDayOff, isNationwide } from "@/lib/holidays";
import { scheduleFor } from "@/lib/schedule";
import { awayByDay, calendarPeople, cellLabel, leaveCalendar, monthDays, scopesFor, type CalendarScope } from "@/lib/leave-calendar";
import { Button, EmptyState, FilterSelect, Icon, PersonCell } from "@/components/ui";

const SCOPE_LABEL: Record<CalendarScope, string> = { team: "My team", reports: "My reports", everyone: "Everyone" };
const shiftMonth = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-PH", { month: "long", year: "numeric", timeZone: "UTC" });
const dow = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-PH", { weekday: "narrow", timeZone: "UTC" });

/** Who's away this month: approved leave solid, pending leave outlined. Managers see their reports; HR and operations everyone. */
export function LeaveCalendarView() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const scopes = scopesFor(db, me);
  const [scope, setScope] = useState<CalendarScope>(scopes.includes("everyone") ? "everyone" : scopes.includes("reports") ? "reports" : scopes[0]);
  const [dept, setDept] = useState<string>("");
  const [month, setMonth] = useState(today().slice(0, 7));
  const [onlyAway, setOnlyAway] = useState(true);
  const dates = monthDays(month);
  const people = calendarPeople(db, me, scopes.includes(scope) ? scope : scopes[0], dept || null);
  const all = useMemo(() => leaveCalendar(db, people, dates[0], dates.at(-1)!), [db, people, dates]); // eslint-disable-line react-hooks/exhaustive-deps
  // A whole company is a long list: show the people with leave this month unless asked for everyone.
  const rows = scope === "everyone" && onlyAway ? all.filter((r) => Object.keys(r.days).length) : all;
  const away = awayByDay(rows, dates);
  const peak = Math.max(0, ...away);
  const holidays = new Map(db.holidays.filter(isNationwide).map((h) => [h.date, h])); // the header: nationwide only
  const t = today();
  const anyone = all.some((r) => Object.keys(r.days).length);

  return (
    <div className="page page-xl">
      <header className="page-head">
        <div>
          <h1>Leave calendar</h1>
          <p className="muted">Who&apos;s away each day. Approved leave is filled in; leave waiting for approval is outlined. {scope === "team" && !scopes.includes("everyone") ? "Teammates see dates only, not the kind of leave." : ""}</p>
        </div>
        <div className="head-actions"><Link href="/my-leave" className="btn btn-secondary btn-md">My leave</Link></div>
      </header>

      <div className="filters lc-toolbar">
        <div className="month-nav" role="group" aria-label="Month">
          <Button size="sm" variant="ghost" icon="chevronLeft" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))} />
          <strong className="month-label">{monthLabel(month)}</strong>
          <Button size="sm" variant="ghost" icon="chevronRight" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))} />
          {month !== t.slice(0, 7) && <Button size="sm" variant="ghost" onClick={() => setMonth(t.slice(0, 7))}>This month</Button>}
        </div>
        {scopes.length > 1 && (
          <div className="segmented-tabs" role="tablist" aria-label="Whose leave">
            {scopes.map((s) => <button key={s} type="button" role="tab" aria-selected={s === scope} className={s === scope ? "st st-on" : "st"} onClick={() => setScope(s)}>{SCOPE_LABEL[s]}</button>)}
          </div>
        )}
        {scope === "everyone" && <FilterSelect label="Department" value={dept} onChange={setDept} allLabel="All departments" options={db.departments.map((d) => ({ value: d.id, label: d.name }))} />}
        {scope === "everyone" && <label className="toggle-inline small"><input type="checkbox" checked={onlyAway} onChange={(e) => setOnlyAway(e.target.checked)} /> Only people with leave this month</label>}
      </div>

      {!people.length ? <EmptyState title="Nobody to show" body="This view lists the people who share your manager. Ask HR if you expected to see someone here." /> : (
        <>
          <div className="lc-wrap" tabIndex={0} aria-label={`Leave in ${monthLabel(month)}`}>
            <table className="lc">
              <thead>
                <tr>
                  <th scope="col" className="lc-person">Person</th>
                  {dates.map((d) => {
                    const h = holidays.get(d);
                    return (
                      <th key={d} scope="col" className={`lc-day ${isWeekend(d) ? "lc-weekend" : ""} ${h ? "lc-holiday" : ""} ${d === t ? "lc-today" : ""}`} title={h ? h.name : formatDate(d)}>
                        <span className="lc-dow">{dow(d)}</span><span className="num">{Number(d.slice(8))}</span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employee.id}>
                    <th scope="row" className="lc-person"><PersonCell person={r.employee} /></th>
                    {dates.map((d) => {
                      const c = r.days[d];
                      // Each person's own rest days and holidays (a local one for their branch).
                      const off = isDayOff(db, r.employee, d);
                      const cls = `lc-cell ${scheduleFor(db, r.employee, d).rest ? "lc-weekend" : ""} ${off ? "lc-holiday" : ""}`;
                      if (!c) return <td key={d} className={cls} />;
                      const label = `${displayName(r.employee)}, ${formatDate(d)}: ${c.type ?? "away"}${c.half ? (c.part === "am" ? ", morning" : c.part === "pm" ? ", afternoon" : ", half day") : ""}${c.status === "pending" ? ", waiting for approval" : ""}`;
                      return (
                        <td key={d} className={cls}>
                          <span className={`lc-mark lc-${c.status} ${c.half ? `lc-half lc-${c.part ?? "pm"}` : ""}`} title={label} aria-label={label}>{cellLabel(c)}</span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="lc-person muted small">Away</th>
                  {away.map((n, i) => <td key={dates[i]} className={`lc-count num ${n && n === peak ? "lc-peak" : ""}`}>{n ? n : ""}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="lc-legend small muted">
            <span><span className="lc-mark lc-approved">VL</span> Approved</span>
            <span><span className="lc-mark lc-pending">VL</span> Waiting for approval</span>
            <span><span className="lc-mark lc-approved lc-half lc-am">VL AM</span> Morning or afternoon only</span>
            <span><span className="lc-swatch lc-holiday" /> Holiday</span>
            <span><span className="lc-swatch lc-weekend" /> Weekend or rest day</span>
          </div>
          {!anyone && <p className="muted">Nobody here has leave in {monthLabel(month)}.</p>}
          {peak >= 2 && (() => {
            const top = dates.filter((_, i) => away[i] === peak).map((d) => formatDate(d).replace(/, \d{4}$/, ""));
            return <p className="muted small"><Icon name="calendar" size={14} /> Busiest: {top.slice(0, 5).join(", ")}{top.length > 5 ? ` and ${top.length - 5} more days` : ""}, with {peak} of {all.length} away.</p>;
          })()}
        </>
      )}
    </div>
  );
}
