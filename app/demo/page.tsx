// The demo company's front door (docs/demo-company.md): pick a person and you're signed in as them.
// Only there when the deployment has PINOYHRIS_DEMO_DOMAIN and PINOYHRIS_DEMO_PASSWORD.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DEMO_PEOPLE, demoConfig } from "@/lib/demo-people";

export const metadata: Metadata = { title: "Demo company" };
export const dynamic = "force-dynamic";

export default async function DemoPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!demoConfig()) notFound();
  const { error } = await searchParams;
  return (
    <main className="auth-page">
      <div className="auth-card demo-card">
        <span className="brand-mark" aria-hidden="true">H</span>
        <div className="stack-tight">
          <h1>Explore the demo company</h1>
          <p className="muted">Halden is a sample company with 53 people, a month of time records, payroll, leave and cases. Choose who to be. Each person sees what their role allows.</p>
        </div>
        {error && <p className="callout-warn" role="alert">That sign-in didn't work. Try again in a moment.</p>}
        <ul className="demo-people">
          {DEMO_PEOPLE.map((p) => (
            <li key={p.id}>
              <form action="/auth/demo" method="post">
                <input type="hidden" name="as" value={p.email} />
                <button type="submit" className="demo-person">
                  <span className="demo-person-name">{p.label}</span>
                  <span className="muted small">{p.sub}</span>
                </button>
              </form>
            </li>
          ))}
        </ul>
        <p className="muted small">Everyone trying the demo shares this company, and it's reset from time to time. Don't enter real personal data.</p>
      </div>
    </main>
  );
}
