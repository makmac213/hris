// The link from the sign-up email (docs/security-audit.md, H4): sign the person in, then create their company.
import { NextResponse, type NextRequest } from "next/server";
import { serverAuthClient } from "@/lib/supabase/server";
import { confirmSignup } from "@/lib/server/services/saas";
import { ApiError } from "@/lib/server/errors";

export async function GET(req: NextRequest) {
  const to = (path: string) => NextResponse.redirect(new URL(path, req.nextUrl.origin));
  const code = req.nextUrl.searchParams.get("code");
  const token = req.nextUrl.searchParams.get("token");
  if (!code || !token) return to("/sign-in?error=link");
  const sb = await serverAuthClient();
  const { data, error } = await sb.auth.exchangeCodeForSession(code);
  if (error || !data.session) return to("/sign-in?error=link");
  try {
    await confirmSignup({ token }, new Date().toISOString(), `Bearer ${data.session.access_token}`);
  } catch (e) {
    if (e instanceof ApiError) return to("/sign-in?error=signup");
    throw e;
  }
  return to("/settings");
}
