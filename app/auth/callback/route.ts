// Where Supabase sends people back after an email link or single sign-on: trade the code for a session cookie.
import { NextResponse, type NextRequest } from "next/server";
import { serverAuthClient } from "@/lib/supabase/server";

const safeNext = (next: string | null) => (next && /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : "/");

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  const to = (path: string) => NextResponse.redirect(new URL(path, req.nextUrl.origin));
  if (!code) return to("/sign-in?error=link");
  const sb = await serverAuthClient();
  const { error } = await sb.auth.exchangeCodeForSession(code);
  return error ? to("/sign-in?error=link") : to(next);
}
