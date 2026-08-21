import type { Attributes, Offer, ProductCategory } from '../types.ts';
import { extractAttributes } from '../normalize/attributes.ts';
import { looksLikeModelNumber, normalizeIdentifier, tokenize } from '../normalize/text.ts';

/**
 * Everything needed to compare an offer against another, computed once.
 *
 * Ranking fans a single source out against dozens of candidates, so the source
 * must not be re-tokenised per candidate.
 */
export interface Fingerprint {
  readonly offer: Offer;
  readonly tokens: readonly string[];
  readonly tokenText: string;
  readonly attributes: Attributes;
  readonly brand: string | null;
  /** Normalized model-like tokens found anywhere in the title. */
  readonly modelTokens: ReadonlySet<string>;
  readonly gtin: string | null;
  readonly mpn: string | null;
  readonly category: ProductCategory;
}

/**
 * Brand words that identify a seller or platform rather than a manufacturer.
 * Treating these as the brand would make every marketplace's own listing look
 * like a different manufacturer's product.
 */
const NON_BRANDS = new Set([
  'amazon', 'amazonbasics', 'flipkart', 'smartbuy', 'myntra', 'ajio', 'croma',
  'nykaa', 'jiomart', 'tatacliq', 'generic', 'unbranded', 'no', 'brand',
]);

function normalizeBrand(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (cleaned === '' || cleaned.length < 2) return null;
  if (NON_BRANDS.has(cleaned)) return null;
  return cleaned;
}

export function buildFingerprint(offer: Offer): Fingerprint {
  const tokens = tokenize(offer.title);
  const provided: Record<string, string> = {};
  for (const [key, value] of Object.entries(offer.attributes ?? {})) {
    provided[key] = value.raw;
  }
  const attributes = Object.keys(offer.attributes ?? {}).length > 0
    ? (offer.attributes as Attributes)
    : extractAttributes(offer.title, { category: offer.category, provided });

  // Fall back to the leading title token when the marketplace gave no brand.
  // First token is the brand on essentially every Indian marketplace listing.
  const brand = normalizeBrand(offer.brand) ?? normalizeBrand(tokens[0]);

  const modelTokens = new Set<string>();
  for (const token of tokens) {
    if (looksLikeModelNumber(token)) modelTokens.add(normalizeIdentifier(token));
  }
  const declaredModel = attributes['model'];
  if (declaredModel?.kind === 'text') modelTokens.add(normalizeIdentifier(declaredModel.value));

  return {
    offer,
    tokens,
    tokenText: tokens.join(' '),
    attributes,
    brand,
    modelTokens,
    gtin: offer.identifiers?.gtin ? normalizeIdentifier(offer.identifiers.gtin) : null,
    mpn: offer.identifiers?.mpn ? normalizeIdentifier(offer.identifiers.mpn) : null,
    category: offer.category,
  };
}
