/**
 * Title normalization and similarity.
 *
 * Marketplace titles for the same product diverge wildly:
 *
 *   Amazon    "Apple iPhone 15 (128 GB) - Blue"
 *   Flipkart  "APPLE iPhone 15 (Blue, 128 GB)"
 *   Croma     "Apple iPhone 15 128GB Blue (6GB RAM) | Buy Online"
 *
 * Everything here exists to make those three collapse onto the same token set
 * while keeping the tokens that would tell a 128 GB apart from a 256 GB.
 */

/** Words that appear in listings regardless of what is being sold. */
const NOISE_WORDS = new Set([
  'buy', 'online', 'shop', 'shopping', 'store', 'price', 'prices', 'best',
  'lowest', 'offer', 'offers', 'deal', 'deals', 'sale', 'discount', 'free',
  'delivery', 'shipping', 'cod', 'india', 'in', 'at', 'from', 'with', 'and',
  'the', 'a', 'an', 'for', 'of', 'to', 'on', 'by', 'new', 'latest', '2023',
  '2024', '2025', 'genuine', 'original', 'authentic', 'official', 'brand',
  'buynow', 'now', 'only', 'upto', 'up', 'off', 'exclusive', 'combo',
  'amazon', 'flipkart', 'myntra', 'ajio', 'croma', 'nykaa', 'jiomart',
  'tatacliq', 'cliq', 'reliance', 'digital', 'vijay', 'sales', 'com',
  'features', 'specifications', 'reviews', 'rating', 'emi', 'no', 'cost',
]);

/** Unit spellings collapsed to a canonical short form. */
const UNIT_ALIASES: Record<string, string> = {
  gb: 'gb', gigabyte: 'gb', gigabytes: 'gb',
  tb: 'tb', terabyte: 'tb', terabytes: 'tb',
  mb: 'mb', megabyte: 'mb', megabytes: 'mb',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg', kgs: 'kg',
  g: 'g', gram: 'g', grams: 'g', gm: 'g', gms: 'g',
  mg: 'mg',
  ml: 'ml', millilitre: 'ml', milliliter: 'ml',
  l: 'l', litre: 'l', liter: 'l', litres: 'l', liters: 'l', ltr: 'l',
  inch: 'in', inches: 'in', in: 'in', '"': 'in',
  cm: 'cm', mm: 'mm', m: 'm',
  mah: 'mah', mp: 'mp', hz: 'hz', w: 'w', watt: 'w', watts: 'w',
  v: 'v', volt: 'v', volts: 'v', ah: 'ah', wh: 'wh',
};

export function canonicalUnit(raw: string): string | null {
  return UNIT_ALIASES[raw.toLowerCase()] ?? null;
}

/**
 * Strip marketplace chrome: `"... | Amazon.in"`, `"Buy X Online at Best Price"`,
 * trailing SEO tails after a pipe or a long dash run.
 */
export function stripListingChrome(title: string): string {
  return title
    .replace(/\s*[|–—]\s*(amazon(\.in)?|flipkart(\.com)?|myntra|ajio|croma|nykaa|tata\s*cliq|jiomart|reliance\s*digital|vijay\s*sales).*$/gi, '')
    .replace(/\bbuy\b\s*/gi, ' ')
    .replace(/\bonline\s+at\s+(the\s+)?(best|lowest)\s+price(s)?\b.*/gi, ' ')
    .replace(/\b(price\s+in\s+india|free\s+shipping|cash\s+on\s+delivery)\b.*/gi, ' ')
    .trim();
}

/**
 * Split a title into comparable tokens.
 *
 * `"Apple iPhone 15 (128 GB) - Blue"` -> `['apple','iphone','15','128gb','blue']`
 *
 * Number+unit pairs are glued into a single token so `128 GB` and `128GB` are
 * the same thing, and so a bare `128` can never accidentally match a `128` that
 * came from somewhere else in the title.
 */
