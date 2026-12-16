import type { Marketplace, MarketplaceId, ProductCategory } from '../types.ts';

/**
 * How to recognise a product URL on a marketplace and pull its native product
 * id out. `patterns` are tried in order against the URL pathname + search.
 *
 * Each pattern must expose a named group `id`, and may expose `variant`.
 */
export interface UrlRules {
  readonly patterns: readonly RegExp[];
  /** Rebuild a clean canonical product URL from an id. */
  readonly canonical: (id: string, variant?: string) => string;
  /** Query params that carry meaning and must survive canonicalisation. */
  readonly keepParams?: readonly string[];
}

export interface MarketplaceDescriptor extends Marketplace {
  readonly url: UrlRules;
}

const ALL: ProductCategory[] = [
  'electronics', 'mobiles', 'computers', 'appliances', 'fashion',
  'beauty', 'grocery', 'home', 'books', 'toys', 'sports',
];

const DESCRIPTORS: readonly MarketplaceDescriptor[] = [
  {
    id: 'amazon_in',
    name: 'Amazon',
    hosts: ['amazon.in'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'amazon_associates',
    categories: ALL,
    url: {
      // ASINs are exactly 10 chars: 'B' + 9 alphanumerics for Amazon-issued
      // ids, or a 10-digit ISBN for books.
      patterns: [
        /\/(?:dp|gp\/product|gp\/aw\/d|product)\/(?<id>[A-Z0-9]{10})(?:[/?#]|$)/i,
        /\/(?<id>[A-Z0-9]{10})(?:\/ref=|\?|#|$)/,
      ],
      canonical: (id) => `https://www.amazon.in/dp/${id}`,
    },
  },
  {
    id: 'flipkart',
    name: 'Flipkart',
    hosts: ['flipkart.com', 'dl.flipkart.com'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'flipkart_affiliate',
    categories: ALL,
    url: {
      // Flipkart's real product key is `pid`; the `itm...` path segment is a
      // listing id that changes, and `lid` identifies the chosen variant.
      patterns: [
        /[?&]pid=(?<id>[A-Z0-9]{12,20})(?:&|$)/i,
        /\/p\/(?<id>itm[a-z0-9]+)/i,
      ],
      canonical: (id, variant) =>
        `https://www.flipkart.com/product/p/itm?pid=${id}${variant ? `&lid=${variant}` : ''}`,
      keepParams: ['pid', 'lid'],
    },
  },
  {
    id: 'myntra',
    name: 'Myntra',
    hosts: ['myntra.com'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'myntra_affiliate',
    categories: ['fashion', 'beauty', 'home', 'sports'],
    url: {
      patterns: [/\/(?<id>\d{5,10})\/buy(?:[/?#]|$)/, /\/p\/(?<id>\d{5,10})(?:[/?#]|$)/],
      canonical: (id) => `https://www.myntra.com/${id}/buy`,
    },
  },
  {
    id: 'ajio',
    name: 'AJIO',
    hosts: ['ajio.com'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'reliance_affiliate',
    categories: ['fashion', 'beauty', 'sports'],
    url: {
      patterns: [/\/p\/(?<id>[a-z0-9_]+)(?:[/?#]|$)/i],
      canonical: (id) => `https://www.ajio.com/p/${id}`,
    },
  },
  {
    id: 'croma',
    name: 'Croma',
    hosts: ['croma.com'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'tata_affiliate',
    categories: ['electronics', 'mobiles', 'computers', 'appliances', 'home'],
    url: {
      patterns: [/\/p\/(?<id>\d{4,12})(?:[/?#]|$)/],
      canonical: (id) => `https://www.croma.com/p/${id}`,
    },
  },
  {
    id: 'reliance_digital',
    name: 'Reliance Digital',
    hosts: ['reliancedigital.in'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'reliance_affiliate',
    categories: ['electronics', 'mobiles', 'computers', 'appliances', 'home'],
    url: {
      patterns: [/\/(?:product|p)\/(?<id>[a-z0-9-]*?(\d{6,}))(?:[/?#]|$)/i],
      canonical: (id) => `https://www.reliancedigital.in/product/${id}`,
    },
  },
  {
    id: 'tata_cliq',
    name: 'Tata CLiQ',
    hosts: ['tatacliq.com', 'luxury.tatacliq.com'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'tata_affiliate',
    categories: ALL,
    url: {
      patterns: [/\/p-(?<id>mp[a-z0-9]+)(?:[/?#]|$)/i],
      canonical: (id) => `https://www.tatacliq.com/product/p-${id}`,
    },
  },
  {
    id: 'nykaa',
    name: 'Nykaa',
    hosts: ['nykaa.com', 'nykaafashion.com'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'nykaa_affiliate',
    categories: ['beauty', 'fashion', 'home'],
    url: {
      patterns: [/\/p\/(?<id>\d{3,12})(?:[/?#]|$)/, /[?&]productId=(?<id>\d+)/i],
      canonical: (id) => `https://www.nykaa.com/p/${id}`,
    },
  },
  {
    id: 'jiomart',
    name: 'JioMart',
    hosts: ['jiomart.com'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'reliance_affiliate',
    categories: ['grocery', 'beauty', 'home', 'appliances', 'electronics', 'fashion', 'toys'],
    url: {
      patterns: [/\/p\/[a-z0-9-]+\/[a-z0-9-]+\/(?<id>\d{6,})(?:[/?#]|$)/i, /\/p\/(?<id>\d{6,})(?:[/?#]|$)/],
      canonical: (id) => `https://www.jiomart.com/p/${id}`,
    },
  },
  {
    id: 'vijay_sales',
    name: 'Vijay Sales',
    hosts: ['vijaysales.com'],
    country: 'IN',
    currency: 'INR',
    affiliateNetwork: 'cuelinks',
    categories: ['electronics', 'mobiles', 'computers', 'appliances'],
    url: {
      patterns: [/\/p\/(?<id>\d{4,12})(?:[/?#]|$)/],
      canonical: (id) => `https://www.vijaysales.com/p/${id}`,
    },
  },
];

const BY_ID = new Map<MarketplaceId, MarketplaceDescriptor>(DESCRIPTORS.map((m) => [m.id, m]));

const BY_HOST = new Map<string, MarketplaceDescriptor>();
for (const m of DESCRIPTORS) {
  for (const host of m.hosts) BY_HOST.set(host, m);
}

export function allMarketplaces(): readonly MarketplaceDescriptor[] {
  return DESCRIPTORS;
}

export function getMarketplace(id: MarketplaceId): MarketplaceDescriptor | undefined {
  return BY_ID.get(id);
}

/**
 * Resolve a hostname to a marketplace, tolerating subdomains and `www.`.
 * `smartphones.amazon.in` and `www.amazon.in` both resolve to `amazon_in`.
 */
export function marketplaceForHost(hostname: string): MarketplaceDescriptor | undefined {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  const direct = BY_HOST.get(host);
  if (direct) return direct;
  // Walk up the domain labels so deep subdomains still resolve.
  const labels = host.split('.');
  for (let i = 1; i < labels.length - 1; i += 1) {
    const parent = labels.slice(i).join('.');
    const found = BY_HOST.get(parent);
    if (found) return found;
  }
  return undefined;
}

/**
 * Official URL shorteners, mapped to the marketplace they belong to.
 *
 * These carry no product id in the link itself — `amzn.in/d/0f4r72E3` only
 * reveals its ASIN after an HTTP redirect. `parseProductUrl` stays offline and
 * cannot follow that; a fetching layer (the API) expands the link and re-parses
 * the result. This map is the allowlist that gates that expansion: only these
 * hosts are ever followed, so the expander can never be pointed at an arbitrary
 * URL. Third-party shorteners (bit.ly and the like) are deliberately absent —
 * they can redirect anywhere, and following them would be an open relay.
 */
const SHORTENER_HOSTS = new Map<string, MarketplaceId>([
  ['amzn.in', 'amazon_in'],
  ['amzn.to', 'amazon_in'],
  ['a.co', 'amazon_in'],
  ['fkrt.it', 'flipkart'],
  ['fkrt.cc', 'flipkart'],
  ['fkrt.co', 'flipkart'],
  ['dl.flipkart.com', 'flipkart'],
]);

/**
 * The marketplace an official shortener host belongs to, or `undefined` if the
 * host is not a shortener we will follow. Tolerates `www.` and subdomains the
 * same way {@link marketplaceForHost} does.
 */
export function shortenerForHost(hostname: string): MarketplaceId | undefined {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  const direct = SHORTENER_HOSTS.get(host);
  if (direct) return direct;
  const labels = host.split('.');
  for (let i = 1; i < labels.length - 1; i += 1) {
    const found = SHORTENER_HOSTS.get(labels.slice(i).join('.'));
    if (found) return found;
  }
  return undefined;
}

/** Marketplaces worth querying for a given category. */
export function marketplacesForCategory(category: ProductCategory): readonly MarketplaceDescriptor[] {
  if (category === 'unknown') return DESCRIPTORS;
  return DESCRIPTORS.filter((m) => m.categories.includes(category));
}
