import { ProviderError } from './types.ts';

/**
 * Polite HTTP for marketplace fetching.
 *
 * Marketplaces block aggressive clients, and rightly so. Every outbound request
 * goes through here so that per-host concurrency, spacing, timeouts and backoff
 * are enforced in exactly one place rather than remembered per adapter.
 */

export interface HttpOptions {
  /** Max simultaneous requests to a single host. */
  readonly concurrencyPerHost?: number;
  /** Minimum gap between two requests to the same host, ms. */
  readonly minIntervalMs?: number;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly userAgent?: string;
}

const DEFAULTS: Required<HttpOptions> = {
  concurrencyPerHost: 2,
  minIntervalMs: 350,
  timeoutMs: 8000,
  maxRetries: 2,
  userAgent: 'BuySmartBot/0.1 (+https://buysmart.example/bot; price comparison)',
};

interface HostState {
  active: number;
  lastStartedAt: number;
  queue: Array<() => void>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class PoliteHttp {
  private readonly opts: Required<HttpOptions>;
  private readonly hosts = new Map<string, HostState>();
  private readonly baseFetch: typeof globalThis.fetch;

  constructor(baseFetch: typeof globalThis.fetch, options: HttpOptions = {}) {
    this.baseFetch = baseFetch;
    this.opts = { ...DEFAULTS, ...options };
  }

  private state(host: string): HostState {
    let s = this.hosts.get(host);
    if (!s) {
      s = { active: 0, lastStartedAt: 0, queue: [] };
      this.hosts.set(host, s);
    }
    return s;
  }

  /** Acquire a slot for `host`, waiting for both concurrency and spacing. */
  private async acquire(host: string): Promise<void> {
    const s = this.state(host);
    if (s.active >= this.opts.concurrencyPerHost) {
      await new Promise<void>((resolve) => s.queue.push(resolve));
    }
    s.active += 1;
    const gap = this.opts.minIntervalMs - (Date.now() - s.lastStartedAt);
    if (gap > 0) await sleep(gap);
    s.lastStartedAt = Date.now();
  }

  private release(host: string): void {
    const s = this.state(host);
    s.active = Math.max(0, s.active - 1);
    const next = s.queue.shift();
    if (next) next();
  }

  /**
   * Fetch with timeout and bounded retry.
   *
   * 429 and 5xx are retried with exponential backoff and honour `Retry-After`.
   * 4xx other than 429 is not retried — the request is wrong, and hammering it
   * is exactly what gets an IP banned.
   */
  async request(url: string, init: RequestInit & { marketplace: string }): Promise<Response> {
    const host = new URL(url).host;
    const { marketplace, ...rest } = init;

    for (let attempt = 0; attempt <= this.opts.maxRetries; attempt += 1) {
      await this.acquire(host);
      const timeout = AbortSignal.timeout(this.opts.timeoutMs);
      const signal = rest.signal ? AbortSignal.any([rest.signal, timeout]) : timeout;
      try {
        const response = await this.baseFetch(url, {
          ...rest,
          signal,
          headers: {
            'user-agent': this.opts.userAgent,
            accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
            'accept-language': 'en-IN,en;q=0.9',
            ...(rest.headers ?? {}),
          },
        });

        if (response.ok) return response;

        const retryable = response.status === 429 || response.status >= 500;
        if (!retryable || attempt === this.opts.maxRetries) {
          throw new ProviderError(`HTTP ${response.status} for ${url}`, marketplace, undefined, retryable);
        }
        const retryAfter = Number(response.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2 ** attempt * 500);
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        if (attempt === this.opts.maxRetries) {
          throw new ProviderError(`request failed: ${String(error)}`, marketplace, error, true);
        }
        await sleep(2 ** attempt * 500);
      } finally {
        this.release(host);
      }
    }
    throw new ProviderError('unreachable retry exhaustion', marketplace, undefined, true);
  }

  async text(url: string, init: RequestInit & { marketplace: string }): Promise<string> {
    return (await this.request(url, init)).text();
  }

  async json<T>(url: string, init: RequestInit & { marketplace: string }): Promise<T> {
    return (await this.request(url, init)).json() as Promise<T>;
  }
}
