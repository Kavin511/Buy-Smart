import type { MatchDto, MatchVerdictDto, OfferDto } from './types.ts';

/**
 * Presentation vocabulary shared by all three clients.
 *
 * The verdict wording is the most sensitive copy in the product: it is the
 * difference between a shopper trusting a price comparison and a shopper
 * arriving at checkout to find the wrong colour in their basket. It is defined
 * once, here, rather than three times in three UIs.
 */
export interface VerdictBadge {
  readonly label: string;
  readonly tone: 'strong' | 'good' | 'caution';
  readonly explanation: string;
}

const BADGES: Record<Exclude<MatchVerdictDto, 'different'>, VerdictBadge> = {
  exact: {
    label: 'Same product',
    tone: 'strong',
    explanation: 'Same item, same variant. Directly comparable.',
  },
  likely: {
    label: 'Almost certainly the same',
    tone: 'good',
    explanation: 'Everything we can check agrees, but one detail is unconfirmed. Worth a glance before buying.',
  },
  variant: {
    label: 'Different variant',
    tone: 'caution',
    explanation: 'Same product in another colour, size or pack. Check it is the one you want.',
  },
};

export function verdictBadge(verdict: MatchVerdictDto): VerdictBadge {
  return BADGES[verdict as Exclude<MatchVerdictDto, 'different'>] ?? BADGES.variant;
}

/** Human phrasing for a price difference, from the shopper's point of view. */
export function deltaLabel(match: MatchDto): string {
  if (match.delta.minor === 0) return 'Same price';
  return match.cheaper
    ? `${match.delta.display.replace('-', '')} cheaper`
    : `${match.delta.display} more`;
}

/** "₹68,999 + ₹199 delivery" — the fee is never hidden inside the total. */
export function priceBreakdown(offer: OfferDto): string {
  if (!offer.deliveryFee || offer.deliveryFee.minor === 0) {
    return `${offer.price.display} · free delivery`;
  }
  return `${offer.price.display} + ${offer.deliveryFee.display} delivery`;
}

export function ratingLabel(offer: OfferDto): string | null {
  if (offer.rating === undefined) return null;
  const count = offer.ratingCount;
  const suffix = count === undefined ? '' : ` (${compactNumber(count)})`;
  return `${offer.rating.toFixed(1)}★${suffix}`;
}

export function compactNumber(value: number): string {
  if (value >= 10_000_000) return `${(value / 10_000_000).toFixed(1)}Cr`;
  if (value >= 100_000) return `${(value / 100_000).toFixed(1)}L`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

export function relativeTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
