import { ApiError } from './errors.ts';
import type {
  AlertDto, ApiErrorBody, ComparisonDto, DevicePlatform, DeviceRegistrationDto,
  HistoryDto, MarketplaceDto, OfferDto, ResolveDto,
} from './types.ts';

export interface ClientOptions {
  readonly baseUrl: string;
  /** Stable per-install id that owns this client's watchlist. */
  readonly userId?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * Generate the per-install id used to own a watchlist.
 *
 * No email, no login, no personal data — the id is meaningless outside this
 * install, which keeps price alerts working without collecting anything.
 */
export function generateUserId(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return random.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32).padEnd(12, '0');
}

export class BuySmartClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly doFetch: typeof globalThis.fetch;
  private userId: string | undefined;

  constructor(options: ClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.userId = options.userId;
  }

  setUserId(id: string): void {
    this.userId = id;
  }

  private async request<T>(
    path: string,
    init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
  ): Promise<T> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await this.doFetch(`${this.baseUrl}${path}`, {
        method: init.method ?? 'GET',
        signal,
        headers: {
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(this.userId ? { 'x-user-id': this.userId } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    } catch (error) {
      // A caller-driven abort is not a failure to report; let it propagate so
      // superseded requests do not flash an error in the UI.
      if (init.signal?.aborted) throw error;
      const timedOut = timeout.aborted;
      throw new ApiError({
        code: timedOut ? 'timeout' : 'network_error',
        message: timedOut ? 'The request timed out.' : 'Could not reach the server.',
      });
    }

    if (response.status === 204) return undefined as T;

    const requestId = response.headers.get('x-request-id') ?? undefined;
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }

    if (!response.ok) {
      const body = payload as ApiErrorBody | undefined;
      throw new ApiError({
        code: body?.error?.code ?? 'internal_error',
        message: body?.error?.message ?? `Request failed with status ${response.status}.`,
        status: response.status,
        ...(body?.error?.hostname ? { hostname: body.error.hostname } : {}),
        ...(requestId ? { requestId } : {}),
        retryable: response.status === 429 || response.status >= 500,
      });
    }

    return payload as T;
  }

  /** Find the same product cheaper elsewhere. */
  compare(url: string, signal?: AbortSignal): Promise<ComparisonDto> {
    return this.request<ComparisonDto>('/v1/compare', {
      method: 'POST', body: { url }, ...(signal ? { signal } : {}),
    });
  }

  /** Identify the product behind a URL without the cross-marketplace fan-out. */
  resolve(url: string, signal?: AbortSignal): Promise<ResolveDto> {
    return this.request<ResolveDto>('/v1/resolve', {
      method: 'POST', body: { url }, ...(signal ? { signal } : {}),
    });
  }

  search(query: string, signal?: AbortSignal): Promise<{ query: string; offers: OfferDto[] }> {
    return this.request(`/v1/search?q=${encodeURIComponent(query)}`, { ...(signal ? { signal } : {}) });
  }

  history(refKey: string, days = 90, signal?: AbortSignal): Promise<HistoryDto> {
    return this.request(`/v1/products/${encodeURIComponent(refKey)}/history?days=${days}`, {
      ...(signal ? { signal } : {}),
    });
  }

  marketplaces(signal?: AbortSignal): Promise<{ marketplaces: MarketplaceDto[] }> {
    return this.request('/v1/marketplaces', { ...(signal ? { signal } : {}) });
  }

  createAlert(url: string, targetPrice: number): Promise<{ alert: AlertDto }> {
    return this.request('/v1/alerts', { method: 'POST', body: { url, targetPrice } });
  }

  listAlerts(): Promise<{ alerts: AlertDto[] }> {
    return this.request('/v1/alerts');
  }

  deleteAlert(id: string): Promise<void> {
    return this.request(`/v1/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  /**
   * Erase everything the service holds for this install.
   *
   * Irreversible. Both app stores require a deletion path that does not depend
   * on having an account to sign into.
   */
  deleteMyData(): Promise<{ deleted: { alerts: number; devices: number } }> {
    return this.request('/v1/me', { method: 'DELETE' });
  }

  /**
   * Register this install's push token so price-drop alerts can reach it.
   *
   * The response reports whether the server can actually deliver, so a client
   * never promises a notification the backend has no credentials to send.
   */
  registerDevice(token: string, platform: DevicePlatform): Promise<DeviceRegistrationDto> {
    return this.request('/v1/devices', { method: 'POST', body: { token, platform } });
  }

  health(): Promise<{ status: string; providerMode: string; pushEnabled?: boolean }> {
    return this.request('/health');
  }
}
