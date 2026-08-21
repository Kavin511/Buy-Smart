import type { Comparison, MarketplaceId, Offer, RankedMatch } from './types.ts';
import type { AffiliateRegistry } from './affiliate/index.ts';
import { buildAffiliateLink, newClickId } from './affiliate/index.ts';
import { rankMatches, type MatchOptions } from './match/index.ts';
import { landedPrice } from './price/index.ts';
import { getMarketplace, refKey } from './url/index.ts';
import { percentOf, subtract, subtractFloor, zero } from './util/money.ts';

export interface CompareOptions {
  readonly affiliates?: AffiliateRegistry;
  readonly match?: MatchOptions;
  /** Marketplaces whose lookup failed, so the UI can say the list is partial. */
  readonly incompleteMarketplaces?: readonly MarketplaceId[];
  readonly now?: number;
  /** Injectable for deterministic tests. */
  readonly clickIdFactory?: () => string;
}

/**
 * Assemble the answer to "where is this cheaper?".
 *
 * Two rules keep the headline number honest, and they are the whole reason this
 * function exists rather than sorting offers inline in the API handler:
 *
 * 1. Ranking is by *landed* price, not the headline price, so a listing that
 *    claws its discount back in delivery charges cannot win.
 * 2. The advertised saving only ever comes from an `exact` or `likely` match.
 *    A cheaper other-colour or other-size listing is shown, clearly labelled,
 *    but never used to claim "save ₹4,000" — that saving would not be real for
 *    someone who wanted the blue one.
 */
export function buildComparison(
  source: Offer,
  candidates: readonly Offer[],
  options: CompareOptions = {},
): Comparison {
  const now = options.now ?? Date.now();
  const newId = options.clickIdFactory ?? newClickId;
  const currency = source.price.currency;
  const sourceLanded = landedPrice(source).landed;

  const ranked = rankMatches(source, candidates, options.match ?? {});

  // Collapse duplicate listings for one product, keeping the cheapest.
  const byProduct = new Map<string, RankedMatch>();
  for (const match of ranked) {
    const marketplace = getMarketplace(match.offer.ref.marketplace);
    const network = marketplace?.affiliateNetwork;
    const landed = landedPrice(match.offer).landed;
    const entry: RankedMatch = {
      ...match,
      landedPrice: landed,
      affiliate: buildAffiliateLink(
        match.offer.ref.url,
        network ? options.affiliates?.[network] : undefined,
        newId(),
      ),
      cheaper: landed.currency === currency && landed.minor < sourceLanded.minor,
      deltaVsSource: landed.currency === currency ? subtract(landed, sourceLanded) : zero(currency),
    };
    const key = refKey(match.offer.ref);
    const existing = byProduct.get(key);
    if (!existing || entry.landedPrice.minor < existing.landedPrice.minor) {
      byProduct.set(key, entry);
    }
  }

  // Ordering matters as much as the numbers. Sorting the whole list purely by
  // price puts a cheaper other-colour listing at the top, where it reads as the
  // answer — so same-product matches form the primary group and variants follow
  // as a clearly separate, secondary group. Within each group: buyable first,
  // then cheapest landed price.
  const group = (m: RankedMatch): number => (m.verdict === 'variant' ? 1 : 0);
  const matches = [...byProduct.values()].sort((a, b) => {
    const groupDelta = group(a) - group(b);
    if (groupDelta !== 0) return groupDelta;
    const stockDelta = Number(b.offer.availability.inStock) - Number(a.offer.availability.inStock);
    if (stockDelta !== 0) return stockDelta;
    return a.landedPrice.minor - b.landedPrice.minor || b.confidence - a.confidence;
  });

  const best = matches.find(
    (m) => m.offer.availability.inStock && m.cheaper && (m.verdict === 'exact' || m.verdict === 'likely'),
  );

  const savings = best ? subtractFloor(sourceLanded, best.landedPrice) : zero(currency);

  return {
    source,
    matches,
    ...(best ? { best } : {}),
    savings,
    savingsPercent: percentOf(savings, sourceLanded),
    generatedAt: now,
    incompleteMarketplaces: options.incompleteMarketplaces ?? [],
  };
}
