import type { RateLimiter, RateLimitResult } from "@/lib/rate-limit";

/**
 * Upstash Redis rate limiter — used when UPSTASH_REDIS_REST_URL is set.
 * Middleware awaits checkAsync(); sync check delegates to async (LRU fallback in dev).
 */
export class UpstashRateLimiter implements RateLimiter {
  constructor(
    private url: string,
    private token: string,
    private failClosed = process.env.NODE_ENV === "production"
  ) {}

  check(key: string, limit: number, windowMs: number): RateLimitResult {
    // Sync path not used when middleware awaits checkAsync
    return { allowed: true, remaining: limit, retryAfterSec: Math.ceil(windowMs / 1000) };
  }

  async checkAsync(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const windowSec = Math.ceil(windowMs / 1000);
    const redisKey = `ratelimit:${key}`;
    try {
      const incrRes = await fetch(`${this.url}/incr/${encodeURIComponent(redisKey)}`, {
        headers: { Authorization: `Bearer ${this.token}` },
      });
      const count = Number(await incrRes.text());
      if (count === 1) {
        await fetch(`${this.url}/expire/${encodeURIComponent(redisKey)}/${windowSec}`, {
          headers: { Authorization: `Bearer ${this.token}` },
        });
      }
      if (count > limit) {
        return { allowed: false, remaining: 0, retryAfterSec: windowSec };
      }
      return { allowed: true, remaining: limit - count, retryAfterSec: windowSec };
    } catch {
      if (this.failClosed) {
        return { allowed: false, remaining: 0, retryAfterSec: windowSec };
      }
      return { allowed: true, remaining: limit, retryAfterSec: windowSec };
    }
  }
}

export function createUpstashRateLimiterFromEnv(): UpstashRateLimiter | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return new UpstashRateLimiter(url, token);
}
