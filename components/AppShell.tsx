"use client";

import { claimStatus, untracked } from "@/lib/maternity";
import { canReview as canReviewPunch, needsReview } from "@/lib/face";
import { useDarkMode } from "./theme";
import { approverRoles } from "@/lib/approvals";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { PROTOTYPE_USERS, canApprove, dismissSaveError, markNotificationsRead, setCurrentUser, today, useCurrentUser, useDb, useSaveError, useSignedIn, useUnsaved } from "@/lib/store";
import { coverageGaps, datesFrom } from "@/lib/schedule";
import { caseAlerts, isOpen } from "@/lib/discipline";
import { performanceAlerts } from "@/lib/performance";
import { recruitmentAlerts } from "@/lib/recruitment";
import { benefitAlerts, claimsToDecide } from "@/lib/benefits";
import { offboardingAlerts } from "@/lib/offboarding";
import { unreadFor } from "@/lib/announcements";
import { accountBanner } from "@/lib/saas";
import { needsAcknowledgement } from "@/lib/privacy";
import { availableReports, viewerFor } from "@/lib/reports";
import { Avatar, Icon } from "@/components/ui";
import type { IconName } from "@/components/ui/Icon";

type NavItem = { href: string; label: string; icon: IconName; count?: number; exact?: boolean };

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/employees";
  const router = useRouter();
  const db = useDb();
  const { employee: me, canManage, canSchedule, role } = useCurrentUser();
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useDarkMode();
  const signedIn = useSignedIn();
  const unsaved = useUnsaved();
  const saveError = useSaveError();
  useEffect(() => setOpen(false), [pathname]);

  const activeOnboarding = db.onboarding_cases.filter((c) => c.status === "in_progress").length;
  const isManager = db.employees.some((e) => e.manager_id === me.id && e.status !== "offboarded");
  const openGaps = canSchedule ? coverageGaps(db, db.employees.filter((e) => e.status !== "offboarded"), datesFrom(today(), 14), today()).filter((g) => !g.cell.coveredBy).length : 0;
  const roleApproves = approverRoles(db).includes(me.role);
  const seesReports = availableReports(viewerFor(db, me)).length > 0;
  const reportsItem: NavItem = { href: "/reports", label: "Reports", icon: "chart" };
  const docsToReview = canManage ? db.employee_documents.filter((d) => d.status === "submitted" && d.employee_id !== me.id).length : 0;
  const casesWaiting = canManage ? caseAlerts(db, today(), `${today()}${new Date().toISOString().slice(10)}`).filter((a) => a.employee.id !== me.id).length : 0;
  const myCases = db.disciplinary_cases.filter((c) => c.employee_id === me.id && c.nte_issued_at);
  const myOpenCases = myCases.filter((c) => !c.explained_at && isOpen(c, today())).length;
  const myCasesItem: NavItem[] = myCases.length ? [{ href: "/my-cases", label: "My cases", icon: "scale", count: myOpenCases }] : [];
  const perfAlerts = canManage || isManager ? performanceAlerts(db, me, today()).length : 0;
  const myReviewsWaiting = db.performance_reviews.filter((r) => r.employee_id === me.id && (r.status === "self_review" || r.status === "shared")).length;
  const hiring = canManage || db.job_openings.some((o) => o.hiring_manager_id === me.id) || db.interviews.some((i) => i.interviewer_id === me.id && !i.submitted_at);
  const hiringAlerts = hiring ? recruitmentAlerts(db, me, today(), `${today()}${new Date().toISOString().slice(10)}`).length : 0;
  const jobsItem: NavItem = { href: "/jobs", label: "Jobs", icon: "briefcase" };
  const loanRequests = canManage ? db.loans.filter((l) => l.status === "requested" && l.employee_id !== me.id).length : 0;
  const punchesToReview = db.time_records.filter((r) => needsReview(r) && canReviewPunch(db, me, r.employee_id)).length;
  const maternityDue = (db.maternity_claims ?? []).map((c) => claimStatus(db, c, today())).filter((x) => x.overdue).length + untracked(db).length;
  const pendingForMe = [...db.overtime_requests, ...db.correction_requests, ...db.leave_requests].filter((r) => r.status === "pending" && canApprove(db, me, r.employee_id)).length + claimsToDecide(db, me).length;
  const benefitsWaiting = canManage ? benefitAlerts(db, me, today()).length : 0;
  const leavingTeam = !canManage && db.offboarding_cases.some((k) => !k.closed_at && db.employees.find((e) => e.id === k.employee_id)?.manager_id === me.id);
  const offboardingWaiting = canManage || leavingTeam ? offboardingAlerts(db, me, today()).length : 0;
  const myEmploymentItem: NavItem = { href: "/my-employment", label: "My employment", icon: "idcard" };
  const nowIso = `${today()}${new Date().toISOString().slice(10)}`;
  const announcementsItem: NavItem = { href: "/announcements", label: "Announcements", icon: "megaphone", count: unreadFor(db, me, nowIso) };
  const banner = me.role === "admin" ? accountBanner(db.organization, db.invoices, today()) : null;
  const privacyItem: NavItem = { href: "/privacy", label: "Privacy notice", icon: "file" };
  const askPrivacy = needsAcknowledgement(me) && pathname !== "/privacy";

  const groups: { title: string; items: NavItem[] }[] = canManage
    ? [
        { title: "People", items: [
          { href: "/employees", label: "Employees", icon: "users" },
          { href: "/org-chart", label: "Org chart", icon: "org" },
          { href: "/organization", label: "Organization", icon: "building" },
          { href: "/onboarding", label: "Onboarding", icon: "checklist", count: activeOnboarding },
          { href: "/documents", label: "Documents", icon: "file", count: docsToReview },
          { href: "/discipline", label: "Discipline", icon: "scale", count: casesWaiting },
          { href: "/performance", label: "Performance", icon: "target", count: perfAlerts },
          { href: "/recruitment", label: "Recruitment", icon: "briefcase", count: hiringAlerts },
          { href: "/offboarding", label: "Offboarding", icon: "door", count: offboardingWaiting },
          reportsItem,
        ] },
        { title: "Company", items: [
          announcementsItem,
          ...(me.role === "admin" ? [{ href: "/settings", label: "Company settings", icon: "settings" as IconName }] : []),
          privacyItem,
        ] },
        { title: "Time and pay", items: [
          { href: "/schedule", label: "Schedule", icon: "shift", count: openGaps, exact: true },
          { href: "/schedule/rotations", label: "Rotations", icon: "repeat" },
          { href: "/time", label: "Attendance", icon: "calendar", exact: true },
          { href: "/time/review", label: "Punch review", icon: "pin", count: punchesToReview },
          { href: "/approvals", label: "Approvals", icon: "check", count: pendingForMe },
          { href: "/payroll", label: "Payroll", icon: "wallet" },
          { href: "/loans", label: "Loans", icon: "receipt", count: loanRequests },
          { href: "/benefits", label: "Benefits", icon: "heart", count: benefitsWaiting },
          { href: "/leave-calendar", label: "Leave calendar", icon: "calendar" },
          { href: "/leave/maternity", label: "Maternity benefits", icon: "heart", count: maternityDue },
          { href: "/leave", label: "Leave policies", icon: "sun", exact: true },
          { href: "/time/shift-codes", label: "Shift codes", icon: "clock" },
          { href: "/time/holidays", label: "Holidays", icon: "flag" },
        ] },
        { title: "Me", items: [
          { href: "/my-time", label: "My time", icon: "clock" },
          { href: "/my-leave", label: "My leave", icon: "sun" },
          { href: "/my-pay", label: "My pay", icon: "wallet" },
          { href: "/my-benefits", label: "My benefits", icon: "heart" },
          { href: "/my-documents", label: "My documents", icon: "file" },
          { href: "/my-reviews", label: "My reviews", icon: "target", count: myReviewsWaiting },
          ...myCasesItem,
          myEmploymentItem,
          jobsItem,
        ] },
      ]
    : [
        ...(canSchedule ? [{ title: "Operations", items: [
          { href: "/schedule", label: "Schedule", icon: "shift" as IconName, count: openGaps, exact: true },
          { href: "/schedule/rotations", label: "Rotations", icon: "repeat" as IconName },
          ...(roleApproves ? [{ href: "/approvals", label: "Approvals", icon: "check" as IconName, count: pendingForMe }] : []),
        ] }] : []),
        ...(seesReports ? [{ title: "Insights", items: [reportsItem] }] : []),
        { title: "Me", items: [
          { href: "/my-time", label: "My time", icon: "clock" },
          { href: "/my-leave", label: "My leave", icon: "sun" },
          { href: "/leave-calendar", label: "Leave calendar", icon: "calendar" },
          { href: "/my-pay", label: "My pay", icon: "wallet" },
          { href: "/my-benefits", label: "My benefits", icon: "heart" },
          { href: "/my-documents", label: "My documents", icon: "file" },
          { href: "/my-reviews", label: "My reviews", icon: "target", count: myReviewsWaiting },
          ...myCasesItem,
          ...(isManager && !roleApproves ? [{ href: "/approvals", label: "Team approvals", icon: "check" as IconName, count: pendingForMe }] : []),
          ...(isManager && !canSchedule ? [{ href: "/schedule", label: "Team schedule", icon: "shift" as IconName }] : []),
          ...(isManager ? [{ href: "/time/review", label: "Team punches", icon: "pin" as IconName, count: punchesToReview }] : []),
          ...(isManager ? [{ href: "/performance", label: "Team performance", icon: "target" as IconName, count: perfAlerts }] : []),
          ...(hiring ? [{ href: "/recruitment", label: "Hiring", icon: "briefcase" as IconName, count: hiringAlerts }] : []),
          ...(leavingTeam ? [{ href: "/offboarding", label: "Team offboarding", icon: "door" as IconName, count: offboardingWaiting }] : []),
          myEmploymentItem,
        ] },
        { title: "Company", items: [
          announcementsItem,
          { href: "/employees", label: "Employees", icon: "users" },
          { href: "/org-chart", label: "Org chart", icon: "org" },
          jobsItem,
          privacyItem,
        ] },
      ];

  const switchUser = (id: string) => {
    setCurrentUser(id);
    const next = PROTOTYPE_USERS.find((u) => u.id === id);
    if (next && !["Admin", "HR"].includes(next.sub)) router.push(next.sub === "Executive" ? "/reports" : next.sub === "Operations" ? "/schedule" : next.sub === "Manager" || next.sub === "Team lead" ? "/approvals" : "/my-time");
  };

  return (
    <div className="shell">
      <a href="#main" className="skip">Skip to content</a>
      <header className="topbar">
        <button type="button" className="icon-btn" aria-label="Open navigation" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="menu" />
        </button>
        <span className="brand-name">PinoyHRIS</span>
        <Notifications />
      </header>
      <aside className={`sidebar ${open ? "sidebar-open" : ""}`}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">P</span>
          <span className="brand-name">PinoyHRIS</span>
          <Notifications />
        </div>
        <nav aria-label="Main">
          {groups.map((g) => (
            <div key={g.title} className="nav-section">
              <p className="nav-group">{g.title}</p>
              <ul>
                {g.items.map((n) => {
                  const active = pathname === n.href || (!n.exact && pathname.startsWith(`${n.href}/`));
                  return (
                    <li key={n.href}>
                      <Link href={n.href} className={`nav-link ${active ? "nav-active" : ""}`} aria-current={active ? "page" : undefined}>
                        <Icon name={n.icon} />
                        <span>{n.label}</span>
                        {n.count ? <span className="nav-count" aria-label={`${n.count} waiting`}>{n.count}</span> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="me">
          <div className="me-row">
            <Avatar person={me} size={32} />
            <span className="person-text">
              <span className="person-name">{me.preferred_name ?? me.first_name} {me.last_name}</span>
              <span className="person-sub">{role === "admin" ? "Admin" : role === "hr" ? "HR" : role === "operations" ? "Operations" : role === "executive" ? "Executive" : isManager ? "Manager" : "Employee"}</span>
            </span>
          </div>
          {signedIn ? (
            <form action="/auth/sign-out" method="post"><button type="submit" className="sign-out">Sign out</button></form>
          ) : (
            <label className="switcher">
              <span>Prototype: view as</span>
              <select value={me.id} onChange={(e) => switchUser(e.target.value)}>
                {PROTOTYPE_USERS.map((u) => <option key={u.id} value={u.id}>{u.label} ({u.sub})</option>)}
              </select>
            </label>
          )}
          <label className="toggle-row theme-toggle">
            <input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} />
            <span>Dark mode</span>
          </label>
        </div>
      </aside>
      {open && <div className="sidebar-scrim" onClick={() => setOpen(false)} />}
      <main id="main" className="main">{saveError && <div className="acct-banner acct-banner-warn" role="alert"><span>Not saved: {saveError}</span><button type="button" className="link" onClick={dismissSaveError}>Close</button></div>}{unsaved && !saveError && <div className="acct-banner acct-banner-warn" role="status"><span>Saving this part from the web app comes in a later update. Nothing was changed.</span><button type="button" className="link" onClick={dismissSaveError}>Close</button></div>}{banner && <div className={`acct-banner acct-banner-${banner.severity}`} role="status"><span>{banner.text}</span>{me.role === "admin" && <Link href="/settings" className="link">Billing</Link>}</div>}{askPrivacy && <div className="acct-banner acct-banner-info" role="status"><span>Please read how the company uses your personal data, including your time photos and location.</span><Link href="/privacy" className="link">Read the privacy notice</Link></div>}{children}</main>
    </div>
  );
}

// ---- Notifications ---------------------------------------------------------------

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(iso));
};

function Notifications() {
  const db = useDb();
  const router = useRouter();
  const { employee: me } = useCurrentUser();
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  const mine = db.notifications.filter((n) => n.recipient_id === me.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const unread = mine.filter((n) => !n.read_at).length;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <div className="ntf">
      <button type="button" className="icon-btn ntf-btn" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="bell" />
        {unread > 0 && <span className="ntf-dot num" aria-hidden="true">{unread}</span>}
      </button>
      {open && (
        <>
          <div className="ntf-scrim" onClick={() => setOpen(false)} />
          <div className="ntf-panel" role="dialog" aria-label="Notifications">
            <div className="ntf-head">
              <h2>Notifications</h2>
              {unread > 0 && <button type="button" className="link small" onClick={() => markNotificationsRead(me.id)}>Mark all read</button>}
            </div>
            {mine.length === 0 ? <p className="muted ntf-empty">Nothing yet. Schedule changes that need you show up here.</p> : (
              <ul className="ntf-list">
                {mine.map((n) => (
                  <li key={n.id}>
                    <button type="button" className={`ntf-item ${n.read_at ? "" : "ntf-unread"}`} onClick={() => { markNotificationsRead(me.id, [n.id]); setOpen(false); router.push(n.link); }}>
                      <span className="ntf-title">{n.title}</span>
                      <span className="ntf-body">{n.body}</span>
                      <span className="ntf-time">{ago(n.created_at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
