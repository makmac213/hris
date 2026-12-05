// Every page needs a signed-in person once the app runs on Supabase (docs/web-sign-in.md).
// The prototype (PINOYHRIS_DATA=memory) has no sign-in and skips this. /api/v1 checks its own tokens.

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, newNonce } from "@/lib/security-headers";

const PUBLIC = [/^\/sign-in(\/|$)/, /^\/demo(\/|$)/, /^\/auth\//, /^\/signup\/confirm(\/|$)/, /^\/api\//];

export async function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-pinoyhris-path", req.nextUrl.pathname);
  // A fresh nonce per page (security audit M5). Next.js reads it from the request's policy and puts it on its scripts.
  const nonce = newNonce();
  const csp = contentSecurityPolicy(nonce, { supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, dev: process.env.NODE_ENV !== "production" });
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const withCsp = (r: NextResponse) => { r.headers.set("content-security-policy", csp); return r; };
  if ((process.env.PINOYHRIS_DATA ?? process.env.HALDEN_DATA) !== "supabase") return withCsp(NextResponse.next({ request: { headers } }));

  let res = NextResponse.next({ request: { headers } });
  const sb = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const c of list) req.cookies.set(c.name, c.value);
        res = NextResponse.next({ request: { headers } });
        for (const c of list) res.cookies.set(c.name, c.value, c.options);
      },
    },
  });
  // getUser asks Supabase, so an expired or revoked session doesn't pass on its cookie alone. It also refreshes the session.
  const { data } = await sb.auth.getUser();
  if (!data.user && !PUBLIC.some((p) => p.test(req.nextUrl.pathname))) {
    const to = req.nextUrl.clone();
    to.pathname = "/sign-in";
    to.search = req.nextUrl.pathname === "/" ? "" : `?next=${encodeURIComponent(req.nextUrl.pathname)}`;
    return withCsp(NextResponse.redirect(to));
  }
  return withCsp(res);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
