// CSV import of employees and compensation (docs/imports.md).
import "server-only";

import { z } from "zod";
import { changesetFor, importSummary, planImport } from "@/lib/import";
import { type Ctx, requirePrivileged } from "../context";
import { invalid } from "../errors";
import { parse } from "../validate";

export const ImportBody = z.object({
  csv: z.string().min(1),
  // On by default, so a script that forgets the flag only gets a preview.
  dry_run: z.boolean().default(true),
}).strict();

/** Checks the file and, unless it's a dry run, saves its good rows. Rows with errors are skipped and listed. */
export async function importEmployees(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const x = parse(ImportBody, body);
  const today = ctx.now.slice(0, 10);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const plan = planImport(db, x.csv, today);
  if (plan.fileErrors.length) throw invalid({ csv: plan.fileErrors.join(" ") });
  const summary = importSummary(plan);
  if (x.dry_run) return { dry_run: true, summary, new_departments: plan.newDepartments, ignored_columns: plan.ignoredColumns, rows: plan.rows };

  const cs = changesetFor(db, plan, { orgId: ctx.orgId, newId: (p) => ctx.repo.newId(p), today });
  // Parents first: departments, then people (managers in the file before the people they manage), then the rest.
  for (const d of cs.departments) await ctx.repo.insert("departments", d);
  const fresh = new Set(cs.employeesNew.map((e) => e.id));
  const pending = cs.employeesNew.map((e) => ({ ...e }));
  const later: { id: string; manager_id: string }[] = [];
  for (const e of pending) {
    if (e.manager_id && fresh.has(e.manager_id)) { later.push({ id: e.id, manager_id: e.manager_id }); e.manager_id = null; }
    await ctx.repo.insert("employees", e);
  }
  for (const l of later) await ctx.repo.update("employees", "id", l.id, { manager_id: l.manager_id });
  for (const u of cs.employeesUpdate) await ctx.repo.update("employees", "id", u.id, u.patch);
  for (const ev of cs.events) await ctx.repo.insert("employment_events", ev);
  for (const c of cs.compNew) await ctx.repo.insert("compensation", c);
  for (const u of cs.compUpdate) await ctx.repo.update("compensation", "id", u.id, u.patch);
  for (const s of cs.statutoryNew) await ctx.repo.insert("employee_statutory", s);
  for (const u of cs.statutoryUpdate) await ctx.repo.update("employee_statutory", "employee_id", u.employee_id, u.patch);
  return { dry_run: false, summary, new_departments: plan.newDepartments, ignored_columns: plan.ignoredColumns, rows: plan.rows };
}
