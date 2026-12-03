// The web app's session (docs/web-sign-in.md): who is signed in, and the data their browser may have.
// The same checks as the API (lib/server/auth.ts): a verified session, a linked employee who hasn't left,
// single sign-on rules; then lib/visibility.ts decides which rows go to the browser.
import "server-only";

import type { Boot } from "@/lib/store";
import { visibleTo } from "@/lib/visibility";
import { authenticate } from "./auth";
import { ApiError } from "./errors";
import { dataMode } from "./repo";
import { serverAuthClient } from "@/lib/supabase/server";

export type WebSession = { kind: "demo" } | { kind: "signed_out"; reason: string | null } | { kind: "signed_in"; boot: Boot };

export async function webSession(): Promise<WebSession> {
  if (dataMode() === "memory") return { kind: "demo" };
  const sb = await serverAuthClient();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { kind: "signed_out", reason: null };
  const now = new Date().toISOString();
  try {
    const auth = await authenticate(`Bearer ${token}`, now); // verifies the token with Supabase, not just the cookie
    if (auth.principal.kind !== "user") return { kind: "signed_out", reason: null };
    const db = await auth.repo.snapshot(auth.orgId);
    return { kind: "signed_in", boot: { db: visibleTo(db, auth.principal.employee, now), userId: auth.principal.employee.id, signedIn: true } };
  } catch (e) {
    if (e instanceof ApiError) return { kind: "signed_out", reason: e.message };
    throw e;
  }
}
