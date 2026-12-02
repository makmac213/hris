// Shown when a session exists but can't be used: the person left, their account isn't linked, or SSO refused it.

export function SignedOut({ reason }: { reason: string | null }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="brand-mark" aria-hidden="true">H</span>
        <h1>You're signed out</h1>
        <p className="muted">{reason ?? "Your session has ended."}</p>
        <form action="/auth/sign-out" method="post"><button type="submit" className="btn btn-primary">Sign in again</button></form>
      </div>
    </main>
  );
}
