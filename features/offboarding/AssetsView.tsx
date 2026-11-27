"use client";

import Link from "next/link";
import { useState } from "react";
import { saveAsset, today, useCurrentUser, useDb } from "@/lib/store";
import { ASSET_LABEL, type AssetInput } from "@/lib/offboarding";
import { displayName, formatDate } from "@/lib/format";
import type { Asset, AssetKind } from "@/lib/types";
import { Button, Dialog, EmptyState, Field, FilterSelect, PersonCell, SearchInput } from "@/components/ui";
import { peso } from "@/features/benefits/Claims";

/** Admin and HR: every company asset, who has it and since when. */
export function AssetsView() {
  const db = useDb();
  const { canManage } = useCurrentUser();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<AssetKind | "">("");
  const [editing, setEditing] = useState<Asset | "new" | null>(null);
  if (!canManage) return <div className="page"><EmptyState title="The asset register is for admin and HR" body="What you hold is under My employment." /></div>;
  const rows = db.assets
    .filter((a) => (!kind || a.kind === kind) && (!q || `${a.name} ${a.serial ?? ""} ${a.employee_id ? displayName(db.employees.find((e) => e.id === a.employee_id)!) : ""}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  const out = db.assets.filter((a) => a.employee_id);
  return (
    <div className="page page-xl">
      <nav className="crumbs" aria-label="Breadcrumb"><Link href="/offboarding">Offboarding</Link></nav>
      <header className="page-head">
        <div>
          <h1>Assets</h1>
          <p className="muted">{out.length} of {db.assets.length} issued, worth {peso(out.reduce((n, a) => n + a.value, 0))}. Each one held by someone who leaves becomes a return item on their clearance.</p>
        </div>
        <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>Add an asset</Button>
      </header>
      <div className="toolbar">
        <SearchInput value={q} onChange={setQ} label="Search assets" placeholder="Name, serial or person" />
        <div className="filters"><FilterSelect label="Kind" value={kind} onChange={setKind} allLabel="All kinds" options={(Object.keys(ASSET_LABEL) as AssetKind[]).map((k) => ({ value: k, label: ASSET_LABEL[k] }))} /></div>
      </div>
      {rows.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Asset</th><th>Serial</th><th className="num r">Value</th><th>With</th><th>Since</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {rows.map((a) => {
                const e = a.employee_id ? db.employees.find((x) => x.id === a.employee_id) : undefined;
                return (
                  <tr key={a.id}>
                    <td>{a.name}<span className="cell-sub">{ASSET_LABEL[a.kind]}</span></td>
                    <td className="num">{a.serial ?? <span className="muted">None</span>}</td>
                    <td className="num r">{peso(a.value)}</td>
                    <td>{e ? <Link href={`/employees/${e.id}`} className="row-anchor"><PersonCell person={e} sub={e.end_date ? `Leaves ${formatDate(e.end_date)}` : e.job_title} /></Link> : <span className="muted">In stock{a.returned_on ? `, back ${formatDate(a.returned_on)}` : ""}</span>}</td>
                    <td className="num">{a.issued_on ? formatDate(a.issued_on) : ""}</td>
                    <td className="r"><Button size="sm" variant="ghost" onClick={() => setEditing(a)}>{e ? "Change" : "Issue"}</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <EmptyState title="No assets" body="Add laptops, phones, headsets, IDs and access cards as you issue them." />}
      {editing && <AssetDialog a={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AssetDialog({ a, onClose }: { a: Asset | null; onClose: () => void }) {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const [f, setF] = useState<AssetInput>(a ? { kind: a.kind, name: a.name, serial: a.serial, value: a.value, employee_id: a.employee_id, issued_on: a.issued_on } : { kind: "laptop", name: "", serial: "", value: 0, employee_id: null, issued_on: null });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const people = db.employees.filter((e) => e.status !== "offboarded").sort((x, y) => displayName(x).localeCompare(displayName(y)));
  const moving = (f.employee_id || null) !== (a?.employee_id ?? null);
  const save = () => { const r = saveAsset(me.id, { ...f, id: a?.id }); if (Object.keys(r).length) setErrors(r); else onClose(); };
  return (
    <Dialog title={a ? a.name : "Add an asset"} description={a?.employee_id && moving ? "Moving it records the return from the person who has it now." : undefined} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        {errors.body && <p className="callout-warn span-2">{errors.body}</p>}
        <Field label="Kind">{(id, d) => <select id={id} aria-describedby={d} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AssetKind })}>{(Object.keys(ASSET_LABEL) as AssetKind[]).map((k) => <option key={k} value={k}>{ASSET_LABEL[k]}</option>)}</select>}</Field>
        <Field label="Name" error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} value={f.name} placeholder="ThinkPad T14 Gen 4" onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Serial number" error={errors.serial}>{(id, d) => <input id={id} aria-describedby={d} value={f.serial ?? ""} onChange={(e) => setF({ ...f, serial: e.target.value })} />}</Field>
        <Field label="Value" hint="What it would cost to replace." error={errors.value}>{(id, d) => <input id={id} aria-describedby={d} type="number" step="0.01" value={f.value || ""} onChange={(e) => setF({ ...f, value: Number(e.target.value) })} />}</Field>
        <Field label="With" error={errors.employee_id}>{(id, d) => <select id={id} aria-describedby={d} value={f.employee_id ?? ""} onChange={(e) => setF({ ...f, employee_id: e.target.value || null, issued_on: e.target.value ? today() : null })}><option value="">No one (in stock)</option>{people.map((e) => <option key={e.id} value={e.id}>{displayName(e)}</option>)}</select>}</Field>
        {f.employee_id && moving && <Field label="Issued on" error={errors.issued_on}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={f.issued_on ?? ""} onChange={(e) => setF({ ...f, issued_on: e.target.value })} />}</Field>}
      </div>
    </Dialog>
  );
}
