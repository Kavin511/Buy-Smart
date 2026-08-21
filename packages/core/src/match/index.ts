import type { AttributeValue, MatchResult, MatchSignal, MatchVerdict, Offer } from '../types.ts';
import { ATTRIBUTE_POLICY, impliedWhenAbsent, policyFor, toBaseUnit } from '../normalize/attributes.ts';
import { containmentSimilarity, trigramSimilarity, weightedTokenSimilarity } from '../normalize/text.ts';
import { buildFingerprint, type Fingerprint } from './fingerprint.ts';

export { buildFingerprint } from './fingerprint.ts';
export { searchQueryForOffer, isPlausibleCandidate } from './query.ts';
export type { Fingerprint } from './fingerprint.ts';

export interface MatchOptions {
  /** Confidence at or above which a match is called `exact`. */
  readonly exactThreshold?: number;
  /** Confidence at or above which a match is called `likely`. */
  readonly likelyThreshold?: number;
  /**
   * Acceptable candidate/source price ratio. A "cheaper" offer at 3% of the
   * source price is an accessory or a counterfeit listing, not a deal — that is
   * the single most damaging false positive this product can ship.
   */
  readonly priceBand?: readonly [number, number];
}

const DEFAULTS = {
  exactThreshold: 0.82,
  likelyThreshold: 0.62,
  priceBand: [0.25, 4] as const,
};

/** Relative importance of each signal in the blended confidence. */
const WEIGHTS = {
  identifier: 6,
  model: 4,
  brand: 3,
  title: 3,
  attributes: 3,
  category: 1,
  price: 1,
} as const;

interface Veto {
  readonly verdict: MatchVerdict;
  readonly reason: string;
}

function fuzzyBrandEqual(a: string, b: string): boolean {
  if (a === b) return true;
  // "oneplus" vs "one plus", "boat" vs "boAt" already normalize equal; this
  // catches transliteration drift and pluralisation.
  if (a.startsWith(b) || b.startsWith(a)) return Math.abs(a.length - b.length) <= 2;
  return trigramSimilarity(a, b) >= 0.8;
}

/** Compare one normalized attribute value pair. `null` when not comparable. */
function attributeAgrees(a: AttributeValue, b: AttributeValue): boolean | null {
  if (a.kind === 'quantity' && b.kind === 'quantity') {
    const na = toBaseUnit(a);
    const nb = toBaseUnit(b);
    if (!na || !nb || na.unit !== nb.unit) return null;
    if (na.value === 0 || nb.value === 0) return na.value === nb.value;
    // 1% tolerance absorbs rounding in "15.6 inch" vs "39.6 cm".
    return Math.abs(na.value - nb.value) / Math.max(na.value, nb.value) <= 0.01;
  }
  if (a.kind === 'text' && b.kind === 'text') {
    return a.value === b.value;
  }
  return null;
}

/**
 * Decide whether `candidate` is the same product as `source`.
 *
 * The design is deliberately veto-first: signals blend into a confidence
 * score, but any single hard contradiction (different brand, different storage
 * size, implausible price) overrides the blend. A high title similarity must
 * never be able to talk the engine past "this is a 128 GB, not a 256 GB".
 */
