// Signing out ends the session at Supabase too, not just in this browser.
import { NextResponse, type NextRequest } from "next/server";
import { serverAuthClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  const sb = await serverAuthClient();
  await sb.auth.signOut();
  return NextResponse.redirect(new URL("/sign-in", req.nextUrl.origin), { status: 303 });
}
