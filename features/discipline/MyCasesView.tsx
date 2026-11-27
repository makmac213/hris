"use client";

import { today, useCurrentUser, useDb } from "@/lib/store";
import { caseAccess, isOpen } from "@/lib/discipline";
import { CaseList } from "./CaseView";

/** Your own cases: a notice to answer, and your record. */
export function MyCasesView() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const mine = db.disciplinary_cases.filter((c) => c.employee_id === me.id && caseAccess(me, c)).sort((a, b) => b.incident_date.localeCompare(a.incident_date));
  const t = today();
  const pending = mine.filter((c) => isOpen(c, t) && !c.explained_at);
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>My cases</h1>
          <p className="muted">{pending.length ? "You have a notice to answer. HR decides only after reading your side." : "Notices to explain and decisions about you. Only you, admin and HR see them."}</p>
        </div>
      </header>
      <CaseList cases={mine} mine />
    </div>
  );
}
