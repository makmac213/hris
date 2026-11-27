"use client";

import { useState } from "react";
import { cancelClaim, decideClaim, fileClaim, today, useCurrentUser, useDb } from "@/lib/store";
import { CLAIM_STATUS_LABEL, claimLeft, claimPayment, claimState, claimBlocker, claimUsed, type ClaimInput } from "@/lib/benefits";
import { addDays, displayName, formatDate } from "@/lib/format";
import type { Claim, ClaimStatus, Employee } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, PersonCell } from "@/components/ui";
import { canApprove } from "@/lib/approvals";
import { Choice } from "@/features/payroll/SettingsDialog";

export const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const CLASS: Record<ClaimStatus | "paid", string> = { submitted: "badge-onboarding", approved: "badge-on_leave", paid: "badge-active", rejected: "badge-danger", cancelled: "badge-offboarded" };
export function ClaimBadge({ c }: { c: Claim }) {
  const db = useDb();
  const s = claimState(db, c);
  return <span className={`badge ${CLASS[s]}`}>{CLAIM_STATUS_LABEL[s]}</span>;
}

/** What happened to a claim, in a line. */
export function claimOutcome(db: ReturnType<typeof useDb>, c: Claim): string {
  const by = c.decided_by ? displayName(db.employees.find((e) => e.id === c.decided_by)!) : "";
  const pay = claimPayment(db, c);
  if (c.status === "approved") {
    const part = c.approved_amount! < c.amount ? `${peso(c.approved_amount!)} of ${peso(c.amount)} approved by ${by}. ${c.decision_note ?? ""}` : `Approved by ${by}.`;
    return `${part.trim()} ${pay ? (pay.paid ? `Paid ${formatDate(pay.period.pay_date)}.` : `Paid with the ${formatDate(pay.period.pay_date)} payroll.`) : ""}`.trim();
  }
  if (c.status === "rejected") return `Rejected by ${by}: ${c.decision_note}`;
  if (c.status === "cancelled") return "You cancelled it.";
  return `Filed ${formatDate(c.filed_at)}. Waiting for a decision.`;
}

