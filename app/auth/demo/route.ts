// Signs in as one of the demo company's people (docs/demo-company.md). The password stays on the server.
import { NextResponse, type NextRequest } from "next/server";
import { serverAuthClient } from "@/lib/supabase/server";
import { DEMO_PEOPLE, demoConfig, demoEmail } from "@/lib/demo-people";

export async function POST(req: NextRequest) {
  const to = (path: string) => NextResponse.redirect(new URL(path, req.nextUrl.origin), 303);
  const cfg = demoConfig();
  if (!cfg) return new NextResponse(null, { status: 404 });
  // Only from the demo page on this site, so another site can't sign a visitor in to the demo.
  const origin = req.headers.get("origin");
  if (origin && origin !== req.nextUrl.origin) return new NextResponse(null, { status: 403 });
  const form = await req.formData();
  const person = DEMO_PEOPLE.find((p) => p.email === form.get("as"));
  if (!person) return to("/demo?error=1");
  const sb = await serverAuthClient();
  const { error } = await sb.auth.signInWithPassword({ email: demoEmail(person, cfg.domain), password: cfg.password });
  return error ? to("/demo?error=1") : to("/");
}