export function tokenize(title: string): string[] {
  const base = stripListingChrome(title)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    // Keep `.` between digits (5.5 inch), `-` and `/` inside model numbers.
    .replace(/[^a-z0-9./\-+"']+/g, ' ')
    .replace(/(\d)\s*"/g, '$1 inch')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = base.split(' ').filter(Boolean);
  const out: string[] = [];

  for (let i = 0; i < rawTokens.length; i += 1) {
    let token = rawTokens[i] as string;

    // Trim punctuation that ended up on the edges.
    token = token.replace(/^[./\-+']+|[./\-+']+$/g, '');
    if (token === '') continue;

    // Glue a trailing separate unit onto its number: "128" + "gb" -> "128gb".
    // The next token must be a bare unit word. Without that guard, "15 128gb"
    // would glue the 15 to the *next* number's unit and eat the 128gb entirely.
    const numeric = /^\d+(\.\d+)?$/.exec(token);
    if (numeric) {
      const next = (rawTokens[i + 1] ?? '').replace(/^[./\-+']+|[./\-+']+$/g, '');
      const unit = /^[a-z"]{1,10}$/.test(next) ? canonicalUnit(next) : null;
      if (unit) {
        out.push(`${token}${unit}`);
        i += 1;
        continue;
      }
    }

    // Split an already-glued pair so it normalizes identically: "128gb".
    const glued = /^(\d+(?:\.\d+)?)([a-z"]{1,10})$/.exec(token);
    if (glued) {
      const unit = canonicalUnit(glued[2] as string);
      if (unit) {
        out.push(`${glued[1]}${unit}`);
        continue;
      }
    }

    if (NOISE_WORDS.has(token)) continue;
    if (token.length === 1 && !/\d/.test(token)) continue;
    out.push(token);
  }

  return out;
}

/** True for tokens like `SM-A546E`, `WH-1000XM5`, `MQ8W3HN` — strong identity signals. */
export function looksLikeModelNumber(token: string): boolean {
  if (token.length < 4 || token.length > 20) return false;
  if (!/[a-z]/.test(token) || !/\d/.test(token)) return false;
  // A number+unit token is a spec, not a model number.
  if (/^\d+(\.\d+)?[a-z]{1,4}$/.test(token) && canonicalUnit(token.replace(/^\d+(\.\d+)?/, '')) !== null) {
    return false;
  }
  return true;
}

function isSpecToken(token: string): boolean {
  const m = /^(\d+(?:\.\d+)?)([a-z]{1,4})$/.exec(token);
  return m !== null && canonicalUnit(m[2] as string) !== null;
}

/**
 * How much a token contributes to a match decision. Model numbers and specs are
 * worth far more than a generic word like "wireless", which appears on
 * thousands of unrelated listings.
 */
export function tokenWeight(token: string): number {
  if (looksLikeModelNumber(token)) return 4;
  if (isSpecToken(token)) return 3;
  if (/^\d+$/.test(token)) return 2;
  if (token.length >= 8) return 1.5;
  return 1;
}

/**
 * Weighted Jaccard over token sets: shared weight / total weight.
 *
 * Weighted rather than plain because losing the token `wh-1000xm5` matters far
 * more than losing `headphones`, and plain Jaccard cannot express that.
 */
export function weightedTokenSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  let total = 0;
  for (const token of new Set([...setA, ...setB])) {
    const w = tokenWeight(token);
    total += w;
    if (setA.has(token) && setB.has(token)) shared += w;
  }
  return total === 0 ? 0 : shared / total;
}

/**
 * Asymmetric containment: how much of the *shorter* title is present in the
 * longer one. Marketplaces pad titles with marketing copy at very different
 * rates, so a Croma title three times the length of an Amazon one should not
 * be penalised for the extra words.
 */
export function containmentSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  const longerSet = new Set(longer);
  let matched = 0;
  let total = 0;
  for (const token of new Set(shorter)) {
    const w = tokenWeight(token);
    total += w;
    if (longerSet.has(token)) matched += w;
  }
  return total === 0 ? 0 : matched / total;
}

function trigrams(text: string): Set<string> {
  const padded = `  ${text.replace(/\s+/g, ' ')} `;
  const out = new Set<string>();
  for (let i = 0; i < padded.length - 2; i += 1) out.add(padded.slice(i, i + 3));
  return out;
}

/**
 * Character-trigram similarity, used as a tie-breaker when token overlap is
 * weak. Catches spelling drift ("Sony" vs "SONY", "Wh1000XM5" vs "WH-1000XM5")
 * that token comparison misses.
 */
export function trigramSimilarity(a: string, b: string): number {
  const ta = trigrams(a.toLowerCase());
  const tb = trigrams(b.toLowerCase());
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return shared / (ta.size + tb.size - shared);
}

/** Normalize an MPN/GTIN for exact comparison: strip separators, upper-case. */
export function normalizeIdentifier(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
