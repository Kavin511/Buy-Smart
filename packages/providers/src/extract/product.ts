import type { Attributes, CurrencyCode, Money, Offer, ProductCategory, ProductRef } from '@buy-smart/core';
import { extractAttributes, parseMoney } from '@buy-smart/core';
import { findProductNode, pageTitle, parseMetaTags, parseMicrodata, scalar } from './jsonld.ts';

export interface ExtractOptions {
  readonly ref: ProductRef;
  readonly currency: CurrencyCode;
  readonly now: number;
  readonly category?: ProductCategory;
}

/** schema.org availability URLs, normalized to a boolean we can act on. */
function parseAvailability(value: string | null): boolean | null {
  if (!value) return null;
  const token = value.split('/').pop()?.toLowerCase() ?? '';
  if (['instock', 'onlineonly', 'limitedavailability', 'presale', 'instoreonly'].includes(token)) return true;
  if (['outofstock', 'soldout', 'discontinued', 'backorder'].includes(token)) return false;
  return null;
}

/** Pick the buyable offer out of `offers`, which may be an Offer, an array, or an AggregateOffer. */
function pickOffer(offers: unknown): Record<string, unknown> | null {
  if (!offers) return null;
  if (Array.isArray(offers)) {
    // Prefer an in-stock offer; among those, the cheapest.
    const parsed = offers.filter((o): o is Record<string, unknown> => !!o && typeof o === 'object');
    const inStock = parsed.filter((o) => parseAvailability(scalar(o['availability'])) !== false);
    const pool = inStock.length > 0 ? inStock : parsed;
    return pool.sort((a, b) => Number(scalar(a['price']) ?? Infinity) - Number(scalar(b['price']) ?? Infinity))[0] ?? null;
  }
  if (typeof offers === 'object') {
    const record = offers as Record<string, unknown>;
    // AggregateOffer: lowPrice is the figure a shopper actually sees.
    if (record['lowPrice'] !== undefined && record['price'] === undefined) {
      return { ...record, price: record['lowPrice'] };
    }
    return record;
  }
  return null;
}

function toMoney(value: unknown, fallbackCurrency: CurrencyCode, declared?: unknown): Money | null {
  const raw = scalar(value);
  if (raw === null) return null;
  const currency = (scalar(declared) ?? fallbackCurrency).toUpperCase();
  const known = ['INR', 'USD', 'EUR', 'GBP', 'AED'].includes(currency)
    ? (currency as CurrencyCode)
    : fallbackCurrency;
  return parseMoney(raw, known);
}

/**
 * Build an {@link Offer} from a product page's HTML.
 *
 * Sources are tried in descending trustworthiness: JSON-LD (the marketplace's
 * own machine-readable description), then Open Graph / product meta tags, then
 * microdata, then the `<title>`. Returns null when no price can be established,
 * because an offer without a price is useless to a comparison and worse than
 * absent — it would render as a broken row.
 */
