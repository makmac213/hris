// Rate limits for /api/v1 (docs/security-audit.md, H3). Fixed windows, counted in a shared store when one is
// configured (Upstash Redis over REST: UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN), otherwise in this
// process. The in-process store only limits one server instance, so production sets the Redis variables.
import "server-only";

export interface Limit { key: string; max: number; windowSec: number }
export type LimitResult = { ok: true } | { ok: false; retryAfter: number };

interface Store { hit(key: string, windowSec: number): Promise<number> }

class MemoryStore implements Store {
  private counts = new Map<string, { n: number; until: number }>();
  async hit(key: string, windowSec: number) {
    const now = Date.now();
    if (this.counts.size > 50_000) for (const [k, v] of this.counts) if (v.until <= now) this.counts.delete(k);
    const cur = this.counts.get(key);
    const next = cur && cur.until > now ? { n: cur.n + 1, until: cur.until } : { n: 1, until: now + windowSec * 1000 };
    this.counts.set(key, next);
    return next.n;
  }
  clear() { this.counts.clear(); }
}

class UpstashStore implements Store {
  constructor(private url: string, private token: string) {}
  async hit(key: string, windowSec: number) {
    const res = await fetch(`${this.url}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify([["INCR", key], ["EXPIRE", key, String(windowSec), "NX"]]),
    });
    if (!res.ok) throw new Error(`rate limit store: ${res.status}`);
    const [incr] = (await res.json()) as [{ result: number }];
    return incr.result;
  }
}

const memory = new MemoryStore();
const store = (): Store =>
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN ? new UpstashStore(process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN) : memory;

/** Counts one request against each limit; the first one over says how long to wait. */
export async function checkLimits(limits: Limit[]): Promise<LimitResult> {
  const s = store();
  const now = Math.floor(Date.now() / 1000);
  for (const l of limits) {
    const window = Math.floor(now / l.windowSec);
    let n: number;
    try { n = await s.hit(`rl:${l.key}:${window}`, l.windowSec); } catch (e) { console.error("[ratelimit]", e); continue; } // fail open if the store is down
    if (n > l.max) return { ok: false, retryAfter: (window + 1) * l.windowSec - now };
  }
  return { ok: true };
}

/** Tests start with empty counters. */
export const resetRateLimits = () => memory.clear();

/** The limits for one request. Open routes are tight, because they need no token. */
export function limitsFor(ip: string, path: string, tokenId: string | null): Limit[] {
  const out: Limit[] = [{ key: `ip:${ip}`, max: 1200, windowSec: 60 }];
  if (path === "/signup/confirm") out.push({ key: `confirm:${ip}`, max: 10, windowSec: 60 });
  if (path === "/signup") out.push({ key: `signup:${ip}`, max: 5, windowSec: 60 }, { key: `signup-hour:${ip}`, max: 20, windowSec: 3600 });
  if (path === "/auth/discover") out.push({ key: `discover:${ip}`, max: 20, windowSec: 60 });
  if (tokenId) out.push({ key: `token:${tokenId}`, max: 600, windowSec: 60 });
  return out;
}

/** The caller's address as the platform's proxy reports it (Vercel sets x-forwarded-for). */
export function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip")?.trim() || "unknown";
}
