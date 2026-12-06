/**
 * Per-instance fixed window. Vercel does not share this map across instances.
 * A rejected call is not stored, so the window does not slide forward on spam.
 */
export type RateLimiter = {
  allow(key: string, now: number): boolean;
};

export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    allow(key, now) {
      const kept = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
      if (kept.length >= limit) {
        hits.set(key, kept);
        return false;
      }
      kept.push(now);
      hits.set(key, kept);
      if (hits.size > 5_000) {
        const oldest = hits.keys().next().value;
        if (oldest !== undefined) hits.delete(oldest);
      }
      return true;
    },
  };
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (!forwarded) return "unknown";
  const first = forwarded.split(",")[0]?.trim() ?? "";
  if (first.length === 0 || first.length > 80) return "unknown";
  return first;
}