export function matchFingerprints(
  source: Fingerprint,
  candidate: Fingerprint,
  options: MatchOptions = {},
): MatchResult {
  const opts = { ...DEFAULTS, ...options };
  const signals: MatchSignal[] = [];
  const reasons: string[] = [];
  const vetoes: Veto[] = [];

  // --- Global trade identifier: decisive on its own -----------------------
  if (source.gtin && candidate.gtin) {
    const same = source.gtin === candidate.gtin;
    signals.push({
      name: 'gtin',
      score: same ? 1 : -1,
      weight: WEIGHTS.identifier,
      detail: same ? `GTIN ${source.gtin}` : `GTIN ${source.gtin} vs ${candidate.gtin}`,
    });
    if (same) {
      // Same barcode is the same physical item. Nothing else can outvote it.
      return {
        offer: candidate.offer,
        confidence: 1,
        verdict: 'exact',
        signals,
        reasons: [`Identical barcode (GTIN ${source.gtin})`],
      };
    }
    vetoes.push({ verdict: 'different', reason: 'Different barcode (GTIN)' });
  }

  if (source.mpn && candidate.mpn) {
    const same = source.mpn === candidate.mpn;
    signals.push({
      name: 'mpn',
      score: same ? 1 : -0.6,
      weight: WEIGHTS.identifier,
      detail: same ? `MPN ${source.mpn}` : `MPN ${source.mpn} vs ${candidate.mpn}`,
    });
    if (same) reasons.push(`Same manufacturer part number (${source.mpn})`);
  }

  // --- Brand: a gate, not a score -----------------------------------------
  if (source.brand && candidate.brand) {
    const same = fuzzyBrandEqual(source.brand, candidate.brand);
    signals.push({
      name: 'brand',
      score: same ? 1 : -1,
      weight: WEIGHTS.brand,
      detail: same ? `brand ${source.brand}` : `brand ${source.brand} vs ${candidate.brand}`,
    });
    if (!same) {
      vetoes.push({ verdict: 'different', reason: `Different brand (${source.brand} vs ${candidate.brand})` });
    }
  } else {
    signals.push({ name: 'brand', score: 0, weight: WEIGHTS.brand, detail: 'brand unknown on one side' });
  }

  // --- Model number token overlap -----------------------------------------
  const sharedModels = [...source.modelTokens].filter((m) => candidate.modelTokens.has(m));
  if (source.modelTokens.size > 0 && candidate.modelTokens.size > 0) {
    const same = sharedModels.length > 0;
    signals.push({
      name: 'model',
      score: same ? 1 : -0.35,
      weight: WEIGHTS.model,
      detail: same
        ? `shared model ${sharedModels.join(', ')}`
        : `no shared model (${[...source.modelTokens].join('/')} vs ${[...candidate.modelTokens].join('/')})`,
    });
    if (same) reasons.push(`Model number matches (${sharedModels[0]})`);
  }

  // --- Title similarity ----------------------------------------------------
  const containment = containmentSimilarity(source.tokens, candidate.tokens);
  const jaccard = weightedTokenSimilarity(source.tokens, candidate.tokens);
  const trigram = trigramSimilarity(source.tokenText, candidate.tokenText);
  // Containment leads because marketplaces pad titles at very different rates;
  // trigram rescues token-level spelling drift like "WH-1000XM5"/"Wh1000XM5".
  const titleScore = Math.max(0.65 * containment + 0.35 * jaccard, trigram * 0.85);
  signals.push({
    name: 'title',
    score: titleScore,
    weight: WEIGHTS.title,
    detail: `containment ${containment.toFixed(2)}, jaccard ${jaccard.toFixed(2)}, trigram ${trigram.toFixed(2)}`,
  });
  if (titleScore >= 0.8) reasons.push('Titles describe the same item');

  // --- Attributes ----------------------------------------------------------
  let attrAgree = 0;
  let attrTotal = 0;
  let variantOnly = false;
  const names = new Set([...Object.keys(source.attributes), ...Object.keys(candidate.attributes)]);

  for (const name of names) {
    // `impliedWhenAbsent` lets silence count as evidence where it should:
    // no "pack of" in the title means one unit, not an unknown quantity.
    const a = source.attributes[name] ?? impliedWhenAbsent(name);
    const b = candidate.attributes[name] ?? impliedWhenAbsent(name);
    if (!a || !b) continue;
    const agrees = attributeAgrees(a, b);
    if (agrees === null) continue;
    const policy = policyFor(name);
    const weight = policy === 'hard' ? 3 : policy === 'variant' ? 1.5 : 0.5;
    attrTotal += weight;
    if (agrees) {
      attrAgree += weight;
      // The model signal above already says "Model number matches"; repeating
      // it as "Same model" is the same fact twice in the user-visible reasons.
      const alreadyReported = name === 'model' && sharedModels.length > 0;
      if (policy === 'hard' && !alreadyReported) {
        reasons.push(`Same ${name.replace(/_/g, ' ')} (${describe(a)})`);
      }
    } else if (policy === 'hard') {
      vetoes.push({
        verdict: 'different',
        reason: `Different ${name.replace(/_/g, ' ')} (${describe(a)} vs ${describe(b)})`,
      });
    } else if (policy === 'variant') {
      variantOnly = true;
      reasons.push(`Different ${name.replace(/_/g, ' ')} (${describe(a)} vs ${describe(b)})`);
    }
  }

  if (attrTotal > 0) {
    signals.push({
      name: 'attributes',
      score: attrAgree / attrTotal,
      weight: WEIGHTS.attributes,
      detail: `${attrAgree.toFixed(1)}/${attrTotal.toFixed(1)} attribute weight agrees`,
    });
  }

  // --- Category ------------------------------------------------------------
  if (source.category !== 'unknown' && candidate.category !== 'unknown') {
    const same = source.category === candidate.category;
    signals.push({
      name: 'category',
      score: same ? 1 : -0.5,
      weight: WEIGHTS.category,
      detail: same ? source.category : `${source.category} vs ${candidate.category}`,
    });
  }

  // --- Price plausibility --------------------------------------------------
  const sourcePrice = source.offer.price;
  const candidatePrice = candidate.offer.price;
  if (sourcePrice.currency === candidatePrice.currency && sourcePrice.minor > 0) {
    const ratio = candidatePrice.minor / sourcePrice.minor;
    const [low, high] = opts.priceBand;
    const inBand = ratio >= low && ratio <= high;
    signals.push({
      name: 'price',
      score: inBand ? 1 : -1,
      weight: WEIGHTS.price,
      detail: `candidate is ${(ratio * 100).toFixed(0)}% of source price`,
    });
    if (!inBand) {
      vetoes.push({
        verdict: 'different',
        reason: ratio < low
          ? `Price implausibly low (${(ratio * 100).toFixed(0)}% of source) — likely an accessory or a different item`
          : `Price implausibly high (${(ratio * 100).toFixed(0)}% of source)`,
      });
    }
  }

  // --- Blend ---------------------------------------------------------------
  let weighted = 0;
  let weightSum = 0;
  for (const signal of signals) {
    if (signal.score === 0) continue;
    weighted += Math.max(0, signal.score) * signal.weight;
    weightSum += signal.weight;
  }
  let confidence = weightSum === 0 ? 0 : weighted / weightSum;

  // A shared model number plus an agreeing brand is near-proof; the title
  // similarity floor would otherwise drag good matches under the threshold.
  if (sharedModels.length > 0 && !vetoes.some((v) => v.verdict === 'different')) {
    confidence = Math.max(confidence, 0.86);
  }

  let verdict: MatchVerdict;
  const hardVeto = vetoes.find((v) => v.verdict === 'different');
  if (hardVeto) {
    verdict = 'different';
    confidence = Math.min(confidence, 0.35);
    reasons.unshift(hardVeto.reason);
  } else if (confidence >= opts.exactThreshold) {
    verdict = variantOnly ? 'variant' : 'exact';
  } else if (confidence >= opts.likelyThreshold) {
    verdict = variantOnly ? 'variant' : 'likely';
  } else {
    verdict = 'different';
  }

  return {
    offer: candidate.offer,
    confidence: Math.round(confidence * 1000) / 1000,
    verdict,
    signals,
    reasons: dedupe(reasons),
  };
}

