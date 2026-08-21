import type { CurrencyCode, Offer, ProductCategory, TradeIdentifiers } from '../types.ts';
import { fromMajor } from '../util/money.ts';

/** Build a minimal Offer for tests and fixtures. */
export function offer(init: {
  marketplace: string;
  id: string;
  title: string;
  priceMajor: number;
  brand?: string;
  category?: ProductCategory;
  currency?: CurrencyCode;
  identifiers?: TradeIdentifiers;
  inStock?: boolean;
  deliveryFeeMajor?: number;
}): Offer {
  const currency = init.currency ?? 'INR';
  return {
    ref: {
      marketplace: init.marketplace,
      productId: init.id,
      url: `https://example.test/${init.marketplace}/${init.id}`,
    },
    title: init.title,
    ...(init.brand ? { brand: init.brand } : {}),
    category: init.category ?? 'unknown',
    price: fromMajor(init.priceMajor, currency),
    availability: {
      inStock: init.inStock ?? true,
      ...(init.deliveryFeeMajor !== undefined
        ? { deliveryFee: fromMajor(init.deliveryFeeMajor, currency) }
        : {}),
    },
    ...(init.identifiers ? { identifiers: init.identifiers } : {}),
    fetchedAt: 1_700_000_000_000,
  };
}
