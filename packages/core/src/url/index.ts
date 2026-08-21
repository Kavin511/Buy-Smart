import type { ProductRef } from '../types.ts';
import { marketplaceForHost, type MarketplaceDescriptor } from './marketplaces.ts';

export * from './marketplaces.ts';

/**
 * Query parameters that carry no product identity: analytics, session state and
 * affiliate tags from *other* people's links. Stripped before we canonicalise,
 * so the same product shared from two places dedupes to one cache key.
 */
const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
  'gclid', 'fbclid', 'msclkid', 'igshid', 'ref', 'ref_', 'referrer', 'source',
  'tag', 'ascsubtag', 'linkcode', 'creative', 'creativeasin', 'linkid', 'camp',
  '_encoding', 'psc', 'th', 'smid', 'qid', 'sr', 'sprefix', 'crid', 'keywords',
  'affid', 'affextparam1', 'affextparam2', 'cmpid', 'icid', 'otracker',
  'otracker1', 'srno', 'ppt', 'ppn', 'ssid', 'fm', 'iid', 'cid', 'store',
  'spid', 'marketplace', 'q', 'sid', 'as', 'rt', 'ct', 'from', 'clickid',
  'subid', 'sub_id', 'aff_id', 'transaction_id', 'irclickid', 'ranmid',
]);

function stripTracking(u: URL, keep: readonly string[] = []): URL {
  const keepSet = new Set(keep.map((k) => k.toLowerCase()));
  for (const key of [...u.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (keepSet.has(lower)) continue;
    if (TRACKING_PARAMS.has(lower) || lower.startsWith('utm_') || lower.startsWith('pd_rd_') || lower.startsWith('pf_rd_')) {
      u.searchParams.delete(key);
    }
  }
  u.hash = '';
  return u;
}

export interface ParsedProductUrl {
  readonly ref: ProductRef;
  readonly marketplace: MarketplaceDescriptor;
  /** The user's original URL with tracking removed, kept for "open original". */
  readonly cleanedUrl: string;
}

export type UrlParseFailure =
  | { readonly kind: 'invalid_url'; readonly message: string }
  | { readonly kind: 'unsupported_marketplace'; readonly hostname: string }
  | { readonly kind: 'not_a_product_page'; readonly marketplace: string };

export type UrlParseResult =
  | { readonly ok: true; readonly value: ParsedProductUrl }
  | { readonly ok: false; readonly error: UrlParseFailure };

/** Accept bare `amazon.in/dp/X` as well as fully-qualified URLs. */
function coerceUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  // Only assume a missing scheme when the input actually starts with something
  // host-shaped. Prepending `https://` unconditionally turns typed nonsense
  // into a valid URL with hostname "nonsense", which then reports the wrong
  // error ("unsupported marketplace") to the user.
  if (!hasScheme && !/^[a-z0-9-]+(\.[a-z0-9-]+)+(?=[/:?#]|$)/i.test(trimmed)) return null;
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u;
  } catch {
    return null;
  }
}

/**
 * Turn a shared product URL into a canonical {@link ProductRef}.
 *
 * This is deliberately the single entry point for "what product is this?" —
 * the extension, the API and the mobile share-sheet all call it, so a URL
 * shape we learn to handle is handled everywhere at once.
 */
export function parseProductUrl(input: string): UrlParseResult {
  const url = coerceUrl(input);
  if (!url) {
    return { ok: false, error: { kind: 'invalid_url', message: `not a usable URL: ${input.slice(0, 120)}` } };
  }

  const marketplace = marketplaceForHost(url.hostname);
  if (!marketplace) {
    return { ok: false, error: { kind: 'unsupported_marketplace', hostname: url.hostname } };
  }

  const cleaned = stripTracking(new URL(url.href), marketplace.url.keepParams);
  const haystack = `${cleaned.pathname}${cleaned.search}`;

  for (const pattern of marketplace.url.patterns) {
    const match = pattern.exec(haystack);
    const id = match?.groups?.['id'];
    if (!id) continue;
    const variant = match?.groups?.['variant'] ?? cleaned.searchParams.get('lid') ?? undefined;
    const ref: ProductRef = {
      marketplace: marketplace.id,
      productId: normalizeProductId(marketplace.id, id),
      url: marketplace.url.canonical(normalizeProductId(marketplace.id, id), variant),
      ...(variant ? { variantId: variant } : {}),
    };
    return { ok: true, value: { ref, marketplace, cleanedUrl: cleaned.href } };
  }

  return { ok: false, error: { kind: 'not_a_product_page', marketplace: marketplace.id } };
}

/** Case rules differ per marketplace; ASINs and Flipkart pids are upper-case. */
function normalizeProductId(marketplace: string, id: string): string {
  if (marketplace === 'amazon_in' || marketplace === 'flipkart') return id.toUpperCase();
  return id;
}

/** True when the URL points at a marketplace we know, product page or not. */
export function isSupportedUrl(input: string): boolean {
  const url = coerceUrl(input);
  return url ? marketplaceForHost(url.hostname) !== undefined : false;
}

/**
 * Stable cache/database key for a product. Includes the variant because a
 * 256 GB phone is not the same row as the 128 GB one.
 */
export function refKey(ref: ProductRef): string {
  return ref.variantId
    ? `${ref.marketplace}:${ref.productId}:${ref.variantId}`
    : `${ref.marketplace}:${ref.productId}`;
}

/** Pull the first http(s) URL out of arbitrary shared text (WhatsApp, share sheets). */
export function extractUrlFromText(text: string): string | null {
  const match = /https?:\/\/[^\s<>"')\]]+/i.exec(text);
  return match ? match[0] : null;
}
