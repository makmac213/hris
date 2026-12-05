"use client";

// Sign-in (docs/web-sign-in.md). The email decides the way in: the company's single sign-on when its domain is
// verified, otherwise a one-time link by email. There are no passwords to store or leak.

import { useState } from "react";
import { browserAuthClient } from "@/lib/supabase/browser";
import { Button, Field } from "@/components/ui";

type Discover = { method: "sso"; provider: "google" | "microsoft" | "saml" } | { method: "password" };

/** Only paths inside the app, so the link can't send someone to another site after signing in. */
export const safeNext = (next: string) => (/^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : "/");

export function SignInForm({ next, error, demo = false }: { next: string; error: string | null; demo?: boolean }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "sent" } | { kind: "error"; message: string }>(error ? { kind: "error", message: "That link didn't work. It may have expired. Try again." } : { kind: "idle" });

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const address = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return setState({ kind: "error", message: "Enter your work email." });
    setState({ kind: "busy" });
    const callback = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext(next))}`;
    const res = await fetch("/api/v1/auth/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: address }) });
    if (!res.ok) return setState({ kind: "error", message: res.status === 429 ? "Too many tries. Wait a minute, then try again." : "Something went wrong. Try again." });
    const how = (await res.json()) as Discover;
    const sb = browserAuthClient();
    if (how.method === "sso") {
      const r = how.provider === "saml"
        ? await sb.auth.signInWithSSO({ domain: address.split("@")[1], options: { redirectTo: callback } }).then((x) => { if (x.data?.url) window.location.assign(x.data.url); return x; })
        : await sb.auth.signInWithOAuth({ provider: how.provider === "microsoft" ? "azure" : "google", options: { redirectTo: callback, scopes: how.provider === "microsoft" ? "email" : undefined, queryParams: { login_hint: address } } });
      if (r.error) setState({ kind: "error", message: "Single sign-on didn't start. Try again, or ask your admin." });
      return;
    }
    // Same answer whether or not the email belongs to anyone: the link only works for people HR added.
    const { error: e } = await sb.auth.signInWithOtp({ email: address, options: { emailRedirectTo: callback, shouldCreateUser: false } });
    if (e && e.status === 429) return setState({ kind: "error", message: "Too many tries. Wait a minute, then try again." });
    setState({ kind: "sent" });
  };

  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="brand-mark" aria-hidden="true">H</span>
        <h1>Sign in to PinoyHRIS</h1>
        {state.kind === "sent" ? (
          <p className="callout-info" role="status">If {email.trim()} works at a company on PinoyHRIS, a sign-in link is on its way. It works once and expires in an hour.</p>
        ) : (
          <form onSubmit={submit} className="stack" noValidate>
            <Field label="Work email" error={state.kind === "error" ? state.message : undefined}>
              {(id, d) => <input id={id} aria-describedby={d} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
            </Field>
            <Button variant="primary" type="submit" disabled={state.kind === "busy"}>{state.kind === "busy" ? "Checking" : "Continue"}</Button>
            <p className="muted small">Your company may send you to its own sign-in, like Google or Microsoft.</p>
          </form>
        )}
        {demo && (
          <p className="muted small">Just looking? <a className="demo-link" href="/demo">Explore the demo company</a> without an account.</p>
        )}
      </div>
    </main>
  );
}
