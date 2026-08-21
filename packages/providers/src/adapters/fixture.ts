import type { CurrencyCode, Discount, Offer, ProductCategory, ProductRef } from '@buy-smart/core';
import { fromMajor, getMarketplace, isPlausibleCandidate } from '@buy-smart/core';
import type { MarketplaceProvider, ProviderContext, SearchQuery } from '../types.ts';
import catalog from '../../fixtures/catalog.json' with { type: 'json' };

interface FixtureRow {
  marketplace: string;
  id: string;
  title: string;
  brand?: string;
  category?: string;
  price: number;
  listPrice?: number;
  deliveryFee?: number;
  inStock?: boolean;
  rating?: number;
  ratingCount?: number;
  gtin?: string;
  mpn?: string;
  image?: string;
  discounts?: Array<{ kind: Discount['kind']; label: string; amount: number; conditional: boolean }>;
}

const ROWS = (catalog as { offers: FixtureRow[] }).offers;

function toOffer(row: FixtureRow, now: number): Offer {
  const marketplace = getMarketplace(row.marketplace);
  const currency: CurrencyCode = marketplace?.currency ?? 'INR';
  const ref: ProductRef = {
    marketplace: row.marketplace,
    productId: row.id,
    url: marketplace?.url.canonical(row.id) ?? `https://example.test/${row.marketplace}/${row.id}`,
  };
  return {
    ref,
    title: row.title,
    ...(row.brand ? { brand: row.brand } : {}),
    category: (row.category ?? 'unknown') as ProductCategory,
    ...(row.image ? { imageUrl: row.image } : {}),
    price: fromMajor(row.price, currency),
    ...(row.listPrice ? { listPrice: fromMajor(row.listPrice, currency) } : {}),
    availability: {
      inStock: row.inStock ?? true,
      ...(row.deliveryFee ? { deliveryFee: fromMajor(row.deliveryFee, currency) } : {}),
    },
    ...(row.rating ? { rating: row.rating } : {}),
    ...(row.ratingCount ? { ratingCount: row.ratingCount } : {}),
    ...(row.gtin || row.mpn ? { identifiers: { ...(row.gtin ? { gtin: row.gtin } : {}), ...(row.mpn ? { mpn: row.mpn } : {}) } } : {}),
    ...(row.discounts
      ? {
          discounts: row.discounts.map((d) => ({
            kind: d.kind, label: d.label, conditional: d.conditional, amount: fromMajor(d.amount, currency),
          })),
        }
      : {}),
    fetchedAt: now,
  };
}

/**
 * Serves offers from a local catalog.
 *
 * This is what makes the product runnable — and reviewable — with no affiliate
 * accounts, no scraping and no network. `npm run dev` gives real comparisons
 * over realistically messy data, and CI exercises the full request path.
 */
export class FixtureProvider implements MarketplaceProvider {
  readonly capabilities = { lookup: true, search: true, source: 'fixture' as const };
  readonly marketplace: string;

  constructor(marketplace: string) {
    this.marketplace = marketplace;
  }

  async lookup(ref: ProductRef, ctx: ProviderContext): Promise<Offer | null> {
    const row = ROWS.find((r) => r.marketplace === ref.marketplace && r.id === ref.productId);
    return row ? toOffer(row, ctx.now()) : null;
  }

  /**
   * Recall-oriented search over the catalog.
   *
   * Uses the same `isPlausibleCandidate` gate a real provider should use, so
   * the fixture path exercises the production recall/precision split rather
   * than a stricter rule that would quietly hide the near-misses the matching
   * engine exists to adjudicate.
   */
  async search(query: SearchQuery, ctx: ProviderContext): Promise<Offer[]> {
    if (query.text.trim() === '') return [];
    const limit = query.limit ?? 8;

    return ROWS.filter((row) => row.marketplace === this.marketplace)
      .filter((row) => !query.category || row.category === query.category || row.category === undefined)
      .filter((row) => isPlausibleCandidate(query.text, row.title))
      .slice(0, limit)
      .map((row) => toOffer(row, ctx.now()));
  }
}

/** Every marketplace present in the fixture catalog. */
export function fixtureMarketplaces(): string[] {
  return [...new Set(ROWS.map((r) => r.marketplace))];
}