/** A list of claims, with the person when it's not your own. */
export function ClaimList({ claims, showPerson, onDecide }: { claims: Claim[]; showPerson?: boolean; onDecide?: (c: Claim) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  if (!claims.length) return <p className="muted">No claims.</p>;
  return (
    <div className="req-list">
      {claims.map((c) => {
        const t = db.claim_types.find((x) => x.id === c.type_id)!;
        const e = db.employees.find((x) => x.id === c.employee_id)!;
        return (
          <div key={c.id} className="req">
            <div className="req-main">
              {showPerson && <PersonCell person={e} sub={e.job_title} />}
              <strong>{t.name} · <span className="num">{peso(c.amount)}</span></strong>
              <span className="muted small">{formatDate(c.expense_date)} · {c.description}{c.receipt_no ? ` · receipt ${c.receipt_no}` : ""}</span>
              <span className="small">{claimOutcome(db, c).replace("You cancelled it.", c.employee_id === me.id ? "You cancelled it." : "Cancelled.")}</span>
            </div>
            <div className="req-side">
              <ClaimBadge c={c} />
              {c.status === "submitted" && c.employee_id === me.id && <Button size="sm" variant="ghost" onClick={() => cancelClaim(me.id, c.id)}>Cancel</Button>}
              {c.status === "submitted" && onDecide && c.employee_id !== me.id && <Button size="sm" variant="primary" onClick={() => onDecide(c)}>Decide</Button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function DecideClaimDialog({ c, onClose }: { c: Claim; onClose: (msg?: string) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const e = db.employees.find((x) => x.id === c.employee_id)!;
  const t = db.claim_types.find((x) => x.id === c.type_id)!;
  const [mode, setMode] = useState<"full" | "part" | "reject">("full");
  const [amount, setAmount] = useState(c.amount);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const used = claimUsed(db, e.id, t, c.expense_date, c.id);
  const submit = () => {
    const r = decideClaim(me.id, c.id, { approve: mode !== "reject", amount: mode === "part" ? amount : c.amount, note: note || null });
    if (Object.keys(r).length) setErrors(r);
    else onClose(mode === "reject" ? `Rejected ${displayName(e)}'s claim.` : `Approved ${peso(mode === "part" ? amount : c.amount)} for ${displayName(e)}. It's paid with the next payroll.`);
  };
  return (
    <Dialog title={`${displayName(e)}'s ${t.name.toLowerCase()} claim`} description={`${peso(c.amount)} on ${formatDate(c.expense_date)}: ${c.description}`} onClose={() => onClose()}
      footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={submit}>{mode === "reject" ? "Reject" : "Approve"}</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <dl className="dl span-2">
          <div><dt>Receipt</dt><dd>{c.receipt_no ? `${c.receipt_no}, ${c.receipt_name}` : "None"}</dd></div>
          {t.limit_amount != null && <div><dt>Limit</dt><dd>{peso(t.limit_amount)} a {t.limit_per}; {peso(used)} used by other claims</dd></div>}
        </dl>
        <div className="span-2"><Choice legend="Decision" value={mode} onChange={setMode} options={[{ value: "full", label: "Approve all of it" }, { value: "part", label: "Approve part of it" }, { value: "reject", label: "Reject" }]} /></div>
        {mode === "part" && <Field label="Amount to pay back" error={errors.amount}>{(id, d) => <input id={id} aria-describedby={d} type="number" step="0.01" value={amount} onChange={(ev) => setAmount(Number(ev.target.value))} />}</Field>}
        {mode !== "full" && <div className="span-2"><Field label={mode === "reject" ? "Why" : "What isn't covered"} hint={`${e.preferred_name ?? e.first_name} sees this.`} error={errors.note}>{(id, d) => <textarea id={id} aria-describedby={d} rows={3} value={note} onChange={(ev) => setNote(ev.target.value)} />}</Field></div>}
      </div>
    </Dialog>
  );
}

export function FileClaimDialog({ employee, onClose }: { employee: Employee; onClose: (msg?: string) => void }) {
  const db = useDb();
  const t0 = today();
  const types = db.claim_types.filter((t) => !claimBlocker(t, employee));
  const [f, setF] = useState<ClaimInput>({ type_id: types[0]?.id ?? "", expense_date: t0, amount: 0, description: "", receipt_no: "", receipt_name: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const t = db.claim_types.find((x) => x.id === f.type_id);
  const left = t && /^\d{4}-\d{2}-\d{2}$/.test(f.expense_date) ? claimLeft(db, employee.id, t, f.expense_date) : null;
  const submit = () => { const r = fileClaim(employee.id, f); if (Object.keys(r).length) setErrors(r); else onClose("Filed. Your approver decides it, and it's paid with the next payroll."); };
  if (!types.length) return <Dialog title="File a claim" onClose={() => onClose()} footer={<Button onClick={() => onClose()}>Close</Button>}><EmptyState title="No claims open to you" body="Claim types for regular employees open after probation." /></Dialog>;
  return (
    <Dialog title="File a claim" description="Paid back with the next payroll once approved. Receipted claims aren't taxed." onClose={() => onClose()}
      footer={<><Button variant="ghost" onClick={() => onClose()}>Cancel</Button><Button variant="primary" onClick={submit}>File claim</Button></>}>
      <div className="form-grid">
        <div className="span-2"><Field label="What for" hint={t?.description ?? undefined} error={errors.type_id}>{(id, d) => <select id={id} aria-describedby={d} value={f.type_id} onChange={(e) => setF({ ...f, type_id: e.target.value })}>{types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field></div>
        <Field label="Date on the receipt" hint={t ? `Within ${t.file_within_days} days: from ${formatDate(addDays(t0, -t.file_within_days))}.` : undefined} error={errors.expense_date}>{(id, d) => <input id={id} aria-describedby={d} type="date" max={t0} value={f.expense_date} onChange={(e) => setF({ ...f, expense_date: e.target.value })} />}</Field>
        <Field label="Amount" hint={left != null ? `${peso(left)} left this ${t!.limit_per}.` : "No limit."} error={errors.amount}>{(id, d) => <input id={id} aria-describedby={d} type="number" step="0.01" value={f.amount || ""} onChange={(e) => setF({ ...f, amount: Number(e.target.value) })} />}</Field>
        <div className="span-2"><Field label="Description" error={errors.description}>{(id, d) => <input id={id} aria-describedby={d} value={f.description} placeholder="Lab tests not covered by the HMO" onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field></div>
        <Field label="Receipt number" hint={t?.receipt_required ? "Required." : "Optional."} error={errors.receipt_no}>{(id, d) => <input id={id} aria-describedby={d} value={f.receipt_no ?? ""} onChange={(e) => setF({ ...f, receipt_no: e.target.value })} />}</Field>
        <Field label="Receipt photo or scan">{(id, d) => <input id={id} aria-describedby={d} type="file" accept="image/*,application/pdf" onChange={(e) => setF({ ...f, receipt_name: e.target.files?.[0]?.name ?? "" })} />}</Field>
      </div>
    </Dialog>
  );
}

/** Claims waiting for the viewer, for the Approvals page. */
export function ClaimApprovals({ onDone }: { onDone: (msg: string) => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [deciding, setDeciding] = useState<Claim | null>(null);
  const mine = db.claims.filter((c) => c.employee_id !== me.id && canApprove(db, me, c.employee_id) && c.status !== "cancelled");
  const pending = mine.filter((c) => c.status === "submitted").sort((a, b) => a.filed_at.localeCompare(b.filed_at));
  const decided = mine.filter((c) => c.status !== "submitted").sort((a, b) => (b.decided_at ?? "").localeCompare(a.decided_at ?? "")).slice(0, 10);
  return (
    <div className="stack-lg section">
      {pending.length ? <ClaimList claims={pending} showPerson onDecide={setDeciding} /> : <EmptyState title="No claims to decide" body="Expense claims from your people show up here." />}
      {decided.length > 0 && <section><h2 className="section-title">Recently decided</h2><ClaimList claims={decided} showPerson /></section>}
      {deciding && <DecideClaimDialog c={deciding} onClose={(m) => { setDeciding(null); if (m) onDone(m); }} />}
    </div>
  );
}
