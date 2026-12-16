import { randomUUID } from 'node:crypto';
import type { Comparison, Offer, PriceStats, ProductRef } from '@buy-smart/core';
import {
  allMarketplaces, buildComparison, buildRegistry, formatMoney, getMarketplace, landedPrice,
  parseProductUrl, priceStats, refKey as toRefKey, searchQueryForOffer, shortenerForHost, fromMajor,
} from '@buy-smart/core';
import type { AffiliateRegistry } from '@buy-smart/core';
import { createProviderRegistry, type ProviderContext, type ProviderRegistry } from '@buy-smart/providers';
import type { Config } from './config.ts';
import type { Logger } from './log.ts';
import { TtlCache } from './cache.ts';
import { expandShortLink } from './expand-url.ts';
import { createExpoPushSender, type PushSender } from './push.ts';
import type { ClickRecord, DevicePlatform, DeviceToken, PriceAlert, Store } from './store/types.ts';

export type ServiceFailure =
  | { readonly code: 'invalid_url'; readonly message: string }
  | { readonly code: 'unsupported_marketplace'; readonly message: string; readonly hostname: string }
  | { readonly code: 'not_a_product_page'; readonly message: string }
  | { readonly code: 'product_not_found'; readonly message: string };

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ServiceFailure };

export interface CompareResult {
  readonly comparison: Comparison;
  readonly stats: PriceStats | null;
  readonly cached: boolean;
}

export interface ServiceDeps {
  readonly config: Config;
  readonly store: Store;
  readonly logger: Logger;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => number;
  readonly registry?: ProviderRegistry;
  readonly push?: PushSender;
  /** Override short-link expansion. Injected in tests to avoid real network. */
  readonly expandShortLink?: (url: string, signal?: AbortSignal) => Promise<string | null>;
}

const DAY_MS = 86_400_000;

export class ComparisonService {
  private readonly config: Config;
  private readonly store: Store;
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly registry: ProviderRegistry;
  private readonly affiliates: AffiliateRegistry;
  private readonly comparisons: TtlCache<Comparison>;
  private readonly offers: TtlCache<Offer | null>;
  private readonly push: PushSender;
  private readonly expandShortLink: (url: string, signal?: AbortSignal) => Promise<string | null>;

  constructor(deps: ServiceDeps) {
    this.config = deps.config;
    this.store = deps.store;
    this.logger = deps.logger;
    this.now = deps.now ?? Date.now;
    this.registry =
      deps.registry ??
      createProviderRegistry({
        credentials: this.config.credentials,
        mode: this.config.mode,
        allowPageReads: this.config.allowPageReads,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      });
    this.affiliates = buildRegistry(this.config.credentials);
    this.push =
      deps.push ??
      createExpoPushSender({
        ...(this.config.expoAccessToken ? { accessToken: this.config.expoAccessToken } : {}),
        logger: this.logger,
      });
    const expandFetch = deps.fetch ?? globalThis.fetch;
    this.expandShortLink =
      deps.expandShortLink ??
      ((url, signal) =>
        expandShortLink(
          url,
          { fetch: expandFetch, logger: this.logger, isShortener: (h) => shortenerForHost(h) !== undefined },
          signal,
        ));
    this.comparisons = new TtlCache<Comparison>({ ttlMs: this.config.cacheTtlMs, clock: this.now });
    // Single offers are cached for a third as long: the extension badge asks for
    // them constantly, but a stale headline price is the one thing users notice.
    this.offers = new TtlCache<Offer | null>({ ttlMs: Math.floor(this.config.cacheTtlMs / 3), clock: this.now });
  }

  get providerMode(): string {
    return this.registry.mode;
  }

  /** Whether a price-drop alert can actually reach a device. Surfaced to clients. */
  get pushEnabled(): boolean {
    return this.push.enabled;
  }

  registerDevice(userId: string, token: string, platform: DevicePlatform): { deliveryEnabled: boolean } {
    const now = this.now();
    this.store.registerDevice({ token, userId, platform, registeredAt: now, lastSeenAt: now });
    this.logger.info('device_registered', { platform, push: this.push.enabled });
    return { deliveryEnabled: this.push.enabled };
  }

