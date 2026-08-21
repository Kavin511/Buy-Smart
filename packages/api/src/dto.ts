import type { Comparison, MatchResult, Money, Offer, PriceStats, RankedMatch } from '@buy-smart/core';
import { AFFILIATE_DISCLOSURE, formatMoney, priceVerdict, refKey } from '@buy-smart/core';
import type { PriceAlert } from './store/types.ts';

/**
 * Wire format.
 *
 * Money always ships as minor units *plus* a pre-formatted display string. The
 * web app, the extension and the React Native app would otherwise each need
 * their own copy of Indian digit-grouping and currency-symbol rules, and they
 * would drift.
 */
export interface MoneyDto {
  readonly minor: number;
  readonly currency: string;
  readonly display: string;
}

export function moneyDto(m: Money): MoneyDto {
  return { minor: m.minor, currency: m.currency, display: formatMoney(m) };
}

export interface OfferDto {
  readonly marketplace: string;
  readonly marketplaceName: string;
  readonly productId: string;
  readonly url: string;
  readonly title: string;
  readonly brand?: string;
  readonly imageUrl?: string;
  readonly price: MoneyDto;
  readonly listPrice?: MoneyDto;
  readonly discountPercent?: number;
  readonly inStock: boolean;
  readonly deliveryFee?: MoneyDto;
  readonly rating?: number;
  readonly ratingCount?: number;
  readonly seller?: string;
  readonly fetchedAt: number;
}

export function offerDto(offer: Offer, marketplaceName: string): OfferDto {
  const discountPercent =
    offer.listPrice && offer.listPrice.minor > offer.price.minor
      ? Math.round(((offer.listPrice.minor - offer.price.minor) / offer.listPrice.minor) * 100)
      : undefined;
  return {
    marketplace: offer.ref.marketplace,
    marketplaceName,
    productId: offer.ref.productId,
    url: offer.ref.url,
    title: offer.title,
    ...(offer.brand ? { brand: offer.brand } : {}),
    ...(offer.imageUrl ? { imageUrl: offer.imageUrl } : {}),
    price: moneyDto(offer.price),
    ...(offer.listPrice ? { listPrice: moneyDto(offer.listPrice) } : {}),
    ...(discountPercent !== undefined ? { discountPercent } : {}),
    inStock: offer.availability.inStock,
    ...(offer.availability.deliveryFee ? { deliveryFee: moneyDto(offer.availability.deliveryFee) } : {}),
    ...(offer.rating ? { rating: offer.rating } : {}),
    ...(offer.ratingCount ? { ratingCount: offer.ratingCount } : {}),
    ...(offer.seller?.name ? { seller: offer.seller.name } : {}),
    fetchedAt: offer.fetchedAt,
  };
}

export interface MatchDto {
  readonly offer: OfferDto;
  readonly verdict: MatchResult['verdict'];
  readonly confidence: number;
  /** Why we believe this is the same product. Shown in the UI, not just logged. */
  readonly reasons: readonly string[];
  readonly landedPrice: MoneyDto;
  readonly cheaper: boolean;
  readonly delta: MoneyDto;
  /** Our tracked redirect. Never the bare affiliate URL. */
  readonly buyUrl: string;
  readonly monetised: boolean;
}

export interface PriceStatsDto {
  readonly current: MoneyDto;
  readonly min: MoneyDto;
  readonly max: MoneyDto;
  readonly average: MoneyDto;
  readonly isAllTimeLow: boolean;
  readonly windowDays: number;
  readonly sampleCount: number;
  readonly verdict: { readonly label: string; readonly tone: 'good' | 'neutral' | 'bad' };
}

export function priceStatsDto(stats: PriceStats): PriceStatsDto {
  return {
    current: moneyDto(stats.current),
    min: moneyDto(stats.min),
    max: moneyDto(stats.max),
    average: moneyDto(stats.average),
    isAllTimeLow: stats.isAllTimeLow,
    windowDays: stats.windowDays,
    sampleCount: stats.sampleCount,
    verdict: priceVerdict(stats),
  };
}

export interface ComparisonDto {
  readonly source: OfferDto;
  readonly matches: readonly MatchDto[];
  readonly best?: MatchDto;
  readonly savings: MoneyDto;
  readonly savingsPercent: number;
  readonly priceHistory?: PriceStatsDto;
  readonly generatedAt: number;
  /** Marketplaces we could not reach. The UI says so rather than implying completeness. */
  readonly incompleteMarketplaces: readonly string[];
  readonly dataSource: string;
  readonly disclosure: string;
  readonly cached: boolean;
}

export interface BuildComparisonDtoInput {
  readonly comparison: Comparison;
  readonly marketplaceNames: Readonly<Record<string, string>>;
  readonly redirectBase: string;
  readonly stats?: PriceStats | null;
  readonly dataSource: string;
  readonly cached: boolean;
}

export function comparisonDto(input: BuildComparisonDtoInput): ComparisonDto {
  const { comparison, marketplaceNames, redirectBase } = input;
  const toMatch = (match: RankedMatch): MatchDto => ({
    offer: offerDto(match.offer, marketplaceNames[match.offer.ref.marketplace] ?? match.offer.ref.marketplace),
    verdict: match.verdict,
    confidence: match.confidence,
    reasons: match.reasons,
    landedPrice: moneyDto(match.landedPrice),
    cheaper: match.cheaper,
    delta: moneyDto(match.deltaVsSource),
    buyUrl: `${redirectBase}/${match.affiliate.clickId}`,
    monetised: !match.affiliate.unmonetised,
  });

  return {
    source: offerDto(
      comparison.source,
      marketplaceNames[comparison.source.ref.marketplace] ?? comparison.source.ref.marketplace,
    ),
    matches: comparison.matches.map(toMatch),
    ...(comparison.best ? { best: toMatch(comparison.best) } : {}),
    savings: moneyDto(comparison.savings),
    savingsPercent: comparison.savingsPercent,
    ...(input.stats ? { priceHistory: priceStatsDto(input.stats) } : {}),
    generatedAt: comparison.generatedAt,
    incompleteMarketplaces: comparison.incompleteMarketplaces,
    dataSource: input.dataSource,
    disclosure: AFFILIATE_DISCLOSURE,
    cached: input.cached,
  };
}

export interface AlertDto {
  readonly id: string;
  readonly refKey: string;
  readonly marketplace: string;
  readonly productTitle: string;
  readonly url: string;
  readonly targetPrice: MoneyDto;
  readonly createdAt: number;
  readonly lastNotifiedAt?: number;
  readonly lastSeenPrice?: MoneyDto;
}

export function alertDto(alert: PriceAlert): AlertDto {
  return {
    id: alert.id,
    refKey: alert.refKey || refKey(alert.ref),
    marketplace: alert.ref.marketplace,
    productTitle: alert.productTitle,
    url: alert.ref.url,
    targetPrice: moneyDto(alert.targetPrice),
    createdAt: alert.createdAt,
    ...(alert.lastNotifiedAt ? { lastNotifiedAt: alert.lastNotifiedAt } : {}),
    ...(alert.lastSeenPrice ? { lastSeenPrice: moneyDto(alert.lastSeenPrice) } : {}),
  };
}
