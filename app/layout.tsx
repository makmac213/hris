import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { AppShell } from "@/components/AppShell";
import { SignedOut } from "@/components/SignedOut";
import { THEME_BOOT } from "@/components/theme";
import { StoreBoot } from "@/lib/store";
import { webSession } from "@/lib/server/session";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: { default: "PinoyHRIS", template: "%s · PinoyHRIS" },
};

/** Pages that work without a session: they render on their own, without the app's navigation. */
const BARE = [/^\/sign-in(\/|$)/, /^\/demo(\/|$)/,/^\/auth\//, /^\/signup\/confirm(\/|$)/];

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await webSession();
  const h = await headers();
  const path = session.kind === "demo" ? "" : h.get("x-pinoyhris-path") ?? "";
  const nonce = h.get("x-nonce") ?? undefined;
  const bare = BARE.some((p) => p.test(path));
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet" />
      </head>
      <body>
        {session.kind === "demo" ? <AppShell>{children}</AppShell>
          : bare ? children
          : session.kind === "signed_out" ? <SignedOut reason={session.reason} />
          : <StoreBoot value={session.boot}><AppShell>{children}</AppShell></StoreBoot>}
      </body>
    </html>
  );
}
