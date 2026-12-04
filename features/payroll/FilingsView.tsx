"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { updateEmployerRegistration, useCurrentUser, useDb } from "@/lib/store";
import { displayName, formatDate } from "@/lib/format";
import { zoned } from "@/lib/time";
import { peso } from "@/lib/payroll";
import {
  alphalistDat, annualFilings, BANKS, bankFile, bankLines, bankName, bir1601cPdf, bir2316Pdf, figures1601C, formatTin, monthlyFilings,
  pagibigMcrf, philhealthRf1, readiness, registrationOf, sssBreakdownCsv, sssR3, thirteenthCsv, thirteenthReport, type FileOut, type FilingInfo, type FilingKind,
} from "@/lib/filings";
import { saveFile } from "@/lib/download";
import type { Database, EmployerRegistration } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, Icon } from "@/components/ui";

const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-PH", { month: "long", year: "numeric", timeZone: "UTC" });
const prevMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };

export function FilingsView() {
  const db = useDb();
  const { canManage } = useCurrentUser();
  const today = zoned(Date.now()).date;
  const months = useMemo(() => [...new Set(db.payroll_periods.map((p) => p.start_date.slice(0, 7)))].sort().reverse(), [db.payroll_periods]);
  const [month, setMonth] = useState(months.find((m) => m <= prevMonth(today.slice(0, 7))) ?? months[0] ?? today.slice(0, 7));
  const years = [...new Set(months.map((m) => Number(m.slice(0, 4))))];
  const [year, setYear] = useState(years[0] ?? Number(today.slice(0, 4)));
  const closed = [...db.payroll_periods].sort((a, b) => b.start_date.localeCompare(a.start_date));
  const [periodId, setPeriodId] = useState(closed.find((p) => p.status !== "open")?.id ?? closed[0]?.id);
  const [editing, setEditing] = useState(false);
  const [showMissing, setShowMissing] = useState<FilingKind | null>(null);
  if (!canManage) return <div className="page"><EmptyState title="Only admins and HR can see government filings" body="Your payslips and your BIR Form 2316 are on the My pay page." /></div>;

  const nowIso = new Date().toISOString();
  const reg = registrationOf(db);
  const people = db.employees.filter((e) => db.compensation.some((c) => c.employee_id === e.id && c.on_ph_payroll) && (e.status !== "offboarded" || (e.end_date ?? "") >= `${year}-01-01`));
  const period = db.payroll_periods.find((p) => p.id === periodId);
  const bank = period ? bankLines(db, period, nowIso) : null;
  const f1601 = figures1601C(db, month, nowIso);

  const build = (kind: FilingKind, schedule?: 1 | 2): FileOut | null => {
    switch (kind) {
      case "sss-r3": return sssR3(db, month, nowIso);
      case "philhealth-rf1": return philhealthRf1(db, month, nowIso);
      case "pagibig-mcrf": return pagibigMcrf(db, month, nowIso);
      case "bir-1601c": return bir1601cPdf(db, month, nowIso);
      case "bir-alphalist": return alphalistDat(db, year, schedule ?? 1, nowIso);
      case "bir-2316": return bir2316Pdf(db, year, nowIso);
      case "bank-file": return period ? bankFile(db, period, nowIso) : null;
      case "dole-13th": return thirteenthCsv(db, year, nowIso);
    }
  };
  // Schedule 2 of the R-3 row is the SSS breakdown: regular SS and MPF apart, for checking against the PRN.
  const download = (kind: FilingKind, schedule?: 1 | 2) => { const f = kind === "sss-r3" && schedule === 2 ? sssBreakdownCsv(db, month, nowIso) : build(kind, schedule); if (f) saveFile(f); };

  return (
    <div className="page page-xl">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/payroll">Payroll</Link>
        <Icon name="chevronRight" size={14} />
        <span aria-current="page">Government filings</span>
      </nav>
      <header className="page-head">
        <div>
          <h1>Government filings</h1>
          <p className="muted">Remittance files for SSS, PhilHealth and Pag-IBIG, BIR returns and certificates, and the bank file for pay day. Each file is built from the payslips, so finalize payroll first.</p>
        </div>
        <div className="head-actions"><Button onClick={() => setEditing(true)}>Employer registration</Button></div>
      </header>

      <section className="section">
        <div className="section-head">
          <h2>Monthly remittances</h2>
          <label className="filters"><span className="muted small">Month</span>
            <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </label>
        </div>
        <FilingTable db={db} rows={monthlyFilings(db, month)} people={people} today={today} onDownload={download} showMissing={showMissing} setShowMissing={setShowMissing} />
        <p className="muted small">Tax withheld in {monthLabel(month)}: {peso(f1601.taxWithheld)} on {peso(f1601.taxable)} taxable compensation, {f1601.people} people. Due {formatDate(f1601.due)}.</p>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Year-end</h2>
          <label className="filters"><span className="muted small">Year</span>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        </div>
        <FilingTable db={db} rows={annualFilings(year)} people={people} today={today} onDownload={download} showMissing={showMissing} setShowMissing={setShowMissing} />
        <ThirteenthSummary db={db} year={year} nowIso={nowIso} />
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Bank file</h2>
          <label className="filters"><span className="muted small">Pay day</span>
            <select value={periodId} onChange={(e) => setPeriodId(e.target.value)} aria-label="Pay period">
              {closed.map((p) => <option key={p.id} value={p.id}>{formatDate(p.pay_date)} ({p.status === "open" ? "open, estimate" : p.status})</option>)}
            </select>
          </label>
        </div>
        {period && bank && (
          <div className="panel">
            <dl className="dl dl-wide">
              <div><dt>Credit date</dt><dd>{formatDate(period.pay_date)}</dd></div>
              <div><dt>From</dt><dd>{reg.payroll_bank ? `${bankName(reg.payroll_bank)}, account ending ${reg.payroll_account_no.slice(-4)}` : <span className="text-danger">Set the payroll bank in Employer registration</span>}</dd></div>
              <div><dt>To credit</dt><dd className="num">{peso(bank.lines.reduce((n, l) => n + l.net, 0))} to {bank.lines.length} accounts</dd></div>
              {bank.missing.length > 0 && <div><dt>No account</dt><dd><span className="text-danger">{bank.missing.length} {bank.missing.length === 1 ? "person has" : "people have"} no bank account</span>, so they're left out: {bank.missing.map((l, i) => <span key={l.employee.id}>{i ? ", " : ""}<Link href={`/employees/${l.employee.id}?tab=pay`}>{displayName(l.employee)}</Link> ({peso(l.net)})</span>)}. Pay them another way or add their account.</dd></div>}
            </dl>
            <div className="row-actions">
              <Button icon="download" variant="primary" disabled={!bank.lines.length} onClick={() => download("bank-file")}>Download bank file</Button>
              {period.status === "open" && <span className="muted small">This period is still open, so the amounts are estimates.</span>}
            </div>
          </div>
        )}
      </section>

      <section className="section">
        <h2>Before the first real filing</h2>
        <p className="muted">Run each file through the agency&apos;s own checker once: the BIR Alphalist Data Entry and Validation Module for the DAT files, the SSS R-3 validator, PhilHealth EPRS and Pag-IBIG eSRS. The layouts are listed in the docs, with what to change if an agency rejects one.</p>
      </section>

      {editing && <RegistrationDialog value={reg} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** The 13th month report's figures, and anyone rank-and-file who hasn't been paid. */
function ThirteenthSummary({ db, year, nowIso }: { db: Database; year: number; nowIso: string }) {
  const r = thirteenthReport(db, year, nowIso);
  return (
    <div className="detail-note">
      <p className="muted small">13th month pay for {year}: {peso(r.total)} to {r.recipients} of {r.totalEmployment} people ({r.rankAndFile} rank-and-file). Pay it by December 24; report it to DOLE by {formatDate(r.due)}.</p>
      {r.missing.length > 0 && (
        <p className="small text-warn">Not paid yet: {r.missing.map((x, i) => <span key={x.employee.id}>{i ? ", " : ""}<Link href={`/employees/${x.employee.id}?tab=pay`}>{displayName(x.employee)}</Link></span>)}. Every rank-and-file employee who worked at least a month in the year is owed it, including those who left (PD 851).</p>
      )}
    </div>
  );
}

function FilingTable({ db, rows, people, today, onDownload, showMissing, setShowMissing }: {
  db: Database; rows: FilingInfo[]; people: Database["employees"]; today: string;
  onDownload: (k: FilingKind, schedule?: 1 | 2) => void; showMissing: FilingKind | null; setShowMissing: (k: FilingKind | null) => void;
}) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th scope="col">Agency</th><th scope="col">File</th><th scope="col">Due</th><th scope="col">Ready</th><th scope="col" aria-label="Download" /></tr></thead>
        <tbody>
          {rows.map((f) => {
            const r = readiness(db, f.kind, people);
            const ok = !r.employer.length && !r.people.length;
            const late = f.due && f.due < today;
            return (
              <tr key={f.kind}>
                <td>{f.agency}</td>
                <td><strong>{f.title}</strong><div className="muted small">{f.what}</div>
                  {showMissing === f.kind && r.people.length > 0 && (
                    <ul className="small missing-list">
                      {r.people.map((p) => <li key={p.employee.id}><Link href={`/employees/${p.employee.id}?tab=pay`}>{displayName(p.employee)}</Link>: no {p.missing.join(", ")}</li>)}
                    </ul>
                  )}
                </td>
                <td className="num">{f.due ? formatDate(f.due) : ""}{late && <div className="muted small">passed</div>}</td>
                <td>
                  {ok ? <span className="check check-ok small"><Icon name="check" size={16} /> Ready</span> : (
                    <div className="small">
                      {r.employer.length > 0 && <div className="text-danger">Company: {r.employer.join(", ")}</div>}
                      {r.people.length > 0 && <button type="button" className="link-button" onClick={() => setShowMissing(showMissing === f.kind ? null : f.kind)}>{r.people.length} {r.people.length === 1 ? "person" : "people"} missing numbers</button>}
                    </div>
                  )}
                </td>
                <td className="r">
                  {f.kind === "sss-r3" ? (
                    <div className="row-actions"><Button size="sm" icon="download" onClick={() => onDownload(f.kind)}>R-3</Button><Button size="sm" icon="download" onClick={() => onDownload(f.kind, 2)}>SS and MPF</Button></div>
                  ) : f.kind === "bir-alphalist" ? (
                    <div className="row-actions"><Button size="sm" icon="download" onClick={() => onDownload(f.kind, 1)}>Schedule 1</Button><Button size="sm" icon="download" onClick={() => onDownload(f.kind, 2)}>Schedule 2</Button></div>
                  ) : <Button size="sm" icon="download" onClick={() => onDownload(f.kind)}>Download</Button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const REG_FIELDS: { key: keyof EmployerRegistration; label: string; hint?: string; span?: boolean }[] = [
  { key: "registered_name", label: "Registered name", hint: "As on the BIR Certificate of Registration", span: true },
  { key: "tin", label: "TIN", hint: "9 digits" }, { key: "branch_code", label: "Branch code", hint: "0000 for the head office" },
  { key: "rdo_code", label: "RDO code", hint: "3 digits" }, { key: "zip_code", label: "ZIP code" },
  { key: "address", label: "Registered address", span: true },
  { key: "sss_employer_no", label: "SSS employer number", hint: "10 digits" }, { key: "philhealth_employer_no", label: "PhilHealth employer number (PEN)", hint: "12 digits" },
  { key: "pagibig_employer_no", label: "Pag-IBIG employer ID", hint: "12 digits" }, { key: "payroll_account_no", label: "Company payroll account", hint: "The account the bank debits" },
  { key: "signatory_name", label: "Authorized signatory", hint: "Signs the 2316 and the 1601-C, and answers for the DOLE reports" }, { key: "signatory_title", label: "Signatory's title" },
  { key: "line_of_business", label: "Main product or line of business", hint: "For the DOLE 13th month report" }, { key: "contact_phone", label: "Contact phone", hint: "For the DOLE reports" },
];

function RegistrationDialog({ value, onClose }: { value: EmployerRegistration; onClose: () => void }) {
  const [f, setF] = useState(value);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const e = updateEmployerRegistration(f);
    if (Object.keys(e).length) return setErrors(e);
    onClose();
  };
  return (
    <Dialog wide title="Employer registration" description="The company's numbers with the BIR, SSS, PhilHealth and Pag-IBIG, and the payroll bank. Every filing uses them." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        {REG_FIELDS.map((x) => (
          <div key={x.key} className={x.span ? "span-2" : undefined}>
            <Field label={x.label} hint={errors[x.key] ? undefined : x.hint} error={errors[x.key]}>
              {(id, d) => <input id={id} aria-describedby={d} value={x.key === "tin" ? formatTin(f.tin) : f[x.key]} onChange={(e) => { setF({ ...f, [x.key]: e.target.value }); setErrors({ ...errors, [x.key]: "" }); }} />}
            </Field>
          </div>
        ))}
        <Field label="Payroll bank" error={errors.payroll_bank}>
          {(id, d) => (
            <select id={id} aria-describedby={d} value={f.payroll_bank} onChange={(e) => setF({ ...f, payroll_bank: e.target.value })}>
              <option value="">Choose a bank</option>
              {BANKS.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
            </select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}
