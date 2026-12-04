// The /api/v1 route table. Each route is a thin wrapper over a service; the OpenAPI spec is built from this table.
import "server-only";

import { patchOf } from "./validate";
import type { ZodTypeAny } from "zod";
import type { Ctx } from "./context";
import * as emp from "./services/employees";
import * as time from "./services/time";
import * as req from "./services/requests";
import * as pay from "./services/payroll";
import * as org from "./services/org";
import * as sched from "./services/schedule";
import * as rep from "./services/reports";
import * as loans from "./services/loans";
import * as docs from "./services/documents";
import * as onb from "./services/onboarding";
import * as setup from "./services/paysetup";
import * as shifts from "./services/shifts";
import * as disc from "./services/discipline";
import * as perf from "./services/performance";
import * as rec from "./services/recruitment";
import * as ben from "./services/benefits";
import * as off from "./services/offboarding";
import * as saas from "./services/saas";
import * as fil from "./services/filings";
import * as mat from "./services/maternity";
import * as rot from "./services/rotations";
import * as imp from "./services/imports";

type Params = Record<string, string>;
export interface Route {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string; // e.g. /employees/{id}
  summary: string;
  tag: string;
  who: string;
  query?: ZodTypeAny;
  body?: ZodTypeAny;
  created?: boolean; // 201 on success
  accepted?: boolean; // 202: taken in, finished later (sign-up waits for the email link)
  /** Runs without the usual token check (sign-up, sign-in discovery). `run` isn't used. */
  open?: (body: unknown, now: string, req: Request) => Promise<unknown>;
  /** Still allowed while the account is read-only (recording time, billing). */
  whileReadOnly?: boolean;
  run: (ctx: Ctx, p: Params, query: Record<string, string>, body: unknown) => Promise<unknown>;
}

const requestRoutes = (kind: "overtime" | "correction" | "leave", plural: string, fileSchema: ZodTypeAny, file: (ctx: Ctx, b: unknown) => Promise<unknown>, label: string): Route[] => [
  { method: "GET", path: `/${plural}`, tag: "Requests", summary: `List ${label} requests`, who: "Own requests by default; scope=to_decide for an approver's queue", query: req.ListRequests, run: (c, _p, q) => req.listRequests(c, kind, q) },
  { method: "POST", path: `/${plural}`, tag: "Requests", summary: `File a ${label} request`, who: "The person", body: fileSchema, created: true, run: (c, _p, _q, b) => file(c, b) },
  { method: "POST", path: `/${plural}/{id}/decision`, tag: "Requests", summary: `Approve or reject a ${label} request`, who: "Their direct supervisor, or an approver role (admin always; HR and operations if turned on); never self", body: req.Decision, run: (c, p, _q, b) => req.decide(c, kind, p.id, b) },
  { method: "POST", path: `/${plural}/{id}/cancel`, tag: "Requests", summary: `Withdraw a pending ${label} request`, who: "The person who filed it", run: (c, p) => req.cancel(c, kind, p.id) },
];

