import type { Offer, ProductCategory, ProductRef } from '@buy-smart/core';
import { fromMajor } from '@buy-smart/core';
import type { PoliteHttp } from '../http.ts';
import { extractAttributesFor } from './shared.ts';
import { ProviderError, type MarketplaceProvider, type ProviderContext, type SearchQuery } from '../types.ts';

/** Shape of the fields we consume from Flipkart's affiliate product feed. */
interface FlipkartProduct {
  productBaseInfoV1?: {
    productId?: string;
    title?: string;
    productDescription?: string;
    imageUrls?: Record<string, string>;
    maximumRetailPrice?: { amount?: number; currency?: string };
    flipkartSellingPrice?: { amount?: number; currency?: string };
    flipkartSpecialPrice?: { amount?: number; currency?: string };
    productUrl?: string;
    productBrand?: string;
    inStock?: boolean;
    codAvailable?: boolean;
    categoryPath?: string;
    attributes?: Record<string, string>;
  };
}

/**
 * Flipkart Affiliate API.
 *
 * Preferred over page parsing whenever `FLIPKART_AFFILIATE_ID` and
 * `FLIPKART_AFFILIATE_TOKEN` are set: the feed is authoritative, it is what the
 * affiliate agreement expects us to use, and it will not break on a redesign.
 */
export class FlipkartApiProvider implements MarketplaceProvider {
  readonly marketplace = 'flipkart';
  readonly capabilities = { lookup: true, search: true, source: 'api' as const };

  private readonly http: PoliteHttp;

  constructor(http: PoliteHttp) {
    this.http = http;
  }

  private headers(ctx: ProviderContext): Record<string, string> {
    const id = ctx.credentials['FLIPKART_AFFILIATE_ID'];
    const token = ctx.credentials['FLIPKART_AFFILIATE_TOKEN'];
    if (!id || !token) {
      throw new ProviderError('Flipkart affiliate credentials missing', this.marketplace, undefined, false);
    }
    return { 'Fk-Affiliate-Id': id, 'Fk-Affiliate-Token': token };
  }

  async lookup(ref: ProductRef, ctx: ProviderContext): Promise<Offer | null> {
    const url = `https://affiliate-api.flipkart.net/affiliate/1.0/product.json?id=${encodeURIComponent(ref.productId)}`;
    const body = await this.http.json<{ productInfoList?: FlipkartProduct[] }>(url, {
      marketplace: this.marketplace,
      headers: this.headers(ctx),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    const first = body.productInfoList?.[0];
    return first ? this.toOffer(first, ref, ctx.now()) : null;
  }

  async search(query: SearchQuery, ctx: ProviderContext): Promise<Offer[]> {
    const url = `https://affiliate-api.flipkart.net/affiliate/1.0/search.json?query=${encodeURIComponent(query.text)}&resultCount=${Math.min(query.limit ?? 8, 10)}`;
    try {
      const body = await this.http.json<{ products?: FlipkartProduct[] }>(url, {
        marketplace: this.marketplace,
        headers: this.headers(ctx),
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
      return (body.products ?? [])
        .map((product) => {
          const id = product.productBaseInfoV1?.productId;
          if (!id) return null;
          return this.toOffer(product, {
            marketplace: this.marketplace,
            productId: id,
            url: product.productBaseInfoV1?.productUrl ?? `https://www.flipkart.com/product/p/itm?pid=${id}`,
          }, ctx.now());
        })
        .filter((offer): offer is Offer => offer !== null);
    } catch (error) {
      ctx.log('flipkart_search_failed', { error: String(error) });
      return [];
    }
  }

  private toOffer(product: FlipkartProduct, ref: ProductRef, now: number): Offer | null {
    const info = product.productBaseInfoV1;
    const title = info?.title;
    // Special price is the price actually charged; selling price is the fallback.
    const amount = info?.flipkartSpecialPrice?.amount ?? info?.flipkartSellingPrice?.amount;
    if (!title || amount === undefined) return null;

    const mrp = info?.maximumRetailPrice?.amount;
    const price = fromMajor(amount, 'INR');
    return {
      ref: { ...ref, url: info?.productUrl ?? ref.url },
      title,
      ...(info?.productBrand ? { brand: info.productBrand } : {}),
      category: categoryFromPath(info?.categoryPath),
      ...(info?.imageUrls ? { imageUrl: pickLargestImage(info.imageUrls) } : {}),
      price,
      ...(mrp !== undefined && mrp > amount ? { listPrice: fromMajor(mrp, 'INR') } : {}),
      availability: { inStock: info?.inStock ?? true },
      attributes: extractAttributesFor(title, categoryFromPath(info?.categoryPath), info?.attributes),
      fetchedAt: now,
    };
  }
}

function pickLargestImage(images: Record<string, string>): string {
  // Keys look like "200x200", "400x400", "unknown". Prefer the biggest.
  const entries = Object.entries(images);
  const sized = entries
    .map(([key, url]) => ({ url, width: Number(/^(\d+)x/.exec(key)?.[1] ?? 0) }))
    .sort((a, b) => b.width - a.width);
  return sized[0]?.url ?? entries[0]?.[1] ?? '';
}

function categoryFromPath(path: string | undefined): ProductCategory {
  if (!path) return 'unknown';
  const lower = path.toLowerCase();
  if (lower.includes('mobile')) return 'mobiles';
  if (lower.includes('computer') || lower.includes('laptop')) return 'computers';
  if (lower.includes('appliance')) return 'appliances';
  if (lower.includes('clothing') || lower.includes('footwear')) return 'fashion';
  if (lower.includes('beauty') || lower.includes('personal')) return 'beauty';
  if (lower.includes('grocery') || lower.includes('food')) return 'grocery';
  if (lower.includes('book')) return 'books';
  if (lower.includes('toy')) return 'toys';
  if (lower.includes('sport')) return 'sports';
  if (lower.includes('home') || lower.includes('furniture')) return 'home';
  if (lower.includes('electronic') || lower.includes('audio')) return 'electronics';
  return 'unknown';
}