  private context(signal?: AbortSignal): ProviderContext {
    return {
      fetch: globalThis.fetch,
      now: this.now,
      credentials: this.config.credentials,
      log: (event: string, data?: Record<string, unknown>) => this.logger.debug(event, data),
      ...(signal ? { signal } : {}),
    };
  }

  /** Resolve a shared URL to the offer the user is looking at. */
  async resolve(url: string, signal?: AbortSignal): Promise<Result<Offer>> {
    let parsed = parseProductUrl(url);

    // Official shorteners (`amzn.in/d/…`) carry no product id — the ASIN only
    // appears after a redirect. Follow it once and re-parse the resolved URL.
    if (!parsed.ok && parsed.error.kind === 'unsupported_marketplace' && shortenerForHost(parsed.error.hostname)) {
      const expanded = await this.expandShortLink(url, signal);
      if (expanded && expanded !== url) {
        this.logger.info('short_link_expanded', { host: parsed.error.hostname });
        parsed = parseProductUrl(expanded);
      }
    }

    if (!parsed.ok) {
      switch (parsed.error.kind) {
        case 'invalid_url':
          return { ok: false, error: { code: 'invalid_url', message: "That doesn't look like a product link." } };
        case 'unsupported_marketplace':
          return {
            ok: false,
            error: {
              code: 'unsupported_marketplace',
              message: `We don't support ${parsed.error.hostname} yet.`,
              hostname: parsed.error.hostname,
            },
          };
        default:
          return {
            ok: false,
            error: { code: 'not_a_product_page', message: 'That link points to the site, but not to a product page.' },
          };
      }
    }

    const ref = parsed.value.ref;
    const { value: offer } = await this.offers.fetch(toRefKey(ref), () =>
      this.registry.lookup(ref, this.context(signal)),
    );

    if (!offer) {
      return { ok: false, error: { code: 'product_not_found', message: 'We could not read that product page.' } };
    }

    this.recordSnapshot(offer);
    return { ok: true, value: offer };
  }

  /**
   * The core operation: given a product URL, find the same product cheaper.
   *
   * Cached and de-duplicated by canonical product key rather than by raw URL, so
   * the same product shared with different tracking parameters — which is most
   * shares — is one cache entry and one fan-out.
   */
  async compare(url: string, signal?: AbortSignal): Promise<Result<CompareResult>> {
    const resolved = await this.resolve(url, signal);
    if (!resolved.ok) return resolved;
    const source = resolved.value;
    const key = toRefKey(source.ref);

    const { value: comparison, hit } = await this.comparisons.fetch(key, async () => {
      const query = searchQueryForOffer(source);
      const started = this.now();

      const { offers, failed } = await this.registry.searchAll(
        { text: query, category: source.category, limit: 8 },
        this.context(signal),
        { perProviderTimeoutMs: Math.floor(this.config.compareTimeoutMs / 2) },
      );

      for (const candidate of offers) this.recordSnapshot(candidate);

      const result = buildComparison(source, offers, {
        affiliates: this.affiliates,
        incompleteMarketplaces: failed,
        now: this.now(),
      });

      this.logger.info('compare_completed', {
        product: key,
        query,
        candidates: offers.length,
        matches: result.matches.length,
        failed,
        savings: result.savings.minor,
        durationMs: this.now() - started,
      });
      return result;
    });

    // Clicks are recorded outside the cached section: a cache hit still needs
    // its redirect ids to resolve, and re-recording is idempotent by click id.
    this.recordClicks(comparison);

    return {
      ok: true,
      value: {
        comparison,
        stats: this.stats(key),
        cached: hit,
      },
    };
  }

  async search(text: string, signal?: AbortSignal): Promise<Offer[]> {
    if (text.trim() === '') return [];
    const { offers } = await this.registry.searchAll({ text, limit: 6 }, this.context(signal));
    for (const offer of offers) this.recordSnapshot(offer);
    return [...offers].sort((a, b) => landedPrice(a).landed.minor - landedPrice(b).landed.minor);
  }

