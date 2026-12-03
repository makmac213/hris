// Shift codes (docs/web-sign-in.md, step 2, part 5): add, make one the default, archive, and assign to people.
// Admin and HR. Codes are never deleted, so existing time records still make sense.
import "server-only";

import { z } from "zod";
import type { ShiftCode } from "@/lib/types";
import { type Ctx, requirePrivileged } from "../context";
import { conflict, invalid, notFound } from "../errors";
import { parse } from "../validate";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, like 08:00.");
const NewCode = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9-]{1,20}$/, "Letters, digits and dashes, up to 20."),
  name: z.string().trim().min(1).max(120), kind: z.enum(["whole_day", "half_day"]), start_time: time, end_time: time,
  break_minutes: z.number().int().min(0).max(240), timezone: z.string().default("Asia/Manila"), grace_minutes: z.number().int().min(0).max(120).default(0),
  source: z.enum(["uploaded", "manual"]).default("manual"),
}).strict();
export const AddShiftCodes = z.object({ codes: z.array(NewCode).min(1).max(200) }).strict();

export async function addShiftCodes(ctx: Ctx, body: unknown) {
  requirePrivileged(ctx, "employees:write");
  const { codes } = parse(AddShiftCodes, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const taken = new Set(db.shift_codes.map((s) => s.code.toLowerCase()));
  const out: ShiftCode[] = [];
  for (const c of codes) {
    if (taken.has(c.code.toLowerCase())) throw invalid({ code: `${c.code} is already a shift code.` });
    if (c.start_time === c.end_time) throw invalid({ end_time: `${c.code}: the shift has to end at a different time than it starts.` });
    try { new Intl.DateTimeFormat("en-US", { timeZone: c.timezone }); } catch { throw invalid({ timezone: "Not an IANA time zone, like Asia/Manila." }); }
    taken.add(c.code.toLowerCase());
    out.push({ ...c, id: ctx.repo.newId("sc"), organization_id: ctx.orgId, is_default: false, archived_at: null });
  }
  for (const row of out) await ctx.repo.insert("shift_codes", row);
  return { data: out };
}

async function load(ctx: Ctx, id: string) {
  requirePrivileged(ctx, "employees:write");
  const db = await ctx.repo.snapshot(ctx.orgId);
  const s = db.shift_codes.find((x) => x.id === id);
  if (!s) throw notFound("Shift code");
  return { db, s };
}

/** New hires get the default code. */
export async function makeDefault(ctx: Ctx, id: string) {
  const { db, s } = await load(ctx, id);
  if (s.archived_at) throw conflict("Restore the code before making it the default.");
  for (const x of db.shift_codes.filter((x) => x.is_default && x.id !== id)) await ctx.repo.update("shift_codes", "id", x.id, { is_default: false });
  return (await ctx.repo.update("shift_codes", "id", id, { is_default: true }))[0];
}

export const PatchShiftCode = z.object({ archived: z.boolean() }).strict();
/** Archiving keeps the code on people who have it until they're reassigned. */
export async function patchShiftCode(ctx: Ctx, id: string, body: unknown) {
  const { archived } = parse(PatchShiftCode, body);
  const { s } = await load(ctx, id);
  return (await ctx.repo.update("shift_codes", "id", id, { archived_at: archived ? s.archived_at ?? ctx.now : null, is_default: archived ? false : s.is_default }))[0];
}

export const AssignShift = z.object({ employee_ids: z.array(z.string()).min(1).max(500) }).strict();
export async function assignShift(ctx: Ctx, id: string, body: unknown) {
  const { employee_ids } = parse(AssignShift, body);
  const { db, s } = await load(ctx, id);
  if (s.archived_at) throw conflict("This code is archived. Restore it first.");
  const known = new Set(db.employees.map((e) => e.id));
  const missing = employee_ids.find((x) => !known.has(x));
  if (missing) throw invalid({ employee_ids: `Unknown employee ${missing}.` });
  for (const e of employee_ids) await ctx.repo.update("employees", "id", e, { shift_code_id: id });
  return { shift_code_id: id, assigned: employee_ids.length };
}
