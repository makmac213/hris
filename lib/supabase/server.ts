// Supabase Auth sessions in cookies, for server components, route handlers and middleware (docs/web-sign-in.md).
// Only sign-in uses Supabase from the browser; data always comes from the server (docs/security-audit.md, C1).

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export function supabaseUrl() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set. See docs/api.md, \"Configuration\".");
  return { url, key };
}

/** A client bound to this request's cookies. Server components can read but not write cookies, so writes are skipped there. */
export async function serverAuthClient() {
  const store = await cookies();
  const { url, key } = supabaseUrl();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try { for (const c of list) store.set(c.name, c.value, c.options); } catch { /* a server component: middleware refreshes the session */ }
      },
    },
  });
}
