import { LRUCache } from "lru-cache";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimiter {
  check(key: string, limit: number, windowMs: number): RateLimitResult;
  checkAsync?(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
}

type Entry = { count: number; resetAt: number };

class LruRateLimiter implements RateLimiter {
  private cache = new LRUCache<string, Entry>({ max: 10_000 });

  check(key: string, limit: number, windowMs: number): RateLimitResult {
    const now = Date.now();
    const entry = this.cache.get(key);
    if (!entry || now >= entry.resetAt) {
      this.cache.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, remaining: limit - 1, retryAfterSec: Math.ceil(windowMs / 1000) };
    }
    if (entry.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }
    entry.count += 1;
    this.cache.set(key, entry);
    return { allowed: true, remaining: limit - entry.count, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
}

let limiter: RateLimiter = new LruRateLimiter();

export function setRateLimiter(next: RateLimiter): void {
  limiter = next;
}

export function getRateLimiter(): RateLimiter {
  return limiter;
}

const USER_LIMIT = 100;
const IP_LIMIT = 200;
const WINDOW_MS = 60_000;

function checkSync(keys: { userId?: string; ip?: string }): RateLimitResult {
  if (keys.userId) {
    const user = limiter.check(`user:${keys.userId}`, USER_LIMIT, WINDOW_MS);
    if (!user.allowed) return user;
  }
  if (keys.ip) {
    const ip = limiter.check(`ip:${keys.ip}`, IP_LIMIT, WINDOW_MS);
    if (!ip.allowed) return ip;
  }
  return { allowed: true, remaining: USER_LIMIT, retryAfterSec: 60 };
}

export function checkErpnextRateLimits(keys: { userId?: string; ip?: string }): RateLimitResult {
  return checkSync(keys);
}

export async function checkErpnextRateLimitsAsync(keys: {
  userId?: string;
  ip?: string;
}): Promise<RateLimitResult> {
  if (limiter.checkAsync) {
    if (keys.userId) {
      const user = await limiter.checkAsync(`user:${keys.userId}`, USER_LIMIT, WINDOW_MS);
      if (!user.allowed) return user;
    }
    if (keys.ip) {
      const ip = await limiter.checkAsync(`ip:${keys.ip}`, IP_LIMIT, WINDOW_MS);
      if (!ip.allowed) return ip;
    }
    return { allowed: true, remaining: USER_LIMIT, retryAfterSec: 60 };
  }
  return checkSync(keys);
}