export const ROUTES: Route[] = [
  { method: "GET", path: "/me", tag: "People", summary: "The caller: employee and role, or API key and scopes", who: "Anyone", run: (c) => emp.me(c) },
  { method: "GET", path: "/employees", tag: "People", summary: "List employees", who: "Anyone (directory fields); admin and HR see everything", query: emp.ListEmployees, run: (c, _p, q) => emp.listEmployees(c, q) },
  { method: "POST", path: "/employees", tag: "People", summary: "Hire: create an employee, onboarding and probation terms", who: "Admin, HR", body: emp.CreateEmployee, created: true, run: (c, _p, _q, b) => emp.createEmployee(c, b) },
  { method: "POST", path: "/imports/employees", tag: "People", summary: "Import people and pay from a CSV. Checks every row; dry_run (the default) only previews", who: "Admin, HR", body: imp.ImportBody, run: (c, _p, _q, b) => imp.importEmployees(c, b) },
  { method: "GET", path: "/employees/{id}", tag: "People", summary: "One employee, with legal status and alerts for admin and HR", who: "Anyone; private fields for self, admin and HR", run: (c, p) => emp.getEmployee(c, p.id) },
  { method: "PATCH", path: "/employees/{id}", tag: "People", summary: "Update job, manager, shift and employment terms", who: "Admin, HR", body: emp.UpdateEmployee, run: (c, p, _q, b) => emp.updateEmployee(c, p.id, b) },
  { method: "POST", path: "/employees/{id}/regularize", tag: "People", summary: "Make a probationary or contract employee regular", who: "Admin, HR", run: (c, p) => emp.regularize(c, p.id) },
  { method: "POST", path: "/employees/{id}/separation", tag: "People", summary: "Record the last day and reason for leaving", who: "Admin, HR", body: emp.Separation, run: (c, p, _q, b) => emp.separate(c, p.id, b) },
  { method: "GET", path: "/employees/{id}/final-pay", tag: "Payroll", summary: "Final pay statement; pass last_day and reason to preview", who: "Admin, HR", query: emp.Separation.partial(), run: (c, p, q) => emp.finalPayPreview(c, p.id, q) },
  { method: "GET", path: "/employees/{id}/leave-balances", tag: "Leave", summary: "Leave balances for a year", who: "Self, manager, admin, HR", run: (c, p, q) => emp.leaveBalances(c, p.id, q) },
  { method: "PATCH", path: "/onboarding-cases/{id}", tag: "People", summary: "Choose the new hire's onboarding buddy (also ticks that task)", who: "Admin, HR, the new hire's manager", body: onb.CasePatch, run: (c, p, _q, b) => onb.updateCase(c, p.id, b) },
  { method: "POST", path: "/onboarding-tasks/{id}/done", tag: "People", summary: "Tick or untick an onboarding task", who: "Admin, HR, the new hire's manager, the task's assignee, the new hire for their tasks, the buddy for buddy tasks", body: onb.TaskDone, run: (c, p, _q, b) => onb.setTaskDone(c, p.id, b) },
  { method: "GET", path: "/employees/{id}/documents", tag: "Documents", summary: "The 201 file: each requirement with its status, and every document", who: "The person, admin, HR", run: (c, p) => docs.getFile(c, p.id) },
  { method: "POST", path: "/employees/{id}/documents/uploads", tag: "Documents", summary: "Get a signed URL to upload a file (PDF, JPG or PNG, up to 10 MB). The server picks the path", who: "The person, admin, HR", body: docs.UploadBody, created: true, run: (c, p, _q, b) => docs.startUpload(c, p.id, b) },
  { method: "POST", path: "/employees/{id}/documents", tag: "Documents", summary: "Add a document from an upload_id once the file is uploaded. The server checks its real size and type. From the employee it waits for review", who: "The person (types that allow it), admin, HR", body: docs.NewDocument, created: true, run: (c, p, _q, b) => docs.addDocument(c, p.id, b) },
  { method: "GET", path: "/documents/{id}/download", tag: "Documents", summary: "A download link for the file that expires in 60 seconds", who: "The person, admin, HR. Never managers", run: (c, p) => docs.download(c, p.id) },
  { method: "POST", path: "/documents/{id}/review", tag: "Documents", summary: "Verify a document, or return it with a note", who: "Admin, HR (a person); never their own", body: docs.Review, run: (c, p, _q, b) => docs.review(c, p.id, b) },
  { method: "GET", path: "/document-types", tag: "Documents", summary: "The company's document types and their rules", who: "Anyone", run: (c) => docs.listTypes(c) },
  { method: "POST", path: "/document-types", tag: "Documents", summary: "Add a document type", who: "Admin, HR", body: docs.TypeBody, created: true, run: (c, _p, _q, b) => docs.createType(c, b) },
  { method: "PATCH", path: "/document-types/{id}", tag: "Documents", summary: "Change a document type", who: "Admin, HR", body: patchOf(docs.TypeBody), run: (c, p, _q, b) => docs.updateType(c, p.id, b) },
  { method: "GET", path: "/offense-types", tag: "Discipline", summary: "The code of conduct: offenses, gravity and penalty ladders", who: "Anyone", run: (c) => disc.listOffenses(c) },
  { method: "POST", path: "/offense-types", tag: "Discipline", summary: "Add an offense to the code of conduct", who: "Admin, HR", body: disc.OffenseBody, created: true, run: (c, _p, _q, b) => disc.createOffense(c, b) },
  { method: "PATCH", path: "/offense-types/{id}", tag: "Discipline", summary: "Change an offense", who: "Admin, HR", body: patchOf(disc.OffenseBody), run: (c, p, _q, b) => disc.updateOffense(c, p.id, b) },
  { method: "GET", path: "/cases", tag: "Discipline", summary: "Discipline cases. Filters: employee_id, state", who: "Admin and HR all; the person their own from the notice on; the reporting manager the state only", query: disc.ListCases, run: (c, _p, q) => disc.listCases(c, q) },
  { method: "POST", path: "/cases", tag: "Discipline", summary: "Report an incident", who: "The person's manager or anyone above, admin, HR", body: disc.ReportBody, created: true, run: (c, _p, _q, b) => disc.report(c, b) },
  { method: "GET", path: "/cases/{id}", tag: "Discipline", summary: "One case with its steps", who: "As for the list", run: (c, p) => disc.getCase(c, p.id) },
  { method: "POST", path: "/cases/{id}/nte", tag: "Discipline", summary: "Issue the notice to explain: at least 5 calendar days to answer", who: "Admin, HR; never their own case", body: disc.NteBody, run: (c, p, _q, b) => disc.issueNte(c, p.id, b) },
  { method: "POST", path: "/cases/{id}/extend", tag: "Discipline", summary: "Move the explanation due date later", who: "Admin, HR", body: disc.ExtendBody, run: (c, p, _q, b) => disc.extend(c, p.id, b) },
  { method: "POST", path: "/cases/{id}/explanation", tag: "Discipline", summary: "Submit the written explanation, and ask for a hearing", who: "The person; admin and HR record a paper one", body: disc.ExplanationBody, run: (c, p, _q, b) => disc.explain(c, p.id, b) },
  { method: "POST", path: "/cases/{id}/hearing", tag: "Discipline", summary: "Schedule the hearing, or record that it was held", who: "Admin, HR", body: disc.HearingBody, run: (c, p, _q, b) => disc.hearing(c, p.id, b) },
  { method: "POST", path: "/cases/{id}/preventive-suspension", tag: "Discipline", summary: "Keep the person away from work while the case runs. Unpaid up to 30 days, paid after", who: "Admin, HR", body: disc.PreventiveBody, run: (c, p, _q, b) => disc.preventive(c, p.id, b) },
  { method: "POST", path: "/cases/{id}/decision", tag: "Discipline", summary: "Issue the notice of decision: cleared, or a penalty the code of conduct allows", who: "Admin, HR; never their own case", body: disc.DecisionBody, run: (c, p, _q, b) => disc.decide(c, p.id, b) },
  { method: "POST", path: "/cases/{id}/drop", tag: "Discipline", summary: "Close a case without a decision", who: "Admin, HR", body: disc.DropBody, run: (c, p, _q, b) => disc.drop(c, p.id, b) },
  { method: "GET", path: "/review-cycles", tag: "Performance", summary: "Review cycles", who: "Anyone", run: (c) => perf.listCycles(c) },
  { method: "POST", path: "/review-cycles", tag: "Performance", summary: "Create a review cycle (a draft until launched)", who: "Admin, HR", body: perf.CycleBody, created: true, run: (c, _p, _q, b) => perf.createCycle(c, b) },
  { method: "PATCH", path: "/review-cycles/{id}", tag: "Performance", summary: "Change a cycle's name and dates (not once closed)", who: "Admin, HR", body: patchOf(perf.CycleBody), run: (c, p, _q, b) => perf.updateCycle(c, p.id, b) },
  { method: "POST", path: "/review-cycles/{id}/launch", tag: "Performance", summary: "Open the cycle and create a review for everyone in it. Run again to add people who joined", who: "Admin, HR", run: (c, p) => perf.launchCycle(c, p.id) },
  { method: "POST", path: "/review-cycles/{id}/close", tag: "Performance", summary: "Close the cycle", who: "Admin, HR", run: (c, p) => perf.closeCycle(c, p.id) },
  { method: "GET", path: "/competencies", tag: "Performance", summary: "Competencies and probation standards", who: "Anyone", run: (c) => perf.listCompetencies(c) },
  { method: "POST", path: "/competencies", tag: "Performance", summary: "Add a competency or probation standard", who: "Admin, HR", body: perf.CompetencyBody, created: true, run: (c, _p, _q, b) => perf.createCompetency(c, b) },
  { method: "PATCH", path: "/competencies/{id}", tag: "Performance", summary: "Change a competency", who: "Admin, HR", body: patchOf(perf.CompetencyBody), run: (c, p, _q, b) => perf.updateCompetency(c, p.id, b) },
  { method: "GET", path: "/goals", tag: "Performance", summary: "Goals. Filters: employee_id, cycle_id", who: "The person, their manager, admin, HR", query: perf.GoalsQuery, run: (c, _p, q) => perf.listGoals(c, q) },
  { method: "POST", path: "/goals", tag: "Performance", summary: "Add a goal; weights in a cycle add up to 100", who: "The person, their manager, admin, HR", body: perf.GoalBody, created: true, run: (c, _p, _q, b) => perf.createGoal(c, b) },
  { method: "PATCH", path: "/goals/{id}", tag: "Performance", summary: "Change a goal or its progress", who: "The person, their manager, admin, HR", body: patchOf(perf.GoalBody.omit({ employee_id: true, cycle_id: true })), run: (c, p, _q, b) => perf.updateGoal(c, p.id, b) },
  { method: "GET", path: "/reviews", tag: "Performance", summary: "Reviews. Filters: employee_id, cycle_id, kind, status. The person sees the manager's part once shared", who: "The person, their manager, admin, HR", query: perf.ReviewsQuery, run: (c, _p, q) => perf.listReviews(c, q) },
  { method: "POST", path: "/reviews", tag: "Performance", summary: "Start a probationary evaluation", who: "The manager, admin, HR", body: perf.StartBody, created: true, run: (c, _p, _q, b) => perf.startProbation(c, b) },
  { method: "GET", path: "/reviews/{id}", tag: "Performance", summary: "One review", who: "The person, their manager, admin, HR", run: (c, p) => perf.getReview(c, p.id) },
  { method: "POST", path: "/reviews/{id}/self", tag: "Performance", summary: "Submit the self review", who: "The person", body: perf.SelfBody, run: (c, p, _q, b) => perf.selfReview(c, p.id, b) },
  { method: "POST", path: "/reviews/{id}/manager", tag: "Performance", summary: "Submit the manager review; for probation, with a recommendation", who: "The manager, admin, HR", body: perf.ManagerBody, run: (c, p, _q, b) => perf.managerReview(c, p.id, b) },
  { method: "POST", path: "/reviews/{id}/share", tag: "Performance", summary: "Share the manager review with the person", who: "The manager, admin, HR", run: (c, p) => perf.share(c, p.id) },
  { method: "POST", path: "/reviews/{id}/acknowledge", tag: "Performance", summary: "Acknowledge a shared review, with an optional comment", who: "The person", body: perf.AckBody, run: (c, p, _q, b) => perf.acknowledge(c, p.id, b) },
  { method: "POST", path: "/reviews/{id}/probation-decision", tag: "Performance", summary: "Regularize, or end employment before probation ends", who: "Admin, HR; never their own", body: perf.DecisionBody, run: (c, p, _q, b) => perf.decide(c, p.id, b) },
  { method: "GET", path: "/probation", tag: "Performance", summary: "People on probation, their evaluation dates and what's needed", who: "Managers (their team), admin, HR", run: (c) => perf.probation(c) },
  { method: "GET", path: "/hmo-plans", tag: "Benefits", summary: "HMO plans", who: "Anyone", run: (c) => ben.listPlans(c) },
  { method: "POST", path: "/hmo-plans", tag: "Benefits", summary: "Add an HMO plan", who: "Admin, HR", body: ben.PlanBody, created: true, run: (c, _p, _q, b) => ben.createPlan(c, b) },
  { method: "PATCH", path: "/hmo-plans/{id}", tag: "Benefits", summary: "Change an HMO plan", who: "Admin, HR", body: patchOf(ben.PlanBody), run: (c, p, _q, b) => ben.updatePlan(c, p.id, b) },
  { method: "GET", path: "/hmo-enrollments", tag: "Benefits", summary: "Enrollments. Filter: employee_id. People see their own", who: "The person, admin, HR", query: ben.EnrollmentsQuery, run: (c, _p, q) => ben.listEnrollments(c, q) },
  { method: "POST", path: "/hmo-enrollments", tag: "Benefits", summary: "Enroll a person, or change their coverage (the current one ends the day before). Extra dependents need signed consent for the deduction", who: "Admin, HR", body: ben.EnrollmentBody, created: true, run: (c, _p, _q, b) => ben.enroll(c, b) },
  { method: "POST", path: "/hmo-enrollments/{id}/end", tag: "Benefits", summary: "End coverage and its deduction", who: "Admin, HR", body: ben.EndBody, run: (c, p, _q, b) => ben.endEnrollment(c, p.id, b) },
  { method: "GET", path: "/dependents", tag: "Benefits", summary: "Dependents. Filters: employee_id, status. Never shown to managers", who: "The person, admin, HR", query: ben.DependentsQuery, run: (c, _p, q) => ben.listDependents(c, q) },
  { method: "POST", path: "/dependents", tag: "Benefits", summary: "Declare a dependent; HR approves it", who: "The person, admin, HR", body: ben.DependentBody, created: true, run: (c, _p, _q, b) => ben.declare(c, b) },
  { method: "POST", path: "/dependents/{id}/decision", tag: "Benefits", summary: "Approve a dependent, or return it with what's missing", who: "Admin, HR; never their own", body: ben.DependentDecisionBody, run: (c, p, _q, b) => ben.decideDependent(c, p.id, b) },
  { method: "GET", path: "/claim-types", tag: "Benefits", summary: "Claim types and their limits", who: "Anyone", run: (c) => ben.listClaimTypes(c) },
  { method: "POST", path: "/claim-types", tag: "Benefits", summary: "Add a claim type", who: "Admin, HR", body: ben.ClaimTypeBody, created: true, run: (c, _p, _q, b) => ben.createClaimType(c, b) },
  { method: "PATCH", path: "/claim-types/{id}", tag: "Benefits", summary: "Change a claim type", who: "Admin, HR", body: patchOf(ben.ClaimTypeBody), run: (c, p, _q, b) => ben.updateClaimType(c, p.id, b) },
  { method: "GET", path: "/claims", tag: "Benefits", summary: "Claims. Filters: employee_id, status. Each has its state, including paid", who: "The person, their approvers, admin, HR", query: ben.ClaimsQuery, run: (c, _p, q) => ben.listClaims(c, q) },
  { method: "POST", path: "/claims", tag: "Benefits", summary: "File a claim, within the filing window and what's left of the limit", who: "Anyone, for themselves", body: ben.ClaimBody, created: true, run: (c, _p, _q, b) => ben.fileClaim(c, b) },
  { method: "GET", path: "/claims/{id}", tag: "Benefits", summary: "One claim", who: "The person, their approvers, admin, HR", run: (c, p) => ben.getClaim(c, p.id) },
  { method: "POST", path: "/claims/{id}/decision", tag: "Benefits", summary: "Approve all or part, or reject with a reason. Approved claims are paid with the next payroll, not taxed", who: "Their approvers; never their own", body: ben.ClaimDecisionBody, run: (c, p, _q, b) => ben.decideClaim(c, p.id, b) },
  { method: "POST", path: "/claims/{id}/cancel", tag: "Benefits", summary: "Cancel a claim before it's decided", who: "The person", run: (c, p) => ben.cancelClaim(c, p.id) },
  { method: "GET", path: "/benefits/{employee_id}", tag: "Benefits", summary: "One person's HMO coverage, dependents, claims, limits left and allowances", who: "The person, admin, HR", run: (c, p) => ben.personBenefits(c, p.employee_id) },
  { method: "GET", path: "/resignations", tag: "Offboarding", summary: "Resignations. Filter: status. People see their own, managers their team's", who: "The person, their manager, admin, HR", query: off.ResignationsQuery, run: (c, _p, q) => off.listResignations(c, q) },
  { method: "POST", path: "/resignations", tag: "Offboarding", summary: "Resign: the letter date and a last day at least 30 days after it (Art. 300), or ask for a shorter notice", who: "Anyone, for themselves", body: off.ResignationBody, created: true, run: (c, _p, _q, b) => off.fileResignation(c, b) },
  { method: "POST", path: "/resignations/{id}/accept", tag: "Offboarding", summary: "Accept and confirm the last day. Records the separation and opens the offboarding case. Under 30 days needs a waiver note", who: "Admin, HR; never their own", body: off.AcceptBody, run: (c, p, _q, b) => off.acceptResignation(c, p.id, b) },
  { method: "POST", path: "/resignations/{id}/withdraw", tag: "Offboarding", summary: "Withdraw a resignation before it's accepted", who: "The person, admin, HR", run: (c, p) => off.withdrawResignation(c, p.id) },
  { method: "GET", path: "/offboarding", tag: "Offboarding", summary: "Offboarding cases with clearance progress and what's left. Filter: status (open, closed)", who: "Admin, HR; managers their team's; the person their own", query: off.CasesQuery, run: (c, _p, q) => off.listCases(c, q) },
  { method: "POST", path: "/offboarding", tag: "Offboarding", summary: "Start a case for a separation recorded without one", who: "Admin, HR", body: off.StartBody, created: true, run: (c, _p, _q, b) => off.startCase(c, b) },
  { method: "GET", path: "/offboarding/{id}", tag: "Offboarding", summary: "One case: clearance items, assets, loans and open claims, the deadlines", who: "Admin, HR; their manager and the person see what's left", run: (c, p) => off.getCase(c, p.id) },
  { method: "POST", path: "/offboarding/{id}/items/{item_id}", tag: "Offboarding", summary: "Tick or untick a clearance item. A return item records the asset as returned. The case closes when nothing is left", who: "The item's owner", body: off.TickBody, run: (c, p, _q, b) => off.tick(c, p.id, p.item_id, b) },
  { method: "POST", path: "/offboarding/{id}/final-pay", tag: "Offboarding", summary: "Record final pay released: the date and amount. Due within 30 days of the last day, whatever the clearance (LA 06-20)", who: "Admin, HR", body: off.FinalPayBody, run: (c, p, _q, b) => off.recordFinalPay(c, p.id, b) },
  { method: "POST", path: "/offboarding/{id}/form-2316", tag: "Offboarding", summary: "Record BIR Form 2316 given", who: "Admin, HR", body: off.Form2316Body, run: (c, p, _q, b) => off.record2316(c, p.id, b) },
  { method: "POST", path: "/offboarding/{id}/exit-interview", tag: "Offboarding", summary: "Save exit interview notes. Only admin and HR see them", who: "Admin, HR", body: off.ExitInterviewBody, run: (c, p, _q, b) => off.saveExitInterview(c, p.id, b) },
  { method: "GET", path: "/assets", tag: "Offboarding", summary: "The asset register. Filter: employee_id. People see what they hold", who: "Admin, HR; the person their own", query: off.AssetsQuery, run: (c, _p, q) => off.listAssets(c, q) },
  { method: "POST", path: "/assets", tag: "Offboarding", summary: "Add an asset, optionally issued to someone", who: "Admin, HR", body: off.AssetBody, created: true, run: (c, _p, _q, b) => off.createAsset(c, b) },
  { method: "PATCH", path: "/assets/{id}", tag: "Offboarding", summary: "Change an asset. Moving it to someone else, or to no one, records the return", who: "Admin, HR", body: patchOf(off.AssetBody), run: (c, p, _q, b) => off.updateAsset(c, p.id, b) },
  { method: "GET", path: "/coe-requests", tag: "Offboarding", summary: "Certificate of employment requests, each with its due date (3 days, LA 06-20). Filters: employee_id, status", who: "The person, admin, HR", query: off.CoeQuery, run: (c, _p, q) => off.listCoe(c, q) },
  { method: "POST", path: "/coe-requests", tag: "Offboarding", summary: "Ask for a certificate: the purpose and whether to state pay. HR records requests for former employees with employee_id", who: "Anyone, for themselves; admin, HR for anyone", body: off.CoeBody, created: true, run: (c, _p, _q, b) => off.requestCoe(c, b) },
  { method: "POST", path: "/coe-requests/{id}/issue", tag: "Offboarding", summary: "Issue the certificate: numbered, positions and dates, pay only if asked, never the reason for leaving", who: "Admin, HR", run: (c, p) => off.issueCoe(c, p.id) },
  { method: "POST", path: "/signup", tag: "Account", summary: "Ask to start a company. Always answers 202 and emails a link; nothing is created until the link is opened. No token", who: "Anyone", body: saas.SignupBody, accepted: true, open: (b, now) => saas.signup(b, now), run: async () => null },
  { method: "POST", path: "/signup/confirm", tag: "Account", summary: "Finish sign-up from the emailed link: creates the company on a 30-day Plus trial, with its first admin and the Philippine defaults. Send the session from that link as the Bearer token", who: "The person who opened the link", body: saas.ConfirmSignupBody, created: true, open: (b, now, r) => saas.confirmSignup(b, now, r.headers.get("authorization")), run: async () => null },
  { method: "POST", path: "/auth/discover", tag: "Account", summary: "How an email signs in: single sign-on with a provider, or a password. Never says whether the email exists. No token", who: "Anyone", body: saas.DiscoverBody, open: (b) => saas.discoverSignIn(b), run: async () => null },
  { method: "GET", path: "/organization", tag: "Account", summary: "The company: name, plan, account state, and for admin and HR the banner to show", who: "Everyone in it", run: (c) => saas.getOrganization(c) },
  { method: "PATCH", path: "/organization", tag: "Account", summary: "Change the company's name, registered name, TIN or billing email", who: "Admin", body: saas.OrganizationBody, run: (c, _p, _q, b) => saas.updateOrganization(c, b) },
  { method: "GET", path: "/privacy-notice", tag: "Account", summary: "The company's privacy notice: what is collected, why, who receives it, how long it's kept, and the DPO", who: "Everyone in it", run: (c) => saas.getPrivacyNotice(c) },
  { method: "PUT", path: "/me/privacy-ack", tag: "Account", summary: "Acknowledge the privacy notice (recorded once)", who: "The person", run: (c) => saas.acknowledgePrivacy(c) },
  { method: "GET", path: "/organization/sso", tag: "Account", summary: "Sign-in settings and domains, with each domain's TXT record", who: "Admin", run: (c) => saas.getSso(c) },
  { method: "PUT", path: "/organization/sso", tag: "Account", summary: "Choose the provider; require single sign-on (Plus, and only from an email on a verified domain)", who: "Admin", body: saas.SsoBody, run: (c, _p, _q, b) => saas.putSso(c, b) },
  { method: "POST", path: "/organization/sso/domains", tag: "Account", summary: "Claim an email domain. Returns the TXT record to add", who: "Admin", body: saas.DomainBody, created: true, run: (c, _p, _q, b) => saas.addDomain(c, b) },
  { method: "DELETE", path: "/organization/sso/domains/{domain}", tag: "Account", summary: "Remove a domain (not the last verified one while single sign-on is on)", who: "Admin", run: (c, p) => saas.removeDomain(c, p.domain) },
  { method: "POST", path: "/organization/sso/domains/{domain}/verify", tag: "Account", summary: "Check the domain's TXT record and verify it", who: "Admin", run: (c, p) => saas.verifyDomain(c, p.domain) },
  { method: "GET", path: "/billing", tag: "Account", summary: "Plan, account state, this month so far and invoices", who: "Admin", whileReadOnly: true, run: (c) => saas.getBilling(c) },
  { method: "PUT", path: "/billing/plan", tag: "Account", summary: "Choose a plan: at once in the trial, otherwise from the next invoice", who: "Admin", body: saas.PlanBody, whileReadOnly: true, run: (c, _p, _q, b) => saas.putPlan(c, b) },
  { method: "GET", path: "/billing/invoices", tag: "Account", summary: "Invoices, newest first", who: "Admin", whileReadOnly: true, run: (c) => saas.listInvoices(c) },
  { method: "GET", path: "/announcements", tag: "Announcements", summary: "Your announcements, pinned first, with when you read and acknowledged each. all=true: every one with read counts (admin, HR)", who: "Everyone", query: saas.AnnouncementsQuery, run: (c, _p, q) => saas.listAnnouncements(c, q) },
  { method: "POST", path: "/announcements", tag: "Announcements", summary: "Post or schedule an announcement for everyone or chosen branches, departments and clients", who: "Admin, HR", body: saas.AnnouncementBody, created: true, run: (c, _p, _q, b) => saas.createAnnouncement(c, b) },
  { method: "PATCH", path: "/announcements/{id}", tag: "Announcements", summary: "Change, pin, expire or publish a draft", who: "Admin, HR", body: patchOf(saas.AnnouncementBody), run: (c, p, _q, b) => saas.updateAnnouncement(c, p.id, b) },
  { method: "POST", path: "/announcements/{id}/read", tag: "Announcements", summary: "Mark it read", who: "Its audience", whileReadOnly: true, run: (c, p) => saas.markRead(c, p.id) },
  { method: "POST", path: "/announcements/{id}/acknowledge", tag: "Announcements", summary: "Acknowledge it, when it asks", who: "Its audience", whileReadOnly: true, run: (c, p) => saas.acknowledge(c, p.id) },
  { method: "GET", path: "/announcements/{id}/receipts", tag: "Announcements", summary: "How many of its audience read and acknowledged it, and who hasn't", who: "Admin, HR", run: (c, p) => saas.receipts(c, p.id) },
  { method: "GET", path: "/openings", tag: "Recruitment", summary: "Openings. Everyone sees open roles without pay; admin, HR and the hiring manager see theirs in full, with counts by stage", who: "Anyone", query: rec.OpeningsQuery, run: (c, _p, q) => rec.listOpenings(c, q) },
  { method: "POST", path: "/openings", tag: "Recruitment", summary: "Create an opening (admin, HR: open) or request one for your own team (managers). Refuses age limits (RA 10911) and pay below minimum wage", who: "Admin, HR; managers request", body: rec.OpeningBody, created: true, run: (c, _p, _q, b) => rec.createOpening(c, b) },
  { method: "GET", path: "/openings/{id}", tag: "Recruitment", summary: "One opening", who: "Anyone, for open roles", run: (c, p) => rec.getOpening(c, p.id) },
  { method: "PATCH", path: "/openings/{id}", tag: "Recruitment", summary: "Change an opening, or put it on hold, reopen or close it", who: "Admin, HR", body: rec.OpeningPatch, run: (c, p, _q, b) => rec.updateOpening(c, p.id, b) },
  { method: "POST", path: "/openings/{id}/approve", tag: "Recruitment", summary: "Approve a manager's request; it opens", who: "Admin, HR", run: (c, p) => rec.approveOpening(c, p.id) },
  { method: "GET", path: "/applications", tag: "Recruitment", summary: "Applications. Filters: opening_id, stage. Interviewers see theirs", who: "Admin, HR, the hiring manager, interviewers", query: rec.ApplicationsQuery, run: (c, _p, q) => rec.listApplications(c, q) },
  { method: "POST", path: "/applications", tag: "Recruitment", summary: "Add a candidate to an opening; an existing candidate is matched by email", who: "Admin, HR, the hiring manager", body: rec.ApplicationBody, created: true, run: (c, _p, _q, b) => rec.createApplication(c, b) },
  { method: "GET", path: "/applications/{id}", tag: "Recruitment", summary: "One application with the candidate, stage history, interviews and offer", who: "Admin, HR, the hiring manager, its interviewers", run: (c, p) => rec.getApplication(c, p.id) },
  { method: "POST", path: "/applications/{id}/stage", tag: "Recruitment", summary: "Move to applied, screening or interview, or reject or withdraw with a reason", who: "Admin, HR, the hiring manager", body: rec.StageBody, run: (c, p, _q, b) => rec.moveStage(c, p.id, b) },
  { method: "POST", path: "/applications/{id}/interviews", tag: "Recruitment", summary: "Schedule an interview with one interviewer", who: "Admin, HR, the hiring manager", body: rec.InterviewBody, created: true, run: (c, p, _q, b) => rec.scheduleInterview(c, p.id, b) },
  { method: "POST", path: "/interviews/{id}/feedback", tag: "Recruitment", summary: "Rating, recommendation and notes after the interview", who: "The interviewer", body: rec.FeedbackBody, run: (c, p, _q, b) => rec.feedback(c, p.id, b) },
  { method: "POST", path: "/applications/{id}/offer", tag: "Recruitment", summary: "Make an offer. Needs interview feedback; salary within the opening's range and above minimum wage", who: "Admin, HR", body: rec.OfferBody, run: (c, p, _q, b) => rec.offer(c, p.id, b) },
  { method: "POST", path: "/applications/{id}/offer-response", tag: "Recruitment", summary: "Record the candidate's answer to the offer", who: "Admin, HR", body: rec.OfferResponseBody, run: (c, p, _q, b) => rec.offerResponse(c, p.id, b) },
  { method: "POST", path: "/applications/{id}/hire", tag: "Recruitment", summary: "Create the employee and their onboarding from an accepted offer. Fills the opening at headcount", who: "Admin, HR", run: (c, p) => rec.hire(c, p.id) },
  { method: "POST", path: "/referrals", tag: "Recruitment", summary: "Refer someone for an open role", who: "Anyone", body: rec.ReferralBody, created: true, run: (c, _p, _q, b) => rec.refer(c, b) },
  { method: "GET", path: "/referrals", tag: "Recruitment", summary: "My referrals and their stage", who: "Anyone", run: (c) => rec.myReferrals(c) },
  { method: "POST", path: "/candidates/anonymize", tag: "Recruitment", summary: "Anonymize applicants past the 12-month retention (RA 10173). The daily job runs it too", who: "Admin, HR", run: (c) => rec.anonymize(c) },
  { method: "GET", path: "/document-alerts", tag: "Documents", summary: "Overdue, returned, expiring, expired and waiting for review, across the company", who: "Admin, HR", query: docs.AlertsQuery, run: (c, _p, q) => docs.alerts(c, q) },
  { method: "POST", path: "/document-alerts/run", tag: "Documents", summary: "Send the expiry notifications that are due (for a daily job)", who: "Admin, HR, API key with employees:write", run: (c) => docs.runAlerts(c) },
  { method: "GET", path: "/departments", tag: "Organization", summary: "Departments, with headcount", who: "Anyone", run: (c) => org.listDepartments(c) },
  { method: "POST", path: "/departments", tag: "Organization", summary: "Add a department", who: "Admin, HR", body: org.SaveDepartment, created: true, run: (c, _p, _q, b) => org.createDepartment(c, b) },
  { method: "PATCH", path: "/departments/{id}", tag: "Organization", summary: "Rename a department or change its head", who: "Admin, HR", body: patchOf(org.SaveDepartment), run: (c, p, _q, b) => org.updateDepartment(c, p.id, b) },
  { method: "DELETE", path: "/departments/{id}", tag: "Organization", summary: "Delete an empty department", who: "Admin, HR", run: (c, p) => org.removeUnit(c, "department", p.id) },
  { method: "POST", path: "/departments/{id}/members", tag: "Organization", summary: "Move people into a department (logged as a transfer)", who: "Admin, HR", body: org.Assign, run: (c, p, _q, b) => org.assignTo(c, "department", p.id, b) },
  { method: "GET", path: "/branches", tag: "Organization", summary: "Branches (offices and sites), with headcount", who: "Anyone", run: (c) => org.listBranches(c) },
  { method: "POST", path: "/branches", tag: "Organization", summary: "Add a branch", who: "Admin, HR", body: org.SaveBranch, created: true, run: (c, _p, _q, b) => org.createBranch(c, b) },
  { method: "PATCH", path: "/branches/{id}", tag: "Organization", summary: "Change a branch", who: "Admin, HR", body: patchOf(org.SaveBranch), run: (c, p, _q, b) => org.updateBranch(c, p.id, b) },
  { method: "DELETE", path: "/branches/{id}", tag: "Organization", summary: "Delete an empty branch", who: "Admin, HR", run: (c, p) => org.removeUnit(c, "branch", p.id) },
  { method: "POST", path: "/branches/{id}/members", tag: "Organization", summary: "Move people to a branch", who: "Admin, HR", body: org.Assign, run: (c, p, _q, b) => org.assignTo(c, "branch", p.id, b) },
  { method: "GET", path: "/clients", tag: "Organization", summary: "Client accounts, with headcount; include_archived=true for all", who: "Anyone", run: (c, _p, q) => org.listClients(c, q) },
  { method: "POST", path: "/clients", tag: "Organization", summary: "Add a client account", who: "Admin, HR", body: org.SaveClient, created: true, run: (c, _p, _q, b) => org.createClient(c, b) },
  { method: "PATCH", path: "/clients/{id}", tag: "Organization", summary: "Change or archive a client (archiving takes everyone off it)", who: "Admin, HR", body: org.UpdateClient, run: (c, p, _q, b) => org.updateClient(c, p.id, b) },
  { method: "POST", path: "/clients/{id}/members", tag: "Organization", summary: "Put people on a client account", who: "Admin, HR", body: org.Assign, run: (c, p, _q, b) => org.assignTo(c, "client", p.id, b) },
  { method: "DELETE", path: "/clients/{id}/members", tag: "Organization", summary: "Take people off a client account", who: "Admin, HR", body: org.Assign, run: (c, p, _q, b) => org.unassignClient(c, p.id, b) },
  { method: "GET", path: "/reports", tag: "Reports", summary: "The reports the caller can run, with their filters", who: "Anyone (the list depends on role)", run: (c) => rep.listReports(c) },
  { method: "GET", path: "/reports/{key}", tag: "Reports", summary: "Run a report. Filters as query parameters; format=csv returns text/csv", who: "Depends on the report: see docs/reports.md", run: (c, p, q) => rep.getReport(c, p.key, q) },
  { method: "GET", path: "/approval-settings", tag: "Requests", summary: "Which roles approve requests, besides each person's direct supervisor", who: "Anyone", run: (c) => req.getApprovalSettings(c) },
  { method: "PATCH", path: "/approval-settings", tag: "Requests", summary: "Turn HR or operations on or off as approvers (admin always approves)", who: "Admin, HR", body: req.ApprovalSettingsBody, run: (c, _p, _q, b) => req.putApprovalSettings(c, b) },
  { method: "GET", path: "/approvers", tag: "Requests", summary: "Who can decide a person's leave, overtime and correction requests", who: "The person, their supervisor, approvers, admin and HR", query: req.ApproversQuery, run: (c, _p, q) => req.getApprovers(c, q) },
  { method: "GET", path: "/schedule", tag: "Schedule", summary: "The schedule: each person's shift, leave and coverage gaps per day (up to 42 days)", who: "Operations, admin, HR: everyone; managers: their team; others: themselves", query: sched.ScheduleQuery, run: (c, _p, q) => sched.getSchedule(c, q) },
  { method: "PUT", path: "/schedule", tag: "Schedule", summary: "Assign shifts or rest days; refused on approved leave, warned on pending leave", who: "Operations, admin, HR", body: sched.PutSchedule, run: (c, _p, _q, b) => sched.putSchedule(c, b) },
  { method: "DELETE", path: "/schedule", tag: "Schedule", summary: "Put days back on each person's default shift", who: "Operations, admin, HR", body: sched.ResetSchedule, run: (c, _p, _q, b) => sched.resetSchedule(c, b) },
  { method: "GET", path: "/schedule/gaps", tag: "Schedule", summary: "Scheduled shifts that approved leave left uncovered", who: "Operations, admin, HR; managers for their team", query: sched.GapsQuery, run: (c, _p, q) => sched.getGaps(c, q) },
  { method: "GET", path: "/shift-patterns", tag: "Schedule", summary: "Shift rotations: repeating cycles of shifts and rest days", who: "Anyone who can read the schedule", query: rot.PatternQuery, run: (c, _p, q) => rot.listPatterns(c, q) },
  { method: "POST", path: "/shift-patterns", tag: "Schedule", summary: "Add a rotation: one shift code or null (rest) per day, 1 to 28 days", who: "Operations, admin, HR", body: rot.PatternBody, created: true, run: (c, _p, _q, b) => rot.createPattern(c, b) },
  { method: "PATCH", path: "/shift-patterns/{id}", tag: "Schedule", summary: "Rename, change the days, archive or restore a rotation", who: "Operations, admin, HR", body: rot.PatternPatch, run: (c, p, _q, b) => rot.patchPattern(c, p.id, b) },
  { method: "POST", path: "/shift-patterns/{id}/apply", tag: "Schedule", summary: "Schedule people on a rotation over a date range, optionally staggered; days that can't be scheduled are skipped and listed. dry_run previews", who: "Operations, admin, HR", body: rot.ApplyBody, run: (c, p, _q, b) => rot.applyPattern(c, p.id, b) },
  { method: "PUT", path: "/schedule/rest-days", tag: "Schedule", summary: "Set people's default rest days (0 Sunday to 6 Saturday; null for Saturday and Sunday)", who: "Operations, admin, HR", body: rot.RestDaysBody, run: (c, _p, _q, b) => rot.putRestDays(c, b) },
  { method: "GET", path: "/holidays", tag: "Time", summary: "Holidays, nationwide and local by branch", who: "Anyone signed in", query: rot.HolidayQuery, run: (c, _p, q) => rot.listHolidays(c, q) },
  { method: "POST", path: "/holidays", tag: "Time", summary: "Add a holiday: nationwide, or local to some branches (location_ids)", who: "Admin, HR", body: rot.HolidayBody, created: true, run: (c, _p, _q, b) => rot.createHoliday(c, b) },
  { method: "PATCH", path: "/holidays/{id}", tag: "Time", summary: "Change a holiday; refused when payroll for its date is finalized", who: "Admin, HR", body: rot.HolidayPatch, run: (c, p, _q, b) => rot.patchHoliday(c, p.id, b) },
  { method: "DELETE", path: "/holidays/{id}", tag: "Time", summary: "Remove a holiday; refused when payroll for its date is finalized", who: "Admin, HR", run: (c, p) => rot.deleteHoliday(c, p.id) },
  { method: "GET", path: "/schedule/settings", tag: "Schedule", summary: "How far ahead shifts can be scheduled, and the short-notice threshold", who: "Anyone", run: (c) => sched.getSettings(c) },
  { method: "PATCH", path: "/schedule/settings", tag: "Schedule", summary: "Change the scheduling window or short-notice threshold", who: "Operations, admin, HR", body: sched.Settings, run: (c, _p, _q, b) => sched.putSettings(c, b) },
  { method: "GET", path: "/notifications", tag: "Notifications", summary: "Your notifications, newest first", who: "The person", query: sched.ListNotifications, run: (c, _p, q) => sched.listNotifications(c, q) },
  { method: "POST", path: "/notifications/read", tag: "Notifications", summary: "Mark notifications read (all, or the ids given)", who: "The person", body: sched.MarkRead, run: (c, _p, _q, b) => sched.markRead(c, b) },
  { method: "GET", path: "/shift-codes", tag: "Time", summary: "Active shift codes", who: "Anyone", run: (c) => pay.shiftCodes(c) },
  { method: "POST", path: "/shift-codes", tag: "Time", summary: "Add shift codes (one, or a batch from a CSV)", who: "Admin, HR", body: shifts.AddShiftCodes, created: true, run: (c, _p, _q, b) => shifts.addShiftCodes(c, b) },
  { method: "PATCH", path: "/shift-codes/{id}", tag: "Time", summary: "Archive or restore a shift code (people keep it until reassigned)", who: "Admin, HR", body: shifts.PatchShiftCode, run: (c, p, _q, b) => shifts.patchShiftCode(c, p.id, b) },
  { method: "POST", path: "/shift-codes/{id}/default", tag: "Time", summary: "Make it the code new hires get", who: "Admin, HR", run: (c, p) => shifts.makeDefault(c, p.id) },
  { method: "POST", path: "/shift-codes/{id}/members", tag: "Time", summary: "Give people this shift code", who: "Admin, HR", body: shifts.AssignShift, run: (c, p, _q, b) => shifts.assignShift(c, p.id, b) },
  { method: "GET", path: "/time-records", tag: "Time", summary: "Time records", who: "Self, manager (team), admin, HR", query: time.ListTimeRecords, run: (c, _p, q) => time.listTimeRecords(c, q) },
  { method: "GET", path: "/time-records/{id}/photo", tag: "Time", summary: "A link to the record's photo that works for 60 seconds", who: "Self, manager (team), admin, HR", run: (c, p) => time.photoUrl(c, p.id) },
  { method: "POST", path: "/time-records/photos", whileReadOnly: true, tag: "Time", summary: "Get a signed URL to upload a time photo (JPG, PNG or WebP, up to 2 MB). Send the photo_path you get back with the time record", who: "The person; devices with an API key (time:write) name the employee", body: time.PhotoUploadBody, created: true, run: (c, _p, _q, b) => time.startPhotoUpload(c, b) },
  { method: "GET", path: "/time-records/flagged", tag: "Time", summary: "Punches flagged for review: outside the office, weak GPS, or a face that didn't match or couldn't be compared", who: "Admin, HR; managers for their reports", query: time.ReviewQuery, run: (c, _p, q) => time.listFlagged(c, q) },
  { method: "POST", path: "/time-records/{id}/review", tag: "Time", summary: "Mark a flagged punch as fine or a problem (with a note)", who: "Admin, HR; managers for their reports; never their own", body: time.ReviewBody, run: (c, p, _q, b) => time.reviewPunch(c, p.id, b) },
  { method: "GET", path: "/extra-time", tag: "Requests", summary: "Days with time recorded outside the schedule and no approved overtime, for the people you approve. Each must be decided before payroll is finalized", who: "Their direct supervisor, or an approver role", run: (c) => req.listExtraTime(c) },
  { method: "POST", path: "/extra-time/decision", tag: "Requests", summary: "Pay a day's time outside the schedule as overtime (creates an approved request), or record why it wasn't work", who: "Their direct supervisor, or an approver role; never self", body: req.ExtraTimeBody, run: (c, _p, _q, b) => req.decideExtraTime(c, b) },
  { method: "POST", path: "/time-records/purge-photos", tag: "Time", summary: "Delete time photos past the retention period (the time and position stay). Keeps reference photos, unreviewed flagged punches and days with a pending correction", who: "Admin, HR", run: (c) => time.purgeTimePhotos(c) },
  { method: "PUT", path: "/me/face-consent", tag: "Time", summary: "Agree to face matching on your time photos, or withdraw (removes your reference photo)", who: "The person", body: time.ConsentBody, run: (c, _p, _q, b) => time.setFaceConsent(c, b) },
  { method: "PUT", path: "/employees/{id}/face-reference", tag: "Time", summary: "Use one of the person's punch photos as their face reference, or clear it (null)", who: "Admin, HR; never their own", body: time.ReferenceBody, run: (c, p, _q, b) => time.setFaceReference(c, p.id, b) },
  { method: "GET", path: "/employees/{id}/face-reference", tag: "Time", summary: "A link to the reference photo that works for 60 seconds", who: "The person; whoever reviews their punches", run: (c, p) => time.referenceUrl(c, p.id) },
  { method: "GET", path: "/timekeeping-settings", tag: "Time", summary: "Geofence mode, radius and GPS accuracy; face matching and its threshold", who: "Anyone signed in", run: (c) => time.getTimekeeping(c) },
  { method: "PATCH", path: "/timekeeping-settings", tag: "Time", summary: "Change the geofence and face matching settings", who: "Admin, HR", body: time.TimekeepingBody, run: (c, _p, _q, b) => time.putTimekeeping(c, b) },
  { method: "POST", path: "/time-records", whileReadOnly: true, tag: "Time", summary: "Record a time in or out (server time; photo and GPS required)", who: "The person; devices with an API key (time:write)", body: time.CreateTimeRecord, created: true, run: (c, _p, _q, b) => time.createTimeRecord(c, b) },
  ...requestRoutes("overtime", "overtime-requests", req.FileOvertime, req.fileOvertime, "overtime"),
  ...requestRoutes("correction", "correction-requests", req.FileCorrection, req.fileCorrection, "time correction"),
  { method: "GET", path: "/leave-types", tag: "Leave", summary: "Leave policies, statutory and company", who: "Anyone", run: (c) => pay.leaveTypes(c) },
  { method: "POST", path: "/leave-types", tag: "Leave", summary: "Add a company leave policy", who: "Admin, HR", body: setup.LeaveTypeBody, created: true, run: (c, _p, _q, b) => setup.createLeaveType(c, b) },
  { method: "PATCH", path: "/leave-types/{id}", tag: "Leave", summary: "Change a leave policy; statutory leave can be made more generous, never less", who: "Admin, HR", body: patchOf(setup.LeaveTypeBody), run: (c, p, _q, b) => setup.updateLeaveType(c, p.id, b) },
  { method: "POST", path: "/leave-adjustments", tag: "Leave", summary: "Add or remove days from someone's balance for a year, with the reason", who: "Admin, HR", body: setup.LeaveAdjustmentBody, created: true, run: (c, _p, _q, b) => setup.adjustLeave(c, b) },
  ...requestRoutes("leave", "leave-requests", req.FileLeave, req.fileLeave, "leave"),
  { method: "GET", path: "/payroll-periods", tag: "Payroll", summary: "Payroll periods", who: "Admin, HR", run: (c) => pay.listPeriods(c) },
  { method: "GET", path: "/payroll-periods/{id}/payslips", tag: "Payroll", summary: "The payroll register for a period", who: "Admin, HR", run: (c, p) => pay.register(c, p.id) },
  { method: "POST", path: "/payroll-periods/{id}/finalize", tag: "Payroll", summary: "Lock a period after its cutoff", who: "Admin, HR (a person)", run: (c, p) => pay.finalize(c, p.id) },
  { method: "GET", path: "/payroll-settings", tag: "Payroll", summary: "Company payroll settings: minimum wage, divisor, contribution timing and who pays", who: "Admin, HR", run: (c) => setup.getPayrollSettings(c) },
  { method: "PATCH", path: "/payroll-settings", tag: "Payroll", summary: "Change company payroll settings", who: "Admin, HR", body: setup.PayrollSettingsBody, run: (c, _p, _q, b) => setup.patchPayrollSettings(c, b) },
  { method: "PATCH", path: "/employees/{id}/payroll-settings", tag: "Payroll", summary: "One person's contribution overrides (null: company setting) and voluntary Pag-IBIG", who: "Admin, HR", body: setup.EmployeePayrollBody, run: (c, p, _q, b) => setup.putEmployeePayroll(c, p.id, b) },
  { method: "PATCH", path: "/employees/{id}/compensation", tag: "Payroll", summary: "Change pay basis, rate or managerial status", who: "Admin, HR", body: setup.CompensationBody, run: (c, p, _q, b) => setup.patchCompensation(c, p.id, b) },
  { method: "POST", path: "/pay-items", tag: "Payroll", summary: "Add an earning or deduction for one person (amount 0 excludes them from a company-wide type)", who: "Admin, HR", body: setup.PayItemBody, created: true, run: (c, _p, _q, b) => setup.addPayItem(c, b) },
  { method: "POST", path: "/pay-items/{id}/end", tag: "Payroll", summary: "Stop a pay item from a date (items are never deleted)", who: "Admin, HR", body: setup.EndPayItemBody, run: (c, p, _q, b) => setup.endPayItem(c, p.id, b) },
  { method: "POST", path: "/pay-item-types", tag: "Payroll", summary: "Add a company earning or deduction type", who: "Admin, HR", body: setup.PayItemTypeBody, created: true, run: (c, _p, _q, b) => setup.createPayItemType(c, b) },
  { method: "PATCH", path: "/pay-item-types/{id}", tag: "Payroll", summary: "Change a pay item type; statutory types keep their legal fields", who: "Admin, HR", body: patchOf(setup.PayItemTypeBody), run: (c, p, _q, b) => setup.updatePayItemType(c, p.id, b) },
  { method: "GET", path: "/payslips", tag: "Payroll", summary: "Issued payslips, newest first: your own, or anyone's for admin and HR. include_estimate=true adds the open period", who: "Self, admin, HR", query: pay.ListPayslips, run: (c, _p, q) => pay.payslips(c, q) },
  { method: "GET", path: "/payslips/{id}", tag: "Payroll", summary: "One payslip with its day-by-day time (id is period_id:employee_id)", who: "Self, admin, HR", run: (c, p) => pay.payslip(c, p.id) },
  { method: "GET", path: "/loans", tag: "Loans", summary: "Loans and advances with balances. Filters: employee_id, status, kind", who: "Own loans; admin and HR see everyone", query: loans.ListLoans, run: (c, _p, q) => loans.listLoans(c, q) },
  { method: "POST", path: "/loans", tag: "Loans", summary: "Enter a loan: SSS or Pag-IBIG from the agency billing, a company loan or a cash advance", who: "Admin, HR", body: loans.CreateLoan, created: true, run: (c, _p, _q, b) => loans.createLoan(c, b) },
  { method: "GET", path: "/loans/{id}", tag: "Loans", summary: "One loan with its balance and ledger", who: "The person, admin, HR", run: (c, p) => loans.getLoan(c, p.id) },
  { method: "PATCH", path: "/loans/{id}", tag: "Loans", summary: "Change the amortization, schedule or reference; pause, resume or stop", who: "Admin, HR", body: loans.UpdateLoan, run: (c, p, _q, b) => loans.updateLoan(c, p.id, b) },
  { method: "POST", path: "/loans/{id}/payments", tag: "Loans", summary: "Record a payment made outside payroll, or an adjustment", who: "Admin, HR", body: loans.LoanPaymentBody, created: true, run: (c, p, _q, b) => loans.addPayment(c, p.id, b) },
  { method: "POST", path: "/loans/{id}/decision", tag: "Loans", summary: "Approve or reject a request for a cash advance or company loan", who: "Admin, HR (a person); never their own", body: loans.LoanDecision, run: (c, p, _q, b) => loans.decide(c, p.id, b) },
  { method: "POST", path: "/loans/{id}/cancel", tag: "Loans", summary: "Withdraw a request still waiting", who: "The person who asked", run: (c, p) => loans.cancel(c, p.id) },
  { method: "POST", path: "/loan-requests", tag: "Loans", summary: "Ask for a cash advance or company loan, within company policy", who: "The person", body: loans.LoanRequestBody, created: true, run: (c, _p, _q, b) => loans.requestLoan(c, b) },
  { method: "GET", path: "/loan-settings", tag: "Loans", summary: "Company policy for loan and advance requests", who: "Anyone", run: (c) => loans.getSettings(c) },
  { method: "PATCH", path: "/loan-settings", tag: "Loans", summary: "Change the policy for loan and advance requests", who: "Admin, HR", body: loans.LoanSettingsBody, run: (c, _p, _q, b) => loans.putSettings(c, b) },
  { method: "GET", path: "/payslips/{id}/pdf", tag: "Payroll", summary: "One payslip as a PDF (id is period_id:employee_id)", who: "Self, admin, HR", run: (c, p) => fil.payslipFile(c, p.id) },
  { method: "GET", path: "/employer-registration", tag: "Filings", summary: "The company's TIN, RDO, SSS, PhilHealth and Pag-IBIG numbers, payroll bank and signatory", who: "Admin, HR", run: (c) => fil.getRegistration(c) },
  { method: "PATCH", path: "/employer-registration", tag: "Filings", summary: "Change the company's registrations", who: "Admin, HR", body: fil.RegistrationBody, run: (c, _p, _q, b) => fil.putRegistration(c, b) },
  { method: "GET", path: "/employees/{id}/statutory", tag: "Filings", summary: "One person's TIN, SSS, PhilHealth and Pag-IBIG numbers and payroll bank account", who: "Self, admin, HR", run: (c, p) => fil.getStatutory(c, p.id) },
  { method: "PATCH", path: "/employees/{id}/statutory", tag: "Filings", summary: "Change one person's government numbers or bank account. Numbers are checked for length and kept as digits", who: "Admin, HR; never their own", body: fil.StatutoryBody, run: (c, p, _q, b) => fil.putStatutory(c, p.id, b) },
  { method: "GET", path: "/filings", tag: "Filings", summary: "What's due for a month and a year, with what each file is still missing", who: "Admin, HR", query: fil.FilingsQuery, run: (c, _p, q) => fil.listFilings(c, q) },
  { method: "GET", path: "/filings/{kind}", tag: "Filings", summary: "Download a file: sss-r3, sss-breakdown (regular SS and MPF apart), philhealth-rf1, pagibig-mcrf, bir-1601c (month); bir-alphalist (year, schedule 1 or 2), bir-2316 (year, optional employee_id); bank-file (period_id); dole-13th (year), the 13th month pay compliance report", who: "Admin, HR", query: fil.FileQuery, run: (c, p, q) => fil.getFiling(c, p.kind, q) },
  { method: "GET", path: "/payroll-periods/{id}/bank-summary", tag: "Filings", summary: "Net pay per account for a period, and who has no account yet", who: "Admin, HR", run: (c, p) => fil.bankSummary(c, p.id) },
  { method: "GET", path: "/leave-calendar", tag: "Leave", summary: "Who is away each day of a month: team (same manager, dates only), reports, or everyone (admin, HR, operations)", who: "Anyone signed in", query: mat.CalendarQuery, run: (c, _p, q) => mat.calendar(c, q) },
  { method: "GET", path: "/maternity-claims", tag: "Leave", summary: "SSS maternity benefits being tracked: the benefit, salary differential, current step and its due date", who: "Admin, HR; the person their own", run: (c) => mat.listClaims(c) },
  { method: "POST", path: "/maternity-claims", tag: "Leave", summary: "Start tracking the SSS maternity benefit for an approved maternity leave", who: "Admin, HR", body: mat.StartClaim, created: true, run: (c, _p, _q, b) => mat.startClaim(c, b) },
  { method: "PATCH", path: "/maternity-claims/{id}", tag: "Leave", summary: "Record a step: SSS notified, benefit advanced, reimbursement filed, SSS paid", who: "Admin, HR; never their own", body: mat.ClaimPatch, run: (c, p, _q, b) => mat.patchClaim(c, p.id, b) },
  { method: "GET", path: "/year-end/{year}", tag: "Payroll", summary: "Annualization and BIR 2316 figures", who: "Admin, HR", run: (c, p) => pay.yearEnd(c, p.year) },
];

/** Matches a method and path against the table. */
export function match(method: string, path: string): { route: Route; params: Params } | { allowed: string[] } | null {
  const parts = path.split("/").filter(Boolean);
  const allowed: string[] = [];
  for (const route of ROUTES) {
    const rp = route.path.split("/").filter(Boolean);
    if (rp.length !== parts.length) continue;
    const params: Params = {};
    const ok = rp.every((seg, i) => {
      const m = seg.match(/^\{(.+)\}$/);
      if (m) { params[m[1]] = decodeURIComponent(parts[i]); return true; }
      return seg === parts[i];
    });
    if (!ok) continue;
    if (route.method === method) return { route, params };
    allowed.push(route.method);
  }
  return allowed.length ? { allowed } : null;
}
