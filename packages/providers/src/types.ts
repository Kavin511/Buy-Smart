import type { MarketplaceId, Offer, ProductCategory, ProductRef } from '@buy-smart/core';

/** Where an offer's data came from. Surfaced to the user, because it changes how much to trust it. */
export type DataSource =
  /** Official affiliate/product API. Authoritative. */
  | 'api'
  /** Parsed from the marketplace's own structured data (JSON-LD/microdata). */
  | 'structured_data'
  /** Parsed from page HTML with site-specific selectors. Most fragile. */
  | 'html'
  /** Local fixture. Used in development, tests and CI. */
  | 'fixture';

export interface SearchQuery {
  readonly text: string;
  readonly category?: ProductCategory;
  /** Restrict to a brand when we know it — cuts irrelevant results sharply. */
  readonly brand?: string;
  readonly limit?: number;
}

export interface ProviderContext {
  /** Injected so tests never touch the network and the API can add caching. */
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => number;
  readonly credentials: Readonly<Record<string, string | undefined>>;
  readonly log: (event: string, data?: Record<string, unknown>) => void;
  readonly signal?: AbortSignal;
}

export interface ProviderCapabilities {
  /** Can look up a specific product by its native id. */
  readonly lookup: boolean;
  /** Can run a text search, which is what cross-marketplace matching needs. */
  readonly search: boolean;
  readonly source: DataSource;
}

export interface MarketplaceProvider {
  readonly marketplace: MarketplaceId;
  readonly capabilities: ProviderCapabilities;
  /** Fetch a single known product. Returns null when it no longer exists. */
  lookup(ref: ProductRef, ctx: ProviderContext): Promise<Offer | null>;
  /** Find candidate products by text. Returns [] rather than throwing on no results. */
  search(query: SearchQuery, ctx: ProviderContext): Promise<Offer[]>;
}

export class ProviderError extends Error {
  readonly marketplace: MarketplaceId;
  /** Whether retrying later could succeed. */
  readonly retryable: boolean;

  constructor(message: string, marketplace: MarketplaceId, cause?: unknown, retryable = true) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ProviderError';
    this.marketplace = marketplace;
    this.retryable = retryable;
  }
}
