import type { MarketplaceId, Offer, ProductRef } from '@buy-smart/core';
import { allMarketplaces, marketplacesForCategory } from '@buy-smart/core';
import { PoliteHttp, type HttpOptions } from './http.ts';
import { FixtureProvider } from './adapters/fixture.ts';
import { StructuredDataProvider } from './adapters/structured-data.ts';
import { FlipkartApiProvider } from './adapters/flipkart-api.ts';
import { AmazonPaapiProvider } from './adapters/amazon-paapi.ts';
import type { MarketplaceProvider, ProviderContext, SearchQuery } from './types.ts';

export type RegistryMode =
  /** Never touch the network. Local catalog only. */
  | 'fixture'
  /** Official APIs where configured, public product pages otherwise. */
  | 'live'
  /** `live` when anything is configured to make it work, else `fixture`. */
  | 'auto';

export interface RegistryConfig {
  readonly credentials: Readonly<Record<string, string | undefined>>;
  readonly mode?: RegistryMode;
  readonly http?: HttpOptions;
  readonly fetch?: typeof globalThis.fetch;
  /**
   * Reading a marketplace's public pages is a decision with legal and
   * operational weight, so it is opt-in rather than the default.
   */
  readonly allowPageReads?: boolean;
}

export interface FanOutResult {
  readonly offers: readonly Offer[];
  /** Marketplaces that errored or timed out, so the UI can admit the gap. */
  readonly failed: readonly MarketplaceId[];
}

export class ProviderRegistry {
  private readonly providers = new Map<MarketplaceId, MarketplaceProvider>();
  readonly mode: RegistryMode;

  constructor(config: RegistryConfig) {
    const http = new PoliteHttp(config.fetch ?? globalThis.fetch, config.http ?? {});
    const creds = config.credentials;

    const hasAmazonApi = Boolean(creds['AMAZON_PAAPI_ACCESS_KEY'] && creds['AMAZON_PAAPI_SECRET_KEY'] && creds['AMAZON_ASSOCIATES_TAG']);
    const hasFlipkartApi = Boolean(creds['FLIPKART_AFFILIATE_ID'] && creds['FLIPKART_AFFILIATE_TOKEN']);
    const canGoLive = hasAmazonApi || hasFlipkartApi || config.allowPageReads === true;

    this.mode = config.mode === 'auto' || config.mode === undefined
      ? (canGoLive ? 'live' : 'fixture')
      : config.mode;

    for (const marketplace of allMarketplaces()) {
      if (this.mode === 'fixture') {
        this.providers.set(marketplace.id, new FixtureProvider(marketplace.id));
        continue;
      }
      if (marketplace.id === 'amazon_in' && hasAmazonApi) {
        this.providers.set(marketplace.id, new AmazonPaapiProvider(http));
        continue;
      }
      if (marketplace.id === 'flipkart' && hasFlipkartApi) {
        this.providers.set(marketplace.id, new FlipkartApiProvider(http));
        continue;
      }
      if (config.allowPageReads) {
        this.providers.set(marketplace.id, new StructuredDataProvider(marketplace.id, http));
        continue;
      }
      // No API and page reads disabled: serve what we have rather than nothing.
      this.providers.set(marketplace.id, new FixtureProvider(marketplace.id));
    }
  }

  get(marketplace: MarketplaceId): MarketplaceProvider | undefined {
    return this.providers.get(marketplace);
  }

  /** Every marketplace that can answer a text search — the fan-out target set. */
  searchable(): MarketplaceProvider[] {
    return [...this.providers.values()].filter((p) => p.capabilities.search);
  }

  async lookup(ref: ProductRef, ctx: ProviderContext): Promise<Offer | null> {
    const provider = this.providers.get(ref.marketplace);
    if (!provider) return null;
    return provider.lookup(ref, ctx);
  }

  /**
   * Search every relevant marketplace at once.
   *
   * One slow or broken marketplace must never hold up the comparison: each
   * provider gets its own deadline, failures are collected rather than thrown,
   * and the caller reports them so the UI can say the list is partial instead
   * of quietly implying it is complete.
   */
  async searchAll(
    query: SearchQuery,
    ctx: ProviderContext,
    options: { readonly only?: readonly MarketplaceId[]; readonly perProviderTimeoutMs?: number } = {},
  ): Promise<FanOutResult> {
    const category = query.category ?? 'unknown';
    const relevant = new Set(marketplacesForCategory(category).map((m) => m.id));
    const targets = this.searchable().filter(
      (p) => relevant.has(p.marketplace) && (!options.only || options.only.includes(p.marketplace)),
    );

    const timeoutMs = options.perProviderTimeoutMs ?? 6000;
    const offers: Offer[] = [];
    const failed: MarketplaceId[] = [];

    const settled = await Promise.allSettled(
      targets.map(async (provider) => {
        // The timer must be cleared on the winning path too, or a fast provider
        // still leaves a pending handle holding the event loop open for the
        // full timeout.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const result = await Promise.race([
            provider.search(query, ctx),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new Error(`${provider.marketplace} search timed out after ${timeoutMs}ms`)),
                timeoutMs,
              );
            }),
          ]);
          return { marketplace: provider.marketplace, result };
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
      }),
    );

    for (const [index, outcome] of settled.entries()) {
      const marketplace = targets[index]?.marketplace ?? 'unknown';
      if (outcome.status === 'fulfilled') {
        offers.push(...outcome.value.result);
      } else {
        failed.push(marketplace);
        ctx.log('provider_search_failed', { marketplace, error: String(outcome.reason) });
      }
    }

    return { offers, failed };
  }
}

export function createProviderRegistry(config: RegistryConfig): ProviderRegistry {
  return new ProviderRegistry(config);
}