function describe(v: AttributeValue): string {
  return v.kind === 'quantity' ? `${v.value}${v.unit}` : v.value;
}

function dedupe(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Convenience wrapper for a one-off comparison of two raw offers. */
export function matchOffers(source: Offer, candidate: Offer, options: MatchOptions = {}): MatchResult {
  return matchFingerprints(buildFingerprint(source), buildFingerprint(candidate), options);
}

/**
 * Rank candidates against a source offer, dropping the ones we do not believe
 * are the same product. Sorted by verdict tier first, then confidence — a
 * confident `exact` must always outrank a confident `variant`.
 */
export function rankMatches(
  source: Offer,
  candidates: readonly Offer[],
  options: MatchOptions = {},
): MatchResult[] {
  const sourceFp = buildFingerprint(source);
  const sourceKey = `${source.ref.marketplace}:${source.ref.productId}`;
  const tier: Record<MatchVerdict, number> = { exact: 3, likely: 2, variant: 1, different: 0 };

  return candidates
    .filter((c) => `${c.ref.marketplace}:${c.ref.productId}` !== sourceKey)
    .map((c) => matchFingerprints(sourceFp, buildFingerprint(c), options))
    .filter((m) => m.verdict !== 'different')
    .sort((a, b) => tier[b.verdict] - tier[a.verdict] || b.confidence - a.confidence);
}

export { ATTRIBUTE_POLICY };
