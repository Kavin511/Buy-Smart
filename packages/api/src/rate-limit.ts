/** Fixed-window per-key rate limiter. */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly windowMs: number;
  private readonly max: number;
  private readonly clock: () => number;

  constructor(options: { windowMs: number; max: number; clock?: () => number }) {
    this.windowMs = options.windowMs;
    this.max = options.max;
    this.clock = options.clock ?? Date.now;
  }

  check(key: string): { allowed: boolean; remaining: number; retryAfterMs: number } {
    const now = this.clock();
    const entry = this.hits.get(key);

    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.hits.size > 10_000) this.prune(now);
      return { allowed: true, remaining: this.max - 1, retryAfterMs: 0 };
    }

    entry.count += 1;
    if (entry.count > this.max) {
      return { allowed: false, remaining: 0, retryAfterMs: entry.resetAt - now };
    }
    return { allowed: true, remaining: this.max - entry.count, retryAfterMs: 0 };
  }

  private prune(now: number): void {
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
  }
}
