"use client";

import Link from "next/link";
import { useState } from "react";
import { canApprove, decideExtraTime, decideLeave, decideRequest, isPeriodLocked, today, updateApprovalSettings, useCurrentUser, useDb } from "@/lib/store";
import { approverRoles } from "@/lib/approvals";
import type { ApprovalSettings } from "@/lib/types";
import { displayName, formatDate } from "@/lib/format";
import { formatDuration, formatInstant } from "@/lib/time";
import { effectiveInOut } from "@/lib/payroll";
import type { CorrectionRequest, Employee, LeaveRequest, OvertimeRequest } from "@/lib/types";
import { leaveBalance, requestDays } from "@/lib/leave";
import { Button, Dialog, EmptyState, Field, Icon, PersonCell } from "@/components/ui";
import { ProofPhoto } from "@/features/time/shared";
import { RequestStatusBadge } from "./MyRequests";
import { correctionKindLabel } from "./RequestDialogs";
import { ClaimApprovals } from "@/features/benefits/Claims";
import { claimsToDecide } from "@/lib/benefits";
import { NOT_WORK_REASONS, extraTimeFor, type ExtraDay } from "@/lib/extratime";

type Item =
  | { type: "overtime"; r: OvertimeRequest; e: Employee }
  | { type: "correction"; r: CorrectionRequest; e: Employee }
  | { type: "leave"; r: LeaveRequest; e: Employee };

const dateOf = (it: Item) => (it.type === "leave" ? it.r.start_date : it.r.work_date);
const kindLabel = { overtime: "overtime", correction: "time correction", leave: "leave" };

