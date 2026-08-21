import type { MarketplaceId, Offer, ProductRef } from '@buy-smart/core';
import { getMarketplace, parseProductUrl } from '@buy-smart/core';
import type { PoliteHttp } from '../http.ts';
import { extractOfferFromHtml } from '../extract/product.ts';
import { ProviderError, type MarketplaceProvider, type ProviderContext, type SearchQuery } from '../types.ts';

/**
 * Search URL per marketplace. Kept here rather than in `core` because it is a
 * fetching concern: `core` must stay free of anything that talks to a network
 * so it can run inside the extension content script.
 */
const SEARCH_URLS: Readonly<Record<MarketplaceId, (q: string) => string>> = {
  amazon_in: (q) => `https://www.amazon.in/s?k=${encodeURIComponent(q)}`,
  flipkart: (q) => `https://www.flipkart.com/search?q=${encodeURIComponent(q)}`,
  myntra: (q) => `https://www.myntra.com/${encodeURIComponent(q.replace(/\s+/g, '-'))}`,
  ajio: (q) => `https://www.ajio.com/search/?text=${encodeURIComponent(q)}`,
  croma: (q) => `https://www.croma.com/search/?q=${encodeURIComponent(q)}`,
  reliance_digital: (q) => `https://www.reliancedigital.in/search?q=${encodeURIComponent(q)}`,
  tata_cliq: (q) => `https://www.tatacliq.com/search/?searchCategory=all&text=${encodeURIComponent(q)}`,
  nykaa: (q) => `https://www.nykaa.com/search/result/?q=${encodeURIComponent(q)}`,
  jiomart: (q) => `https://www.jiomart.com/search/${encodeURIComponent(q)}`,
  vijay_sales: (q) => `https://www.vijaysales.com/search/${encodeURIComponent(q)}`,
};

const HREF_RE = /href=["']([^"']+)["']/gi;

/**
 * Reads offers from a marketplace's own public product pages.
 *
 * Deliberately limited to *structured* data — the JSON-LD and Open Graph blocks
 * marketplaces publish for search engines. No CSS-selector scraping of prices
 * out of layout markup: that breaks on every redesign, and a comparison shopper
 * shown a stale price is worse served than one shown no price.
 *
 * Search works by reading product links off the marketplace's own search page
 * and then looking each one up. It is the fragile half of this adapter, and the
 * reason `capabilities.search` is a flag the registry can turn off per
 * marketplace when an official API is available instead.
 */
export class StructuredDataProvider implements MarketplaceProvider {
  readonly capabilities: { lookup: boolean; search: boolean; source: 'structured_data' };
  readonly marketplace: MarketplaceId;
  private readonly http: PoliteHttp;

  constructor(marketplace: MarketplaceId, http: PoliteHttp, options: { search?: boolean } = {}) {
    this.marketplace = marketplace;
    this.http = http;
    this.capabilities = {
      lookup: true,
      search: (options.search ?? true) && SEARCH_URLS[marketplace] !== undefined,
      source: 'structured_data',
    };
  }

  async lookup(ref: ProductRef, ctx: ProviderContext): Promise<Offer | null> {
    const descriptor = getMarketplace(ref.marketplace);
    if (!descriptor) throw new ProviderError(`unknown marketplace ${ref.marketplace}`, ref.marketplace, undefined, false);

    const url = ref.url || descriptor.url.canonical(ref.productId, ref.variantId);
    let html: string;
    try {
      html = await this.http.text(url, {
        marketplace: this.marketplace,
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
    } catch (error) {
      if (error instanceof ProviderError && !error.retryable) return null;
      throw error;
    }

    const offer = extractOfferFromHtml(html, {
      ref,
      currency: descriptor.currency,
      now: ctx.now(),
    });
    if (!offer) {
      ctx.log('extract_failed', { marketplace: this.marketplace, url });
      return null;
    }
    return offer;
  }

  async search(query: SearchQuery, ctx: ProviderContext): Promise<Offer[]> {
    const build = SEARCH_URLS[this.marketplace];
    if (!build || !this.capabilities.search) return [];
    const limit = Math.min(query.limit ?? 5, 10);

    let html: string;
    try {
      html = await this.http.text(build(query.text), {
        marketplace: this.marketplace,
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
    } catch (error) {
      ctx.log('search_failed', { marketplace: this.marketplace, error: String(error) });
      return [];
    }

    const refs = this.productRefsFromSearchHtml(html, limit);
    if (refs.length === 0) {
      ctx.log('search_no_links', { marketplace: this.marketplace, query: query.text });
      return [];
    }

    // One failing product page must not take the whole marketplace down.
    const settled = await Promise.allSettled(refs.map((ref) => this.lookup(ref, ctx)));
    return settled
      .filter((r): r is PromiseFulfilledResult<Offer | null> => r.status === 'fulfilled')
      .map((r) => r.value)
      .filter((offer): offer is Offer => offer !== null);
  }

  /** Pull distinct product refs out of a search results page's links. */
  private productRefsFromSearchHtml(html: string, limit: number): ProductRef[] {
    const host = getMarketplace(this.marketplace)?.hosts[0] ?? '';
    const seen = new Set<string>();
    const refs: ProductRef[] = [];

    for (const match of html.matchAll(HREF_RE)) {
      const href = match[1] ?? '';
      if (href === '' || href.startsWith('#')) continue;
      const absolute = href.startsWith('http') ? href : `https://www.${host}${href.startsWith('/') ? '' : '/'}${href}`;
      const parsed = parseProductUrl(absolute);
      if (!parsed.ok || parsed.value.ref.marketplace !== this.marketplace) continue;
      if (seen.has(parsed.value.ref.productId)) continue;
      seen.add(parsed.value.ref.productId);
      refs.push(parsed.value.ref);
      if (refs.length >= limit) break;
    }
    return refs;
  }
}

export { SEARCH_URLS };
