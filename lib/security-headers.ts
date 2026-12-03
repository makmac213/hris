// Security headers (docs/security-audit.md, M5). The fixed ones go on every response from next.config.ts; the content
// security policy carries a fresh nonce per page from middleware.ts, which Next.js puts on its own scripts, and the
// root layout puts on the theme script.

export const STATIC_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Record Time uses the camera and location. Nothing uses the microphone, payments or USB.
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(), payment=(), usb=()" },
];

/** The policy for one page. `supabaseUrl` is where sign-in, signed uploads and downloads go. */
export function contentSecurityPolicy(nonce: string, opts: { supabaseUrl?: string; dev?: boolean } = {}) {
  let supabase = "";
  try { supabase = opts.supabaseUrl ? new URL(opts.supabaseUrl).origin : ""; } catch { supabase = ""; }
  const realtime = supabase.replace(/^http/, "ws");
  return [
    "default-src 'self'",
    // strict-dynamic: scripts the nonced ones load are allowed; nothing inline without the nonce. Dev needs eval for fast refresh.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    // React writes style attributes, so inline styles stay allowed; they can't run code.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src 'self' data: blob:${supabase ? ` ${supabase}` : ""}`,
    // data: lets a camera photo be turned into a file before its signed upload.
    `connect-src 'self' data:${supabase ? ` ${supabase} ${realtime}` : ""}`,
    "frame-src https://challenges.cloudflare.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(opts.dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** A random nonce, base64, in any runtime (Edge middleware has Web Crypto, not node:crypto). */
export function newNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