export function ApprovalsView() {
  const db = useDb();
  const { employee: me, canManage } = useCurrentUser();
  const [rules, setRules] = useState(false);
  const [tab, setTab] = useState<"pending" | "extra" | "decided" | "claims">("pending");
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState("");

  const items: Item[] = [
    ...db.overtime_requests.map((r) => ({ type: "overtime" as const, r, e: db.employees.find((x) => x.id === r.employee_id)! })),
    ...db.correction_requests.map((r) => ({ type: "correction" as const, r, e: db.employees.find((x) => x.id === r.employee_id)! })),
    ...db.leave_requests.map((r) => ({ type: "leave" as const, r, e: db.employees.find((x) => x.id === r.employee_id)! })),
  ].filter((it) => it.e && canApprove(db, me, it.e.id));

  const pending = items.filter((it) => it.r.status === "pending").sort((a, b) => a.r.filed_at.localeCompare(b.r.filed_at));
  const decided = items.filter((it) => it.r.status === "approved" || it.r.status === "rejected").sort((a, b) => (b.r.decided_at ?? "").localeCompare(a.r.decided_at ?? ""));
  const byRole = approverRoles(db).includes(me.role);
  const isApprover = byRole || db.employees.some((e) => e.manager_id === me.id && e.status !== "offboarded");

  if (!isApprover) {
    return <div className="page"><EmptyState title="You don’t approve requests" body={`Requests go to each person’s direct supervisor, and to ${roleList(db.approval_settings)}.`} action={<Link href="/my-time" className="btn btn-secondary btn-md">Go to My time</Link>} /></div>;
  }

  const decide = (it: Item, approve: boolean) => {
    if (it.type === "leave") decideLeave(it.r.id, me.id, approve, approve ? null : note.trim());
    else decideRequest(it.type, it.r.id, me.id, approve, approve ? null : note.trim());
    setRejecting(null); setNote("");
    setDone(`${approve ? "Approved" : "Rejected"} ${displayName(it.e)}’s ${kindLabel[it.type]}.${approve && it.type === "correction" ? " The corrected time now counts for attendance and payroll." : ""}${approve && it.type === "leave" ? " It now shows in attendance and payroll." : ""}`);
  };

  const list = tab === "decided" ? decided : pending;
  const extra = extraTimeFor(db, me, `${today()}${new Date().toISOString().slice(10)}`);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Approvals</h1>
          <p className="muted">
            {byRole ? "Requests from everyone. Each person’s direct supervisor can also approve them." : "Requests from your direct reports."}
            {" "}Overtime is paid only once approved. Approved leave shows in attendance and payroll.
          </p>
        </div>
        {canManage && <Button icon="settings" onClick={() => setRules(true)}>Who approves</Button>}
      </header>
      {rules && <ApproverRolesDialog onClose={() => setRules(false)} onDone={(m) => { setRules(false); setDone(m); }} />}

      {done && (
        <div className="toast" role="status">
          <Icon name="check" size={18} /><span>{done}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setDone("")}><Icon name="x" size={16} /></button>
        </div>
      )}

      <div className="segmented-tabs" role="tablist" aria-label="Requests">
        <button type="button" role="tab" aria-selected={tab === "pending"} className={tab === "pending" ? "st st-on" : "st"} onClick={() => setTab("pending")}>To review <span className="num">{pending.length}</span></button>
        <button type="button" role="tab" aria-selected={tab === "extra"} className={tab === "extra" ? "st st-on" : "st"} onClick={() => setTab("extra")}>Outside schedule <span className="num">{extra.length}</span></button>
        <button type="button" role="tab" aria-selected={tab === "decided"} className={tab === "decided" ? "st st-on" : "st"} onClick={() => setTab("decided")}>Decided <span className="num">{decided.length}</span></button>
        <button type="button" role="tab" aria-selected={tab === "claims"} className={tab === "claims" ? "st st-on" : "st"} onClick={() => setTab("claims")}>Claims <span className="num">{claimsToDecide(db, me).length}</span></button>
      </div>

      {tab === "claims" ? <ClaimApprovals onDone={setDone} /> : tab === "extra" ? <ExtraTimeList days={extra} onDone={setDone} /> : list.length === 0 ? (
        <div className="section">
          <EmptyState title={tab === "pending" ? "You’re all caught up" : "Nothing decided yet"} body={tab === "pending" ? "New leave, overtime and time correction requests from your people will show up here." : "Requests you approve or reject will be listed here."} />
        </div>
      ) : (
        <ul className="approvals">
          {list.map((it) => {
            const tz = db.shift_codes.find((s) => s.id === it.e.shift_code_id)?.timezone ?? "Asia/Manila";
            const recs = db.time_records.filter((r) => r.employee_id === it.e.id && r.work_date === dateOf(it));
            const { clockIn, clockOut } = effectiveInOut(recs);
            const locked = isPeriodLocked(db, dateOf(it));
            return (
              <li key={it.r.id} className="approval">
                <div className="approval-head">
                  <PersonCell person={it.e} sub={it.e.job_title} />
                  <span className="approval-kind">{it.type === "overtime" ? "Overtime" : it.type === "leave" ? "Leave" : "Time correction"} · {formatDate(dateOf(it))}</span>
                </div>

                {it.type === "overtime" ? (
                  <OvertimeDetail r={it.r} tz={tz} clockIn={clockIn?.recorded_at} clockOut={clockOut?.recorded_at} />
                ) : it.type === "leave" ? (
                  <LeaveDetail r={it.r} e={it.e} />
                ) : (
                  <div className="approval-body">
                    <p className="approval-what">
                      <strong>{correctionKindLabel[it.r.kind]}</strong>: set to <strong className="num">{formatInstant(it.r.proposed_at, tz)}</strong>
                    </p>
                    <div className="evidence">
                      {(() => {
                        const orig = recs.find((r) => r.id === it.r.original_record_id);
                        return orig ? (
                          <span className="evidence-row"><ProofPhoto path={orig.photo_path} size={32} alt="Original record photo" /> On file: <span className="num">{formatInstant(orig.recorded_at, tz)}</span></span>
                        ) : <span className="evidence-row muted">No original record for this on file.</span>;
                      })()}
                    </div>
                  </div>
                )}
                <p className="approval-reason">“{it.r.reason}”</p>

                {it.r.status === "pending" ? (
                  rejecting === it.r.id ? (
                    <div className="reject-box">
                      <label htmlFor={`note-${it.r.id}`}>Reason for rejecting (sent to {it.e.preferred_name ?? it.e.first_name})</label>
                      <textarea id={`note-${it.r.id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
                      <div className="approval-actions">
                        <Button variant="ghost" onClick={() => { setRejecting(null); setNote(""); }}>Cancel</Button>
                        <Button variant="primary" className="btn-danger" disabled={note.trim().length < 5} onClick={() => decide(it, false)}>Reject request</Button>
                      </div>
                    </div>
                  ) : locked ? (
                    <p className="text-warn">Payroll for this date is finalized. Handle this as a payroll adjustment.</p>
                  ) : (
                    <div className="approval-actions">
                      <Button onClick={() => { setRejecting(it.r.id); setNote(""); }}>Reject</Button>
                      <Button variant="primary" icon="check" onClick={() => decide(it, true)}>Approve</Button>
                    </div>
                  )
                ) : (
                  <div className="approval-actions decided">
                    <RequestStatusBadge status={it.r.status} />
                    <span className="muted">{it.r.decision_note ?? ""}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LeaveDetail({ r, e }: { r: LeaveRequest; e: Employee }) {
  const db = useDb();
  const t = db.leave_types.find((x) => x.id === r.leave_type_id);
  if (!t) return null;
  const days = requestDays(db, r);
  const year = Number(r.start_date.slice(0, 4));
  const b = leaveBalance(db, e, t, year, r.start_date > today() ? r.start_date : today()); // credits earned by the first day
  const after = b.available - (r.status === "pending" ? days : 0);
  return (
    <div className="approval-body">
      <p className="approval-what">
        <strong>{t.name}</strong>: <strong className="num">{r.start_date === r.end_date ? formatDate(r.start_date) : `${formatDate(r.start_date)} to ${formatDate(r.end_date)}`}</strong>
        {" "}· {r.half_day ? (r.half_day_part === "am" ? "morning only" : r.half_day_part === "pm" ? "afternoon only" : "half day") : `${days} ${t.calendar_days ? "calendar " : ""}day${days === 1 ? "" : "s"}`}{t.paid ? "" : ", unpaid"}
      </p>
      <ul className="leave-facts">
        {t.accrual === "per_event"
          ? <li className="muted">Up to {t.days} days each time{t.legal_basis ? ` (${t.legal_basis})` : ""}.</li>
          : <li className={after < 0 ? "text-danger" : "muted"}>{b.available} days available by {formatDate(r.start_date)}; {after} left after this{after < 0 ? ". Not enough credits." : "."}</li>}
        {t.who && <li className="muted">For: {t.who}</li>}
        {t.requires_document && <li className="muted">Check: {t.requires_document}</li>}
      </ul>
    </div>
  );
}

function OvertimeDetail({ r, tz, clockIn, clockOut }: { r: OvertimeRequest; tz: string; clockIn?: string; clockOut?: string }) {
  const mins = (Date.parse(r.end_at) - Date.parse(r.start_at)) / 60000;
  const covered = clockIn && clockOut ? Math.max(0, Math.min(Date.parse(clockOut), Date.parse(r.end_at)) - Math.max(Date.parse(clockIn), Date.parse(r.start_at))) / 60000 : 0;
  const future = Date.parse(r.start_at) > Date.now();
  return (
    <div className="approval-body">
      <p className="approval-what">
        <strong className="num">{formatInstant(r.start_at, tz)} to {formatInstant(r.end_at, tz)}</strong> · {formatDuration(mins)} requested
      </p>
      <p className={`evidence-row ${future ? "muted" : covered >= mins ? "ok-text" : "text-warn"}`}>
        {future
          ? "Filed in advance. Pay will follow the time records."
          : covered >= mins
            ? <><Icon name="check" size={16} /> Time records cover all of it ({clockOut && `out at ${formatInstant(clockOut, tz)}`})</>
            : covered > 0
              ? `Time records cover ${formatDuration(covered)}. Only that much would be paid.`
              : "No time records cover this period yet. Nothing would be paid unless they do."}
      </p>
    </div>
  );
}

/**
 * Time recorded outside the schedule without approved overtime. Hours the company let someone work are hours worked
 * (Art. 84), so each day is decided before payroll is finalized: pay it as overtime, or record why it wasn't work.
 */
function ExtraTimeList({ days, onDone }: { days: ExtraDay[]; onDone: (m: string) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [err, setErr] = useState("");
  if (!days.length) return <div className="section"><EmptyState title="Nothing outside the schedule" body="Days when someone recorded 30 minutes or more outside their schedule, without approved overtime, show up here before payroll is finalized." /></div>;
  const keyOf = (x: ExtraDay) => `${x.employee.id}|${x.date}`;
  const decide = (x: ExtraDay, overtime: boolean) => {
    const text = reason === "other" ? other.trim() : reason;
    const e = overtime ? decideExtraTime(x.employee.id, x.date, me.id, { decision: "overtime" }) : decideExtraTime(x.employee.id, x.date, me.id, { decision: "not_work", reason: text });
    const msg = Object.values(e)[0];
    if (msg) { setErr(msg); return; }
    setOpen(null); setReason(""); setOther(""); setErr("");
    onDone(overtime ? `${formatDuration(x.minutes)} on ${formatDate(x.date)} approved as overtime for ${displayName(x.employee)}.` : `Recorded that ${displayName(x.employee)}’s time on ${formatDate(x.date)} wasn’t work.`);
  };
  return (
    <>
      <p className="muted small detail-note">Pay follows the schedule, and time outside it is paid only as approved overtime. Time the company let someone work still counts as hours worked (Labor Code Art. 84), so decide each day before payroll is finalized. The decision stays on the record.</p>
      <ul className="approvals">
        {days.map((x) => {
          const tz = db.shift_codes.find((s) => s.id === x.employee.shift_code_id)?.timezone ?? "Asia/Manila";
          const { clockIn, clockOut } = effectiveInOut(db.time_records.filter((r) => r.employee_id === x.employee.id && r.work_date === x.date));
          const k = keyOf(x);
          return (
            <li key={k} className="approval">
              <div className="approval-head">
                <PersonCell person={x.employee} sub={x.employee.job_title} />
                <span className="approval-kind">Outside schedule · {formatDate(x.date)}</span>
              </div>
              <div className="approval-body">
                <p className="approval-what"><strong className="num">{formatDuration(x.minutes)}</strong> recorded outside the schedule{x.from && x.to ? <>, <span className="num">{formatInstant(x.from, tz)} to {formatInstant(x.to, tz)}</span></> : null}</p>
                <p className="evidence-row muted">In {clockIn ? formatInstant(clockIn.recorded_at, tz) : "not recorded"} · out {clockOut ? formatInstant(clockOut.recorded_at, tz) : "not recorded"}. No overtime request was filed for it.</p>
              </div>
              {open === k ? (
                <div className="reject-box">
                  <Field label="Why it wasn’t work" hint="Saved with the day and shown on their payslip.">{(id, d) => (
                    <select id={id} aria-describedby={d} value={reason} onChange={(e) => setReason(e.target.value)}>
                      <option value="">Choose a reason…</option>
                      {NOT_WORK_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                      <option value="other">Something else</option>
                    </select>
                  )}</Field>
                  {reason === "other" && <Field label="The reason">{(id) => <textarea id={id} rows={2} value={other} onChange={(e) => setOther(e.target.value)} />}</Field>}
                  {err && <p className="text-danger" role="alert">{err}</p>}
                  <div className="approval-actions">
                    <Button variant="ghost" onClick={() => { setOpen(null); setErr(""); }}>Cancel</Button>
                    <Button variant="primary" disabled={!reason || (reason === "other" && other.trim().length < 5)} onClick={() => decide(x, false)}>Record as not work</Button>
                  </div>
                </div>
              ) : (
                <div className="approval-actions">
                  {err && open === null && <p className="text-danger" role="alert">{err}</p>}
                  <Button onClick={() => { setOpen(k); setReason(""); setErr(""); }}>Not work</Button>
                  <Button variant="primary" icon="check" disabled={!x.from} title={x.from ? undefined : "Ask them to file an overtime request for this time"} onClick={() => decide(x, true)}>Pay as overtime</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

const ROLE_NAME = { hr: "HR", operations: "Operations" } as const;
function roleList(a: ApprovalSettings) {
  const l = [...a.approver_roles.map((r) => (r === "hr" ? "HR" : "operations")), "admin"];
  return l.length === 1 ? l[0] : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`;
}

function ApproverRolesDialog({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const db = useDb();
  const [roles, setRoles] = useState(new Set(db.approval_settings.approver_roles));
  const flip = (r: "hr" | "operations") => setRoles((p) => { const n = new Set(p); if (n.has(r)) n.delete(r); else n.add(r); return n; });
  const save = () => {
    const next = (["hr", "operations"] as const).filter((r) => roles.has(r));
    updateApprovalSettings({ approver_roles: next });
    onDone(`Saved. Requests now go to each person’s direct supervisor, and to ${roleList({ approver_roles: next })}.`);
  };
  return (
    <Dialog title="Who approves requests" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="stack-md">
        <p>Leave, overtime and time corrections go to the person’s <strong>direct supervisor</strong>, and to anyone in the roles below. Nobody approves their own request.</p>
        <label className="toggle-row"><input type="checkbox" checked disabled /><span>Admin <span className="muted">(always, so no request is left without an approver)</span></span></label>
        {(["hr", "operations"] as const).map((r) => (
          <label key={r} className="toggle-row"><input type="checkbox" checked={roles.has(r)} onChange={() => flip(r)} /><span>{ROLE_NAME[r]}</span></label>
        ))}
      </div>
    </Dialog>
  );
}
