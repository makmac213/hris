"use client";

import { useState } from "react";
import { setStatutory, useDb } from "@/lib/store";
import { BANKS, bankName, formatPagibig, formatPhilhealth, formatSss, formatTin, statutoryOf, type StatutoryInput } from "@/lib/filings";
import type { Employee, Sex } from "@/lib/types";
import { Blank, Button, Dialog, Field } from "@/components/ui";

const mask = (s: string | null) => (s ? `ending ${s.slice(-4)}` : null);

/** Government numbers and the payroll bank account. Admin and HR edit; the person sees their own. */
export function StatutoryPanel({ employee, canEdit }: { employee: Employee; canEdit: boolean }) {
  const db = useDb();
  const [editing, setEditing] = useState(false);
  const s = statutoryOf(db, employee.id);
  const v = (x: string | null) => x || <Blank text="Not on file" />;
  return (
    <section className="panel">
      <div className="panel-head"><h2>Government numbers and bank</h2>{canEdit && <Button size="sm" onClick={() => setEditing(true)}>Edit</Button>}</div>
      <dl className="dl dl-wide">
        <div><dt>TIN</dt><dd className="num">{v(formatTin(s.tin))}</dd></div>
        <div><dt>SSS</dt><dd className="num">{v(formatSss(s.sss_no))}</dd></div>
        <div><dt>PhilHealth</dt><dd className="num">{v(formatPhilhealth(s.philhealth_no))}</dd></div>
        <div><dt>Pag-IBIG MID</dt><dd className="num">{v(formatPagibig(s.pagibig_mid))}</dd></div>
        <div><dt>Payroll account</dt><dd>{s.bank_account_no ? `${bankName(s.bank_code)}, ${mask(s.bank_account_no)}` : <Blank text="Not on file: pay day needs another way to pay" />}</dd></div>
      </dl>
      {!canEdit && <p className="muted small">If a number is wrong, tell HR. They keep these, because the remittances and your bank credit use them.</p>}
      {editing && <StatutoryDialog employee={employee} onClose={() => setEditing(false)} />}
    </section>
  );
}

function StatutoryDialog({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const db = useDb();
  const s = statutoryOf(db, employee.id);
  const [f, setF] = useState({
    middle_name: s.middle_name ?? "", sex: (s.sex ?? "") as Sex | "", tin: formatTin(s.tin), sss_no: formatSss(s.sss_no), philhealth_no: formatPhilhealth(s.philhealth_no),
    pagibig_mid: formatPagibig(s.pagibig_mid), bank_code: s.bank_code ?? "", bank_account_no: s.bank_account_no ?? "", bank_account_name: s.bank_account_name ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f, val: string) => { setF({ ...f, [k]: val }); setErrors({ ...errors, [k]: "" }); };
  const save = () => {
    const input: StatutoryInput = { ...f, sex: f.sex || null, bank_code: f.bank_code || null };
    const e = setStatutory(employee.id, input);
    if (Object.keys(e).length) return setErrors(e);
    onClose();
  };
  const text = (k: keyof typeof f, label: string, hint?: string) => (
    <Field label={label} hint={errors[k] ? undefined : hint} error={errors[k] || undefined}>
      {(id, d) => <input id={id} aria-describedby={d} inputMode={k.endsWith("name") ? undefined : "numeric"} autoComplete="off" value={f[k]} onChange={(e) => set(k, e.target.value)} />}
    </Field>
  );
  return (
    <Dialog wide title="Government numbers and bank" description="Used by the SSS, PhilHealth and Pag-IBIG files, the BIR alphalist and 2316, and the bank file. Only digits are kept." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        {text("middle_name", "Middle name", "As on government records")}
        <Field label="Sex" hint="As on the PhilHealth record" error={errors.sex || undefined}>
          {(id, d) => <select id={id} aria-describedby={d} value={f.sex} onChange={(e) => set("sex", e.target.value)}><option value="">Not given</option><option value="F">F</option><option value="M">M</option></select>}
        </Field>
        {text("tin", "TIN", "9 digits")}
        {text("sss_no", "SSS number", "10 digits")}
        {text("philhealth_no", "PhilHealth number", "12 digits")}
        {text("pagibig_mid", "Pag-IBIG MID", "12 digits")}
        <Field label="Bank" error={errors.bank_code || undefined}>
          {(id, d) => <select id={id} aria-describedby={d} value={f.bank_code} onChange={(e) => set("bank_code", e.target.value)}><option value="">No account</option>{BANKS.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select>}
        </Field>
        {text("bank_account_no", "Account number", "6 to 20 digits")}
        <div className="span-2">{text("bank_account_name", "Account name", "Only if the bank has a different name than the person's")}</div>
      </div>
    </Dialog>
  );
}
