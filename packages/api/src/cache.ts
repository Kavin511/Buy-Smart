/**
 * TTL cache with single-flight de-duplication.
 *
 * The de-duplication is the important half. A price-comparison endpoint gets
 * hammered with the same popular URL from many users at once; without
 * single-flight, ten simultaneous requests for the same iPhone become ten
 * parallel fan-outs across ten marketplaces — a hundred outbound requests for
 * one answer, which is both slow and the fastest way to get rate-limited.
 */
export class TtlCache<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly clock: () => number;

  constructor(options: { ttlMs: number; maxEntries?: number; clock?: () => number }) {
    this.ttlMs = options.ttlMs;
    this.maxEntries = options.maxEntries ?? 5000;
    this.clock = options.clock ?? Date.now;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.clock()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.entries.size >= this.maxEntries) {
      // Cheap bounded eviction: drop the oldest insertion.
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
    this.entries.set(key, { value, expiresAt: this.clock() + this.ttlMs });
  }

  /** Return the cached value, or compute it once no matter how many callers ask. */
  async fetch(key: string, compute: () => Promise<T>): Promise<{ value: T; hit: boolean }> {
    const cached = this.get(key);
    if (cached !== undefined) return { value: cached, hit: true };

    const pending = this.inFlight.get(key);
    if (pending) return { value: await pending, hit: true };

    const promise = compute()
      .then((value) => {
        this.set(key, value);
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return { value: await promise, hit: false };
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}