export function extractOfferFromHtml(html: string, options: ExtractOptions): Offer | null {
  const product = findProductNode(html);
  const meta = parseMetaTags(html);
  const micro = parseMicrodata(html);
  const jsonOffer = pickOffer(product?.['offers']);

  const title =
    scalar(product?.['name']) ??
    meta['og:title'] ??
    micro['name'] ??
    pageTitle(html);
  if (!title) return null;

  const price =
    toMoney(jsonOffer?.['price'], options.currency, jsonOffer?.['priceCurrency']) ??
    toMoney(meta['product:price:amount'], options.currency, meta['product:price:currency']) ??
    toMoney(meta['og:price:amount'], options.currency, meta['og:price:currency']) ??
    toMoney(micro['price'], options.currency, micro['pricecurrency']);
  if (!price) return null;

  const listPrice =
    toMoney(product?.['listPrice'], options.currency) ??
    toMoney(jsonOffer?.['listPrice'], options.currency) ??
    toMoney(jsonOffer?.['highPrice'], options.currency);

  const brand = scalar(product?.['brand']) ?? meta['product:brand'] ?? micro['brand'] ?? undefined;
  const image = scalar(product?.['image']) ?? meta['og:image'] ?? micro['image'] ?? undefined;

  const inStock =
    parseAvailability(scalar(jsonOffer?.['availability'])) ??
    parseAvailability(meta['product:availability'] ?? null) ??
    parseAvailability(micro['availability'] ?? null) ??
    true;

  const rating = Number(scalar((product?.['aggregateRating'] as Record<string, unknown>)?.['ratingValue']));
  const ratingCount = Number(
    scalar(
      (product?.['aggregateRating'] as Record<string, unknown>)?.['reviewCount'] ??
        (product?.['aggregateRating'] as Record<string, unknown>)?.['ratingCount'],
    ),
  );

  const gtin =
    scalar(product?.['gtin13']) ?? scalar(product?.['gtin']) ??
    scalar(product?.['gtin12']) ?? scalar(product?.['gtin8']) ?? scalar(product?.['ean']) ?? undefined;
  const mpn = scalar(product?.['mpn']) ?? undefined;
  const sku = scalar(product?.['sku']) ?? undefined;

  const category = options.category ?? inferCategory(scalar(product?.['category']) ?? title);
  const attributes: Attributes = extractAttributes(title, {
    category,
    provided: collectProvidedAttributes(product),
  });

  const seller = scalar((jsonOffer?.['seller'] as Record<string, unknown>)?.['name'] ?? jsonOffer?.['seller']);

  return {
    ref: options.ref,
    title: title.replace(/\s+/g, ' ').trim(),
    ...(brand ? { brand } : {}),
    category,
    ...(image ? { imageUrl: image } : {}),
    price,
    ...(listPrice && listPrice.minor > price.minor ? { listPrice } : {}),
    availability: { inStock },
    ...(Number.isFinite(rating) && rating > 0 ? { rating } : {}),
    ...(Number.isFinite(ratingCount) && ratingCount > 0 ? { ratingCount } : {}),
    ...(seller ? { seller: { name: seller } } : {}),
    ...(gtin || mpn || sku ? { identifiers: { ...(gtin ? { gtin } : {}), ...(mpn ? { mpn } : mpn === undefined && sku ? { mpn: sku } : {}) } } : {}),
    attributes,
    fetchedAt: options.now,
  };
}

/** schema.org `additionalProperty` entries, which is where specs usually live. */
function collectProvidedAttributes(product: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!product) return out;
  const extra = product['additionalProperty'];
  const list = Array.isArray(extra) ? extra : extra ? [extra] : [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const name = scalar(record['name']);
    const value = scalar(record['value']);
    if (name && value) out[name] = value;
  }
  for (const key of ['color', 'size', 'model', 'weight', 'material']) {
    const value = scalar(product[key]);
    if (value) out[key] = value;
  }
  return out;
}

const CATEGORY_HINTS: Array<[ProductCategory, RegExp]> = [
  ['mobiles', /\b(smart\s?phones?|mobile\s?phones?|iphones?|galaxy|redmi|realme|oneplus|5g\s?phones?)\b/i],
  ['computers', /\b(laptops?|notebooks?|macbooks?|desktops?|monitors?|ssds?|graphics\s?cards?|keyboards?|mouse|mice)\b/i],
  ['appliances', /\b(refrigerators?|fridges?|washing\s?machines?|air\s?conditioners?|microwaves?|dishwashers?|geysers?)\b/i],
  ['electronics', /\b(headphones?|earbuds?|earphones?|speakers?|smart\s?watch(es)?|televisions?|tvs?|cameras?|tablets?|power\s?banks?)\b/i],
  ['beauty', /\b(shampoos?|lipsticks?|serums?|moisturis\w*|fragrances?|perfumes?|creams?|foundations?|sunscreens?)\b/i],
  ['fashion', /\b(t-?shirts?|shirts?|jeans|kurtas?|sarees?|dress(es)?|shoes?|sneakers?|sandals?|trousers?|jackets?)\b/i],
  ['grocery', /\b(atta|rice|dals?|salt|sugar|edible\s?oil|biscuits?|snacks?|tea|coffee|spices?)\b/i],
  ['books', /\b(paperback|hardcover|isbn|novels?)\b/i],
  ['toys', /\b(toys?|lego|puzzles?|board\s?games?)\b/i],
  ['sports', /\b(cricket\s?bats?|footballs?|dumbbells?|treadmills?|yoga\s?mats?|rackets?)\b/i],
  ['home', /\b(sofas?|mattress(es)?|curtains?|bedsheets?|cookware|utensils?)\b/i],
];

/** Coarse category guess. Only used to steer attribute extraction and fan-out. */
export function inferCategory(text: string): ProductCategory {
  for (const [category, pattern] of CATEGORY_HINTS) {
    if (pattern.test(text)) return category;
  }
  return 'unknown';
}
