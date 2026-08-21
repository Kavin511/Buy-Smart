import type { Offer } from '../types.ts';
import { looksLikeModelNumber, normalizeIdentifier, tokenize } from '../normalize/text.ts';
import { buildFingerprint } from './fingerprint.ts';

/**
 * Distil a search query from an offer.
 *
 * Passing a full marketplace title to another marketplace's search box is a
 * recall disaster: "Sony WH-1000XM5 Wireless Noise Cancelling Headphones, 30
 * Hours Battery, Multipoint Connection" returns nothing on a site whose own
 * title for the same product is "Sony Wh1000XM5 Over-Ear Bluetooth Headphone".
 * Every extra word is another term the target's search engine can fail to
 * satisfy.
 *
 * So we send the terms that identify the product and drop the marketing:
 * brand, model number, and the few specs that distinguish one SKU from its
 * siblings.
 */
export function searchQueryForOffer(offer: Offer, maxTerms = 6): string {
  const fingerprint = buildFingerprint(offer);
  const terms: string[] = [];
  const seen = new Set<string>();

  const push = (term: string | undefined): void => {
    if (!term) return;
    const key = term.toLowerCase();
    if (seen.has(key) || key === '') return;
    seen.add(key);
    terms.push(term);
  };

  // Brand first: it is the single most effective filter on any search engine.
  push(offer.brand ?? fingerprint.tokens[0]);

  // Then model numbers, which are what a shopper would actually type.
  let hasModel = false;
  for (const token of fingerprint.tokens) {
    if (looksLikeModelNumber(token)) {
      push(token);
      hasModel = true;
    }
  }

  // Then the product's own words, but only when there is no model number to
  // lean on. "Sony WH-1000XM5" is a better query than "Sony WH-1000XM5 wireless
  // noise cancelling headphones" — every extra word is another term the target
  // marketplace's search can fail to satisfy.
  //
  // These come before the specs so the query reads the way a shopper would type
  // it ("Apple iphone blue 128gb", not "Apple 128gb iphone blue"), which is also
  // the order search engines tend to weight.
  if (!hasModel) {
    for (const token of fingerprint.tokens) {
      if (terms.length >= maxTerms - 1) break;
      // Short numeric tokens are kept: a generation number like the "15" in
      // "iPhone 15" is two characters and is the single most important term in
      // the query. A length filter alone throws it away and the search comes
      // back with every iPhone ever made.
      if (token.length >= 3 || /^\d+$/.test(token)) push(token);
    }
  }

  // Finally the specs that separate this SKU from its siblings.
  for (const name of ['storage', 'ram', 'screen_size', 'volume', 'net_weight', 'pack_count']) {
    const value = fingerprint.attributes[name];
    if (value?.kind === 'quantity' && value.unit !== 'count') push(`${value.value}${value.unit}`);
  }

  return terms.slice(0, maxTerms).join(' ');
}

/**
 * Loose recall test: could `candidateTitle` plausibly be the same product?
 *
 * Intentionally permissive. This gates what the matching engine gets to *see*,
 * and a candidate rejected here is invisible — no confidence score, no veto, no
 * appearance in the UI. Precision is the matcher's job; this stage only exists
 * to keep the candidate set finite, so it errs heavily toward letting things
 * through.
 */
export function isPlausibleCandidate(queryTitle: string, candidateTitle: string): boolean {
  const wanted = tokenize(queryTitle);
  const candidate = tokenize(candidateTitle);
  if (wanted.length === 0 || candidate.length === 0) return false;

  const candidateSet = new Set(candidate);
  // Model numbers are compared with separators stripped: one marketplace's
  // "WH-1000XM5" is another's "Wh1000XM5", and a recall gate that misses that
  // hides the product entirely.
  const candidateModels = new Set(
    candidate.filter(looksLikeModelNumber).map(normalizeIdentifier),
  );

  // A shared model number is enough on its own — it is the strongest signal we
  // have, and the titles around it are free to disagree completely.
  for (const token of wanted) {
    if (looksLikeModelNumber(token) && candidateModels.has(normalizeIdentifier(token))) return true;
  }

  // Otherwise: the brand plus at least two other shared words.
  const shared = wanted.filter((t) => candidateSet.has(t));
  const brandMatches = wanted[0] !== undefined && candidateSet.has(wanted[0]);
  if (brandMatches && shared.length >= 3) return true;

  return shared.length / Math.min(wanted.length, candidate.length) >= 0.5;
}
