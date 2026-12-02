export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** Seconds until the current window resets. Always >= 1 for a rejection. */
  retryAfter: number;
  remaining: number;
  limit: number;
}

/**
 * Pluggable rate limiter. Sync and async implementations are both accepted;
 * the runtime awaits the decision, so a shared Postgres-backed limiter can be
 * injected without changing 429/metrics behaviour.
 */
export interface RateLimiter {
  consume(key: string, now?: number): RateLimitDecision | Promise<RateLimitDecision>;
}

interface WindowState {
  windowStart: number;
  count: number;
}

/**
 * Fixed-window limiter, in memory per process.
 *
 * A fixed window is intentionally simple: no timers, no async work, and a
 * bounded map. The trade-off (a burst across a window boundary) is acceptable
 * for per-instance abuse protection; multi-replica deployments should enforce a
 * second limit at the ingress.
 */
export class FixedWindowRateLimiter implements RateLimiter {
  private readonly windows = new Map<string, WindowState>();

  constructor(
    private readonly options: RateLimitOptions,
    private readonly maxKeys = 10_000
  ) {
    if (!Number.isFinite(options.windowMs) || options.windowMs <= 0) {
      throw new RangeError("rateLimit.windowMs must be a positive number");
    }
    if (!Number.isInteger(options.max) || options.max < 1) {
      throw new RangeError("rateLimit.max must be a positive integer");
    }
  }

  consume(key: string, now: number = Date.now()): RateLimitDecision {
    this.prune(now);
    const current = this.windows.get(key);
    if (!current || now - current.windowStart >= this.options.windowMs) {
      this.windows.set(key, { windowStart: now, count: 1 });
      return {
        allowed: true,
        retryAfter: this.secondsUntilReset(now, now),
        remaining: Math.max(0, this.options.max - 1),
        limit: this.options.max
      };
    }

    if (current.count >= this.options.max) {
      return {
        allowed: false,
        retryAfter: Math.max(1, this.secondsUntilReset(current.windowStart, now)),
        remaining: 0,
        limit: this.options.max
      };
    }

    current.count += 1;
    return {
      allowed: true,
      retryAfter: this.secondsUntilReset(current.windowStart, now),
      remaining: Math.max(0, this.options.max - current.count),
      limit: this.options.max
    };
  }

  /** Exposed for tests and diagnostics; not part of the HTTP contract. */
  get size(): number {
    return this.windows.size;
  }

  reset(): void {
    this.windows.clear();
  }

  private secondsUntilReset(windowStart: number, now: number): number {
    return Math.ceil((windowStart + this.options.windowMs - now) / 1000);
  }

  private prune(now: number): void {
    if (this.windows.size < this.maxKeys) return;
    for (const [key, state] of this.windows) {
      if (now - state.windowStart >= this.options.windowMs) {
        this.windows.delete(key);
      }
    }
  }
}
