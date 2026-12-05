/**
 * Per-IP rate limits, kept in memory only.
 *
 * IP addresses are hashed with a random salt made at startup, so the raw
 * address is never kept, and the hashes cannot be matched across restarts.
 * Each count is dropped when its one-minute window ends. Nothing is written
 * anywhere.
 */

const WINDOW_MS = 60_000;

/** Requests allowed per IP per minute. The first rule that matches applies. */
export const RULES = [
  { name: "page", max: 30, match: (_: string, path: string) => path === "page" },
  { name: "upload", max: 5, match: (method: string, path: string) => method === "POST" && path === "/upload" },
  { name: "replace", max: 10, match: (method: string, path: string) => method === "POST" && path === "/replace" },
  { name: "head", max: 30, match: (_: string, path: string) => path.startsWith("/head/") },
  { name: "api", max: 60, match: () => true },
] as const;

// Behind a reverse proxy every request comes from the proxy's IP. Set
// TRUST_PROXY=1 only then, so clients cannot fake X-Forwarded-For.
const TRUST_PROXY = process.env.TRUST_PROXY === "1";

const SALT = crypto.getRandomValues(new Uint8Array(16));
const counts = new Map<string, { count: number; reset: number }>();

// Drop finished windows, so counts never outlive their minute by much.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of counts) if (entry.reset <= now) counts.delete(key);
}, WINDOW_MS).unref();

function clientHash(req: Request, ip: string | undefined): string {
  const forwarded = TRUST_PROXY ? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
  return new Bun.CryptoHasher("sha256")
    .update(SALT)
    .update(forwarded || ip || "unknown")
    .digest("hex");
}

export type Verdict = {
  ok: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
};

/** Count one request and say whether it is allowed. */
export function check(req: Request, ip: string | undefined, path: string): Verdict {
  const rule = RULES.find((r) => r.match(req.method, path))!;
  const key = `${rule.name}:${clientHash(req, ip)}`;
  const now = Date.now();

  let entry = counts.get(key);
  if (!entry || entry.reset <= now) {
    entry = { count: 0, reset: now + WINDOW_MS };
    counts.set(key, entry);
  }
  entry.count++;

  return {
    ok: entry.count <= rule.max,
    limit: rule.max,
    remaining: Math.max(0, rule.max - entry.count),
    resetSeconds: Math.ceil((entry.reset - now) / 1000),
  };
}

/** Standard rate limit headers, so API clients can pace themselves. */
export function headers(v: Verdict): Record<string, string> {
  return {
    "RateLimit-Limit": String(v.limit),
    "RateLimit-Remaining": String(v.remaining),
    "RateLimit-Reset": String(v.resetSeconds),
  };
}
