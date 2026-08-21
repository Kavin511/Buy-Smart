import type { Discount, Money, Offer, PricePoint, PriceStats } from '../types.ts';
import { add, averageOf, formatMoney, max, min, subtractFloor, zero } from '../util/money.ts';

export interface LandedPriceBreakdown {
  readonly base: Money;
  readonly delivery: Money;
  /** Discounts every buyer gets: automatic coupons, site-wide cashback. */
  readonly unconditionalDiscount: Money;
  /** Bank/card offers that only some buyers can use. Shown, never subtracted. */
  readonly conditionalDiscount: Money;
  /** base + delivery - unconditionalDiscount. What we rank on. */
  readonly landed: Money;
  /** landed - conditionalDiscount. Shown as "as low as". */
  readonly bestCase: Money;
  readonly notes: readonly string[];
}

function sumDiscounts(discounts: readonly Discount[], conditional: boolean, currency: Money['currency']): Money {
  return discounts
    .filter((d) => d.conditional === conditional)
    .reduce((acc, d) => add(acc, d.amount), zero(currency));
}

/**
 * What the user actually pays.
 *
 * Ranking on the headline price is the classic comparison-shopping bug: a
 * ₹200-cheaper listing with ₹99 delivery is not ₹200 cheaper, and a listing
 * that is only cheaper with one specific bank's credit card is not cheaper for
 * most people. Conditional offers are therefore surfaced separately rather than
 * folded into the number we sort by.
 */
export function landedPrice(offer: Offer): LandedPriceBreakdown {
  const currency = offer.price.currency;
  const base = offer.price;
  const delivery = offer.availability.deliveryFee ?? zero(currency);
  const discounts = offer.discounts ?? [];
  const unconditional = sumDiscounts(discounts, false, currency);
  const conditional = sumDiscounts(discounts, true, currency);

  const landed = subtractFloor(add(base, delivery), unconditional);
  const bestCase = subtractFloor(landed, conditional);

  const notes: string[] = [];
  if (delivery.minor > 0) notes.push(`includes ${formatMoney(delivery)} delivery`);
  if (unconditional.minor > 0) notes.push(`${formatMoney(unconditional)} applied automatically`);
  if (conditional.minor > 0) {
    const labels = discounts.filter((d) => d.conditional).map((d) => d.label);
    notes.push(`extra ${formatMoney(conditional)} with ${labels.join(', ')}`);
  }

  return { base, delivery, unconditionalDiscount: unconditional, conditionalDiscount: conditional, landed, bestCase, notes };
}

const DAY_MS = 86_400_000;

/**
 * Summarise a price series. Drives the "lowest in 90 days" badge, which is the
 * feature that actually stops a user from buying at a fake-discount moment.
 */
export function priceStats(points: readonly PricePoint[], windowDays = 90, now = Date.now()): PriceStats | null {
  if (points.length === 0) return null;
  const cutoff = now - windowDays * DAY_MS;
  const sorted = [...points].sort((a, b) => a.at - b.at);
  const latest = sorted[sorted.length - 1] as PricePoint;
  const inWindow = sorted.filter((p) => p.at >= cutoff);
  // Fall back to the whole series when the window is empty, so a product we
  // have only tracked for a week still gets a badge instead of nothing.
  const sample = inWindow.length > 0 ? inWindow : sorted;
  const currency = latest.price.currency;
  const prices = sample.map((p) => p.price);

  const lowest = prices.reduce((acc, p) => min(acc, p));
  const highest = prices.reduce((acc, p) => max(acc, p));
  const span = highest.minor - lowest.minor;
  const percentile = span === 0 ? 0 : (latest.price.minor - lowest.minor) / span;

  return {
    current: latest.price,
    min: lowest,
    max: highest,
    average: averageOf(prices, currency),
    percentile: Math.round(percentile * 100) / 100,
    isAllTimeLow: latest.price.minor <= lowest.minor,
    windowDays,
    sampleCount: sample.length,
  };
}

/** Human-readable verdict on whether now is a good time to buy. */
export function priceVerdict(stats: PriceStats): { label: string; tone: 'good' | 'neutral' | 'bad' } {
  if (stats.sampleCount < 3) return { label: 'Not enough price history yet', tone: 'neutral' };
  if (stats.isAllTimeLow) return { label: `Lowest price in ${stats.windowDays} days`, tone: 'good' };
  if (stats.percentile <= 0.15) return { label: 'Close to its lowest price', tone: 'good' };
  if (stats.percentile >= 0.85) return { label: 'Near its highest price — consider waiting', tone: 'bad' };
  return { label: 'Around its usual price', tone: 'neutral' };
}

/**
 * Detect a meaningful price drop between two observations.
 * `minPercent` filters out the ±1% jitter marketplaces produce all day long.
 */
export function isMeaningfulDrop(previous: Money, current: Money, minPercent = 3): boolean {
  if (previous.currency !== current.currency || previous.minor <= 0) return false;
  if (current.minor >= previous.minor) return false;
  const dropPercent = ((previous.minor - current.minor) / previous.minor) * 100;
  return dropPercent >= minPercent;
}
