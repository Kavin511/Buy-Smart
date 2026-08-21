import type { Offer, ProductCategory, ProductRef } from '@buy-smart/core';
import { fromMajor } from '@buy-smart/core';
import type { PoliteHttp } from '../http.ts';
import { signRequest } from './sigv4.ts';
import { extractAttributesFor } from './shared.ts';
import { inferCategory } from '../extract/product.ts';
import { ProviderError, type MarketplaceProvider, type ProviderContext, type SearchQuery } from '../types.ts';

const HOST = 'webservices.amazon.in';
const REGION = 'eu-west-1';
const SERVICE = 'ProductAdvertisingAPI';
const MARKETPLACE = 'www.amazon.in';

/** The subset of PA-API item resources we need for a comparison row. */
const RESOURCES = [
  'ItemInfo.Title',
  'ItemInfo.ByLineInfo',
  'ItemInfo.Classifications',
  'ItemInfo.ExternalIds',
  'ItemInfo.ProductInfo',
  'Images.Primary.Large',
  'Offers.Listings.Price',
  'Offers.Listings.Availability.Message',
  'Offers.Listings.MerchantInfo',
  'Offers.Summaries.LowestPrice',
];

interface PaapiItem {
  ASIN?: string;
  DetailPageURL?: string;
  ItemInfo?: {
    Title?: { DisplayValue?: string };
    ByLineInfo?: { Brand?: { DisplayValue?: string }; Manufacturer?: { DisplayValue?: string } };
    Classifications?: { ProductGroup?: { DisplayValue?: string } };
    ExternalIds?: { EANs?: { DisplayValues?: string[] }; UPCs?: { DisplayValues?: string[] } };
    ProductInfo?: { Color?: { DisplayValue?: string }; Size?: { DisplayValue?: string } };
  };
  Images?: { Primary?: { Large?: { URL?: string } } };
  Offers?: {
    Listings?: Array<{
      Price?: { Amount?: number; Currency?: string; Savings?: { Amount?: number } };
      Availability?: { Message?: string };
      MerchantInfo?: { Name?: string };
    }>;
  };
}

/**
 * Amazon Product Advertising API v5.
 *
 * Used whenever PA-API credentials are configured. Note the eligibility catch
 * that bites every new affiliate: Amazon only issues PA-API access after the
 * Associates account has made qualifying sales, so a fresh deployment will not
 * have it. That is precisely why the registry falls back rather than failing —
 * see `docs/affiliate-onboarding.md`.
 */
export class AmazonPaapiProvider implements MarketplaceProvider {
  readonly marketplace = 'amazon_in';
  readonly capabilities = { lookup: true, search: true, source: 'api' as const };

  private readonly http: PoliteHttp;

  constructor(http: PoliteHttp) {
    this.http = http;
  }

  private async call<T>(operation: 'GetItems' | 'SearchItems', payload: object, ctx: ProviderContext): Promise<T> {
    const accessKey = ctx.credentials['AMAZON_PAAPI_ACCESS_KEY'];
    const secretKey = ctx.credentials['AMAZON_PAAPI_SECRET_KEY'];
    const partnerTag = ctx.credentials['AMAZON_ASSOCIATES_TAG'];
    if (!accessKey || !secretKey || !partnerTag) {
      throw new ProviderError('Amazon PA-API credentials missing', this.marketplace, undefined, false);
    }

    const body = JSON.stringify({
      ...payload,
      PartnerTag: partnerTag,
      PartnerType: 'Associates',
      Marketplace: MARKETPLACE,
      Resources: RESOURCES,
    });
    const path = `/paapi5/${operation.toLowerCase()}`;
    const signed = signRequest({
      method: 'POST',
      host: HOST,
      path,
      region: REGION,
      service: SERVICE,
      accessKey,
      secretKey,
      payload: body,
      headers: {
        'content-encoding': 'amz-1.0',
        'content-type': 'application/json; charset=utf-8',
        'x-amz-target': `com.amazon.paapi5.v1.ProductAdvertisingAPIv1.${operation}`,
      },
    });

    return this.http.json<T>(signed.url, {
      method: 'POST',
      marketplace: this.marketplace,
      headers: signed.headers,
      body: signed.body,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
  }

  async lookup(ref: ProductRef, ctx: ProviderContext): Promise<Offer | null> {
    const response = await this.call<{ ItemsResult?: { Items?: PaapiItem[] } }>(
      'GetItems',
      { ItemIds: [ref.productId] },
      ctx,
    );
    const item = response.ItemsResult?.Items?.[0];
    return item ? this.toOffer(item, ctx.now()) : null;
  }

  async search(query: SearchQuery, ctx: ProviderContext): Promise<Offer[]> {
    try {
      const response = await this.call<{ SearchResult?: { Items?: PaapiItem[] } }>(
        'SearchItems',
        {
          Keywords: query.text,
          ItemCount: Math.min(query.limit ?? 8, 10),
          ...(query.brand ? { Brand: query.brand } : {}),
        },
        ctx,
      );
      return (response.SearchResult?.Items ?? [])
        .map((item) => this.toOffer(item, ctx.now()))
        .filter((offer): offer is Offer => offer !== null);
    } catch (error) {
      ctx.log('amazon_search_failed', { error: String(error) });
      return [];
    }
  }

  private toOffer(item: PaapiItem, now: number): Offer | null {
    const asin = item.ASIN;
    const title = item.ItemInfo?.Title?.DisplayValue;
    const listing = item.Offers?.Listings?.[0];
    const amount = listing?.Price?.Amount;
    if (!asin || !title || amount === undefined) return null;

    const savings = listing?.Price?.Savings?.Amount ?? 0;
    const category = classify(item.ItemInfo?.Classifications?.ProductGroup?.DisplayValue, title);
    const ean = item.ItemInfo?.ExternalIds?.EANs?.DisplayValues?.[0];
    const upc = item.ItemInfo?.ExternalIds?.UPCs?.DisplayValues?.[0];
    const brand =
      item.ItemInfo?.ByLineInfo?.Brand?.DisplayValue ?? item.ItemInfo?.ByLineInfo?.Manufacturer?.DisplayValue;

    const provided: Record<string, string> = {};
    const color = item.ItemInfo?.ProductInfo?.Color?.DisplayValue;
    const size = item.ItemInfo?.ProductInfo?.Size?.DisplayValue;
    if (color) provided['color'] = color;
    if (size) provided['size'] = size;

    return {
      ref: {
        marketplace: this.marketplace,
        productId: asin,
        url: item.DetailPageURL ?? `https://www.amazon.in/dp/${asin}`,
      },
      title,
      ...(brand ? { brand } : {}),
      category,
      ...(item.Images?.Primary?.Large?.URL ? { imageUrl: item.Images.Primary.Large.URL } : {}),
      price: fromMajor(amount, 'INR'),
      ...(savings > 0 ? { listPrice: fromMajor(amount + savings, 'INR') } : {}),
      availability: { inStock: !/unavailable|out of stock/i.test(listing?.Availability?.Message ?? '') },
      ...(listing?.MerchantInfo?.Name ? { seller: { name: listing.MerchantInfo.Name } } : {}),
      ...(ean || upc ? { identifiers: { gtin: ean ?? (upc as string), asin } } : { identifiers: { asin } }),
      attributes: extractAttributesFor(title, category, provided),
      fetchedAt: now,
    };
  }
}

function classify(productGroup: string | undefined, title: string): ProductCategory {
  const fromTitle = inferCategory(`${productGroup ?? ''} ${title}`);
  return fromTitle;
}
