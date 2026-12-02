// The signed-in person's data after a save (docs/web-sign-in.md, step 2): the same as the page load sends, built by
// lib/visibility.ts from the server's data. A GET with the session cookie; it changes nothing.

import { NextResponse } from "next/server";
import { webSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const s = await webSession();
  if (s.kind !== "signed_in") return NextResponse.json({ error: { code: "unauthenticated", message: "Sign in again." } }, { status: 401, headers: { "cache-control": "no-store" } });
  return NextResponse.json(s.boot, { headers: { "cache-control": "no-store" } });
}
