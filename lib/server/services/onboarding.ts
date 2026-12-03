// Onboarding checklists (docs/web-sign-in.md, step 2). Who may tick a task: admin and HR, the new hire's manager,
// whoever the task is assigned to, the new hire for their own tasks, and the buddy for buddy tasks.
import "server-only";

import { z } from "zod";
import type { Database, OnboardingTask } from "@/lib/types";
import { type Ctx, isPrivileged, requireScope, selfId } from "../context";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { parse } from "../validate";

const BUDDY_TASK = "Choose an onboarding buddy";

function caseOf(db: Database, caseId: string) {
  const kase = db.onboarding_cases.find((c) => c.id === caseId);
  if (!kase) throw notFound("Onboarding case");
  const hire = db.employees.find((e) => e.id === kase.employee_id);
  return { kase, hire };
}

/** Admin, HR, API keys with the scope, and the new hire's manager run the case. */
function runsCase(ctx: Ctx, db: Database, employeeId: string) {
  if (isPrivileged(ctx)) return true;
  return db.employees.find((e) => e.id === employeeId)?.manager_id === selfId(ctx);
}

function canTick(ctx: Ctx, db: Database, task: OnboardingTask) {
  const { kase } = caseOf(db, task.case_id);
  if (runsCase(ctx, db, kase.employee_id)) return true;
  const me = selfId(ctx);
  if (!me) return false;
  if (task.assignee_id === me) return true;
  if (task.owner_role === "new_hire" && kase.employee_id === me) return true;
  return task.owner_role === "buddy" && kase.buddy_id === me;
}

export const TaskDone = z.object({ done: z.boolean() }).strict();
export async function setTaskDone(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const { done } = parse(TaskDone, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const task = db.onboarding_tasks.find((t) => t.id === id);
  if (!task) throw notFound("Task");
  const { kase } = caseOf(db, task.case_id);
  if (!canTick(ctx, db, task)) {
    // People who can see the case get a reason; everyone else doesn't learn the task exists.
    if (kase.employee_id === selfId(ctx)) throw forbidden("This task is for someone else on the checklist.");
    throw notFound("Task");
  }
  if (kase.status !== "in_progress") throw conflict("This onboarding is closed.");
  const [row] = await ctx.repo.update("onboarding_tasks", "id", id, { completed_at: done ? task.completed_at ?? ctx.now : null });
  return row;
}

export const CasePatch = z.object({ buddy_id: z.string().nullable() }).strict();
/** Assigning a buddy also ticks the "Choose an onboarding buddy" task, so the two never disagree. */
export async function updateCase(ctx: Ctx, id: string, body: unknown) {
  requireScope(ctx, "employees:write");
  const { buddy_id } = parse(CasePatch, body);
  const db = await ctx.repo.snapshot(ctx.orgId);
  const { kase } = caseOf(db, id);
  if (!runsCase(ctx, db, kase.employee_id)) {
    if (kase.employee_id === selfId(ctx)) throw forbidden("Your manager or HR chooses your buddy.");
    throw notFound("Onboarding case");
  }
  if (kase.status !== "in_progress") throw conflict("This onboarding is closed.");
  if (buddy_id) {
    const buddy = db.employees.find((e) => e.id === buddy_id);
    if (!buddy || buddy.status === "offboarded") throw invalid({ buddy_id: "Choose someone who works here." });
    if (buddy_id === kase.employee_id) throw invalid({ buddy_id: "The new hire can't be their own buddy." });
  }
  const [row] = await ctx.repo.update("onboarding_cases", "id", id, { buddy_id });
  const task = db.onboarding_tasks.find((t) => t.case_id === id && t.title === BUDDY_TASK);
  if (task) await ctx.repo.update("onboarding_tasks", "id", task.id, { completed_at: buddy_id ? task.completed_at ?? ctx.now : null });
  return row;
}
