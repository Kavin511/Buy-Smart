import type { Comparison, Money, Offer, PriceStats, RankedMatch } from '@buy-smart/core';
import { AFFILIATE_DISCLOSURE, formatMoney, priceVerdict, refKey } from '@buy-smart/core';
import type {
  AlertDto, ComparisonDto, MatchDto, MoneyDto, OfferDto, PriceStatsDto,
} from '@buy-smart/client';
import type { PriceAlert } from './store/types.ts';

/**
 * Mappers from domain objects to the wire contract.
 *
 * The DTO shapes themselves live in @buy-smart/client, which the web app, the
 * extension and the mobile app all consume. Declaring them there and importing
 * them here means the compiler fails the build if the server stops satisfying
 * the contract its clients are typed against.
 */
export type {
  AlertDto, ComparisonDto, MatchDto, MoneyDto, OfferDto, PriceStatsDto,
} from '@buy-smart/client';

export function moneyDto(m: Money): MoneyDto {
  return { minor: m.minor, currency: m.currency, display: formatMoney(m) };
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
