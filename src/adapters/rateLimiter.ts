import { Clock, RateLimitResult, RateLimiterAdapter } from "../types.js";
import { SystemClock } from "./clock.js";

interface CounterState {
  count: number;
  resetAtMs: number;
}

export class InMemoryRateLimiterAdapter implements RateLimiterAdapter {
  private readonly buckets = new Map<string, CounterState>();
  private readonly clock: Clock;

  constructor(clock: Clock = new SystemClock()) {
    this.clock = clock;
  }

  async consume(
    bucket: string,
    limit: number,
    windowSeconds: number,
  ): Promise<RateLimitResult> {
    const nowMs = this.clock.now().getTime();
    const windowMs = windowSeconds * 1000;
    const existing = this.buckets.get(bucket);

    if (!existing || existing.resetAtMs <= nowMs) {
      const resetAtMs = nowMs + windowMs;
      this.buckets.set(bucket, { count: 1, resetAtMs });
      return {
        allowed: true,
        remaining: Math.max(0, limit - 1),
        limit,
        resetAtIso: new Date(resetAtMs).toISOString(),
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
      return {
        allowed: false,
        remaining: 0,
        limit,
        resetAtIso: new Date(existing.resetAtMs).toISOString(),
        retryAfterSeconds,
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, limit - existing.count),
      limit,
      resetAtIso: new Date(existing.resetAtMs).toISOString(),
      retryAfterSeconds: 0,
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

/**
 * Production Cloudflare KV-backed rate limiter with fixed-window counters.
 */
export class KvRateLimiterAdapter implements RateLimiterAdapter {
  private readonly kv: KvNamespaceLike;
  private readonly clock: Clock;

  constructor(kv: KvNamespaceLike, clock: Clock = new SystemClock()) {
    this.kv = kv;
    this.clock = clock;
  }

  async consume(
    bucket: string,
    limit: number,
    windowSeconds: number,
  ): Promise<RateLimitResult> {
    const nowMs = this.clock.now().getTime();
    const windowMs = windowSeconds * 1000;
    const key = `rl:${bucket}`;

    let state: CounterState | null = null;
    try {
      const raw = await this.kv.get(key);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CounterState>;
        if (typeof parsed.count === "number" && typeof parsed.resetAtMs === "number") {
          state = { count: parsed.count, resetAtMs: parsed.resetAtMs };
        }
      }
    } catch {
      state = null;
    }

    if (!state || state.resetAtMs <= nowMs) {
      const resetAtMs = nowMs + windowMs;
      const next: CounterState = { count: 1, resetAtMs };
      await this.kv.put(key, JSON.stringify(next), {
        expirationTtl: Math.max(60, windowSeconds),
      });
      return {
        allowed: true,
        remaining: Math.max(0, limit - 1),
        limit,
        resetAtIso: new Date(resetAtMs).toISOString(),
        retryAfterSeconds: 0,
      };
    }

    if (state.count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((state.resetAtMs - nowMs) / 1000));
      return {
        allowed: false,
        remaining: 0,
        limit,
        resetAtIso: new Date(state.resetAtMs).toISOString(),
        retryAfterSeconds,
      };
    }

    const next: CounterState = { count: state.count + 1, resetAtMs: state.resetAtMs };
    const ttl = Math.max(60, Math.ceil((state.resetAtMs - nowMs) / 1000));
    await this.kv.put(key, JSON.stringify(next), { expirationTtl: ttl });

    return {
      allowed: true,
      remaining: Math.max(0, limit - next.count),
      limit,
      resetAtIso: new Date(state.resetAtMs).toISOString(),
      retryAfterSeconds: 0,
    };
  }
}

/**
 * Hashes client IP into a short non-reversible hex token so raw IPs
 * are never stored in KV keys or telemetry.
 */
export async function hashClientKey(rawIp: string): Promise<string> {
  const normalized = (rawIp || "unknown").trim();
  const data = new TextEncoder().encode(`cac-rl-v1:${normalized}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let out = "";
  for (let i = 0; i < 12; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}
