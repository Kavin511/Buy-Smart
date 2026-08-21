/**
 * Core domain types.
 *
 * Money is always integer minor units (paise for INR, cents for USD) so that
 * price maths never touches a float. Every price the system stores, compares or
 * displays goes through {@link Money}.
 */

export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED';

export interface Money {
  /** Integer minor units. 149900 === Rs 1,499.00 */
  readonly minor: number;
  readonly currency: CurrencyCode;
}

/** Stable identifier for a marketplace, e.g. `amazon_in`. */
export type MarketplaceId = string;

export interface Marketplace {
  readonly id: MarketplaceId;
  readonly name: string;
  /** Hostnames this marketplace owns, without `www.`. */
  readonly hosts: readonly string[];
  readonly country: string;
  readonly currency: CurrencyCode;
  /** Affiliate network that monetises this marketplace. */
  readonly affiliateNetwork: string;
  /** Categories the marketplace actually sells; used to skip pointless fan-out. */
  readonly categories: readonly ProductCategory[];
}

export type ProductCategory =
  | 'electronics'
  | 'mobiles'
  | 'computers'
  | 'appliances'
  | 'fashion'
  | 'beauty'
  | 'grocery'
  | 'home'
  | 'books'
  | 'toys'
  | 'sports'
  | 'unknown';

/** A product as identified on one specific marketplace. */
export interface ProductRef {
  readonly marketplace: MarketplaceId;
  /** Marketplace-native id: ASIN, Flipkart pid, Myntra style id, ... */
  readonly productId: string;
  /** Cleaned canonical URL, tracking parameters stripped. */
  readonly url: string;
  /** Variant id when the marketplace models variants separately (Flipkart lid). */
  readonly variantId?: string;
}

/**
 * Global trade identifiers. When two offers agree on one of these they are the
 * same physical product and no fuzzy matching is needed.
 */
export interface TradeIdentifiers {
  /** EAN-13 / UPC-A / GTIN-14, digits only. */
  readonly gtin?: string;
  /** Manufacturer part number, upper-cased and stripped of separators. */
  readonly mpn?: string;
  readonly isbn?: string;
  /** Amazon Standard Identification Number, when known from another source. */
  readonly asin?: string;
}

export type AttributeValue =
  | { readonly kind: 'quantity'; readonly value: number; readonly unit: string; readonly raw: string }
  | { readonly kind: 'text'; readonly value: string; readonly raw: string };

/** Normalized, comparable product attributes keyed by canonical attribute name. */
export type Attributes = Readonly<Record<string, AttributeValue>>;

export interface Availability {
  readonly inStock: boolean;
  /** Free-text delivery promise as shown by the marketplace. */
  readonly deliveryEstimate?: string;
  readonly deliveryFee?: Money;
  /** True when the marketplace itself (not a third party) fulfils the order. */
  readonly fulfilledByMarketplace?: boolean;
}

export interface SellerInfo {
  readonly name?: string;
  readonly rating?: number;
}

export interface Discount {
  readonly kind: 'coupon' | 'bank_offer' | 'cashback' | 'exchange';
  readonly label: string;
  /** Value in minor units, already resolved for this cart. */
  readonly amount: Money;
  readonly code?: string;
  /** Requires a specific bank card, so it is not available to every user. */
  readonly conditional: boolean;
}

/**
 * A purchasable listing. This is the unit the comparison engine ranks: one
 * product, on one marketplace, at one price, right now.
 */
export interface Offer {
  readonly ref: ProductRef;
  readonly title: string;
  readonly brand?: string;
  readonly category: ProductCategory;
  readonly imageUrl?: string;
  /** Price the user actually pays before cart-level discounts. */
  readonly price: Money;
  /** List / struck-through price, when advertised. */
  readonly listPrice?: Money;
  readonly availability: Availability;
  readonly rating?: number;
  readonly ratingCount?: number;
  readonly seller?: SellerInfo;
  readonly discounts?: readonly Discount[];
  readonly identifiers?: TradeIdentifiers;
  readonly attributes?: Attributes;
  /** When this snapshot was taken, epoch ms. */
  readonly fetchedAt: number;
}

/** How confident we are that a candidate offer is the product the user asked for. */
export type MatchVerdict =
  /** Same product, same variant. Safe to show as a direct price comparison. */
  | 'exact'
  /** Almost certainly the same product; minor unresolved detail. */
  | 'likely'
  /** Same product family, different variant (other colour, size, pack). */
  | 'variant'
  /** Not the same product. Never shown as a comparison. */
  | 'different';

export interface MatchSignal {
  readonly name: string;
  /** -1 (contradicts) .. 1 (confirms). 0 means the signal had no opinion. */
  readonly score: number;
  /** Relative importance of this signal in the blend. */
  readonly weight: number;
  readonly detail: string;
}

export interface MatchResult {
  readonly offer: Offer;
  /** Blended confidence, 0..1. */
  readonly confidence: number;
  readonly verdict: MatchVerdict;
  readonly signals: readonly MatchSignal[];
  /** Human-readable justification, shown in the UI as "why this match". */
  readonly reasons: readonly string[];
}

export interface AffiliateLink {
  /** The outbound URL carrying our affiliate credentials. */
  readonly url: string;
  readonly network: string;
  /** Our own click id, echoed back by the network for attribution. */
  readonly clickId: string;
  /** True when no affiliate program is configured; the raw URL is used. */
  readonly unmonetised: boolean;
}

export interface PricePoint {
  readonly at: number;
  readonly price: Money;
  readonly inStock: boolean;
}

export interface PriceHistory {
  readonly ref: ProductRef;
  readonly points: readonly PricePoint[];
}

export interface PriceStats {
  readonly current: Money;
  readonly min: Money;
  readonly max: Money;
  readonly average: Money;
  /** Where `current` sits in the observed range: 0 = all-time low, 1 = high. */
  readonly percentile: number;
  readonly isAllTimeLow: boolean;
  readonly windowDays: number;
  readonly sampleCount: number;
}

/** A ranked comparison for one source URL: what the user came with, and the alternatives. */
export interface Comparison {
  readonly source: Offer;
  readonly matches: readonly RankedMatch[];
  readonly best?: RankedMatch;
  /** Money saved by taking `best` instead of `source`. Never negative. */
  readonly savings: Money;
  readonly savingsPercent: number;
  readonly generatedAt: number;
  /** Marketplaces that failed or timed out, so the UI can say the list is partial. */
  readonly incompleteMarketplaces: readonly MarketplaceId[];
}

export interface RankedMatch extends MatchResult {
  /** Price + delivery - unconditional discounts. What the comparison ranks on. */
  readonly landedPrice: Money;
  readonly affiliate: AffiliateLink;
  /** Cheaper than the source offer's landed price. */
  readonly cheaper: boolean;
  readonly deltaVsSource: Money;
}