  stats(key: string, windowDays = 90): PriceStats | null {
    const points = this.store.priceHistory(key, this.now() - windowDays * DAY_MS);
    return priceStats(points, windowDays, this.now());
  }

  history(key: string, windowDays = 90) {
    return this.store.priceHistory(key, this.now() - windowDays * DAY_MS);
  }

  /** Record what we just saw, so price history accumulates as a side effect of use. */
  private recordSnapshot(offer: Offer): void {
    this.store.recordPrice(offer.ref, {
      at: offer.fetchedAt,
      price: landedPrice(offer).landed,
      inStock: offer.availability.inStock,
    });
  }

  private recordClicks(comparison: Comparison): void {
    const sourceKey = toRefKey(comparison.source.ref);
    for (const match of comparison.matches) {
      this.store.recordClick({
        clickId: match.affiliate.clickId,
        refKey: toRefKey(match.offer.ref),
        targetUrl: match.affiliate.url,
        network: match.affiliate.network,
        createdAt: comparison.generatedAt,
        sourceRefKey: sourceKey,
      });
    }
  }

  resolveClick(clickId: string): ClickRecord | null {
    return this.store.resolveClick(clickId);
  }

  createAlert(input: {
    userId: string;
    ref: ProductRef;
    productTitle: string;
    targetPriceMajor: number;
  }): PriceAlert {
    const currency = getMarketplace(input.ref.marketplace)?.currency ?? 'INR';
    return this.store.createAlert({
      id: randomUUID(),
      userId: input.userId,
      ref: input.ref,
      refKey: toRefKey(input.ref),
      productTitle: input.productTitle,
      targetPrice: fromMajor(input.targetPriceMajor, currency),
      createdAt: this.now(),
    });
  }

  /** Erase every trace of one install. Irreversible and deliberately so. */
  deleteUserData(userId: string): { alerts: number; devices: number } {
    const removed = this.store.deleteUserData(userId);
    this.logger.info('user_data_deleted', removed);
    return removed;
  }

  listAlerts(userId: string): PriceAlert[] {
    return this.store.listAlerts(userId);
  }

  deleteAlert(id: string, userId: string): boolean {
    return this.store.deleteAlert(id, userId);
  }

  /**
   * Re-check every watched product and return the alerts that should fire.
   *
   * Called by the scheduler. Refreshing through `compare` rather than a bare
   * lookup is deliberate: a price-drop notification is only worth sending if it
   * comes with somewhere to buy it.
   */
  async runAlertSweep(signal?: AbortSignal): Promise<PriceAlert[]> {
    for (const ref of this.store.watchedRefs()) {
      try {
        const offer = await this.registry.lookup(ref, this.context(signal));
        if (offer) this.recordSnapshot(offer);
      } catch (error) {
        this.logger.warn('alert_refresh_failed', { ref: toRefKey(ref), error: String(error) });
      }
    }

    const due = this.store.dueAlerts(this.now());
    if (due.length === 0) return due;

    this.logger.info('alerts_due', { count: due.length });

    for (const alert of due) {
      const latest = this.store.priceHistory(alert.refKey).at(-1);
      if (!latest) continue;

      const devices = this.store.devicesFor(alert.userId);
      const result = await this.push.send(devices, {
        title: `Price drop: ${formatMoney(latest.price)}`,
        body: `${alert.productTitle} is now ${formatMoney(latest.price)}, under your ${formatMoney(alert.targetPrice)} target.`,
        url: alert.ref.url,
      });

      // A token the push service calls permanently dead is dropped, or we would
      // retry it on every sweep forever.
      for (const token of result.invalidTokens) this.store.removeDevice(token);

      // Only mark notified once delivery was attempted, so a push outage does
      // not silently consume the alert's one-per-day allowance.
      if (result.sent > 0 || !this.push.enabled) {
        this.store.markAlertNotified(alert.id, this.now(), latest.price);
      }
    }

    return due;
  }

  marketplaceNames(): Record<string, string> {
    return Object.fromEntries(allMarketplaces().map((m) => [m.id, m.name]));
  }
}
