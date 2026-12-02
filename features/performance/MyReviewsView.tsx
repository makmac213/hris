"use client";

import { useCurrentUser, useDb } from "@/lib/store";
import { GoalsPanel, ReviewList } from "./PerformanceView";

/** Your goals for the open cycle, and your reviews. */
export function MyReviewsView() {
  const db = useDb();
  const { employee: me } = useCurrentUser();
  const waiting = db.performance_reviews.filter((r) => r.employee_id === me.id && (r.status === "self_review" || r.status === "shared"));
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>My reviews</h1>
          <p className="muted">{waiting.some((r) => r.status === "self_review") ? "Your self review is waiting." : waiting.length ? "A review was shared with you. Read it and acknowledge it." : "Your goals and reviews. Your manager's review shows here once they share it."}</p>
        </div>
      </header>
      <div className="stack-lg">
        <GoalsPanel employee={me} />
        <section className="section"><h2 className="sub-h">Reviews</h2><ReviewList employee={me} /></section>
      </div>
    </div>
  );
}
