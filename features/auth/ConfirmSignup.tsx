"use client";

// The link from the sign-up email (docs/security-audit.md, H4). The server sends that email itself, so Supabase signs
// the person in with tokens in the address fragment (#access_token=...), which only the browser can read. This page
// keeps that session in cookies, then asks the API to create the company. A link without a sign-up token (the email
// was already in PinoyHRIS) just signs the person in.

import { useEffect, useRef, useState } from "react";
import { browserAuthClient } from "@/lib/supabase/browser";

export function ConfirmSignup() {
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const token = new URLSearchParams(window.location.search).get("token");
      const access_token = hash.get("access_token");
      const refresh_token = hash.get("refresh_token");
      // Drop the tokens from the address bar and history before doing anything else.
      window.history.replaceState(null, "", window.location.pathname);
      if (!access_token || !refresh_token) return setFailed(true);
      const sb = browserAuthClient();
      const { error } = await sb.auth.setSession({ access_token, refresh_token });
      if (error) return setFailed(true);
      if (!token) return window.location.replace("/");
      const res = await fetch("/api/v1/signup/confirm", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${access_token}` },
        body: JSON.stringify({ token }),
      });
      if (!res.ok) return window.location.replace("/sign-in?error=signup");
      window.location.replace("/settings");
    })();
  }, []);

  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="brand-mark" aria-hidden="true">H</span>
        <h1>{failed ? "That link didn't work" : "Setting up your company"}</h1>
        {failed
          ? <p className="muted">It may have expired or been used already. <a href="/sign-in">Sign in</a> or sign up again.</p>
          : <p className="muted" role="status">This takes a few seconds.</p>}
      </div>
    </main>
  );
}
