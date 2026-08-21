import type { AttributeValue, Attributes, ProductCategory } from '../types.ts';
import { canonicalUnit, looksLikeModelNumber, normalizeIdentifier, stripListingChrome, tokenize } from './text.ts';

/**
 * How a disagreement on an attribute should be treated when comparing two
 * offers.
 *
 * - `hard`     different value means a different product. 128 GB vs 256 GB.
 * - `variant`  different value means the same product in another flavour.
 *              Blue vs Black, size M vs L. Worth showing, clearly labelled.
 * - `soft`     weak evidence only; nudges confidence, never decides.
 */
export type AttributePolicy = 'hard' | 'variant' | 'soft';

export const ATTRIBUTE_POLICY: Readonly<Record<string, AttributePolicy>> = {
  storage: 'hard',
  ram: 'hard',
  screen_size: 'hard',
  pack_count: 'hard',
  net_weight: 'hard',
  volume: 'hard',
  model: 'hard',
  color: 'variant',
  apparel_size: 'variant',
  battery: 'soft',
  camera: 'soft',
  network: 'soft',
};

export function policyFor(name: string): AttributePolicy {
  return ATTRIBUTE_POLICY[name] ?? 'soft';
}

/**
 * Value implied when a listing never mentions the attribute.
 *
 * Only meaningful where silence is itself informative: a title with no "pack
 * of" is selling one unit, so comparing it against a "Pack of 2" must see a
 * conflict rather than shrugging the attribute off as unknown. For everything
 * else — storage, colour — absence really does mean we do not know.
 */
const IMPLIED_WHEN_ABSENT: Readonly<Record<string, AttributeValue>> = {
  pack_count: { kind: 'quantity', value: 1, unit: 'count', raw: 'single unit (implied)' },
};

export function impliedWhenAbsent(name: string): AttributeValue | undefined {
  return IMPLIED_WHEN_ABSENT[name];
}

/** Base colour words. Marketing prefixes ("Titanium", "Phantom") are dropped on
 *  purpose: they differ between marketplaces for the identical SKU. */
const COLORS = [
  'black', 'white', 'silver', 'grey', 'gray', 'blue', 'navy', 'green', 'olive',
  'red', 'maroon', 'pink', 'rose', 'purple', 'violet', 'lavender', 'yellow',
  'mustard', 'orange', 'peach', 'brown', 'tan', 'beige', 'cream', 'gold',
  'golden', 'bronze', 'copper', 'graphite', 'charcoal', 'teal', 'turquoise',
  'cyan', 'magenta', 'ivory', 'khaki', 'burgundy', 'coral', 'mint', 'lime',
  'transparent', 'multicolor', 'multicoloured',
];

const COLOR_SYNONYMS: Record<string, string> = {
  gray: 'grey', golden: 'gold', multicoloured: 'multicolor',
  rose: 'pink', violet: 'purple',
};

const APPAREL_SIZES = new Set(['xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl', '2xl', '3xl', '4xl', 'free']);

function quantity(value: number, unit: string, raw: string): AttributeValue {
  return { kind: 'quantity', value, unit, raw };
}

function text(value: string, raw: string): AttributeValue {
  return { kind: 'text', value, raw };
}

/** Convert to a single comparison unit so 1 TB === 1024 GB and 1 L === 1000 ml. */
const UNIT_SCALE: Record<string, { base: string; factor: number }> = {
  mb: { base: 'gb', factor: 1 / 1024 },
  gb: { base: 'gb', factor: 1 },
  tb: { base: 'gb', factor: 1024 },
  mg: { base: 'g', factor: 0.001 },
  g: { base: 'g', factor: 1 },
  kg: { base: 'g', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
  l: { base: 'ml', factor: 1000 },
  mm: { base: 'in', factor: 1 / 25.4 },
  cm: { base: 'in', factor: 1 / 2.54 },
  in: { base: 'in', factor: 1 },
};

/** Normalize a quantity to its base unit so values are directly comparable. */
export function toBaseUnit(v: AttributeValue): { value: number; unit: string } | null {
  if (v.kind !== 'quantity') return null;
  const scale = UNIT_SCALE[v.unit];
  if (!scale) return { value: v.value, unit: v.unit };
  return { value: v.value * scale.factor, unit: scale.base };
}

/** First match of `re` in `haystack` whose span is not already claimed. */
function firstUnclaimed(
  haystack: string,
  re: RegExp,
  isClaimed: (from: number, len: number) => boolean,
): RegExpMatchArray | null {
  for (const m of haystack.matchAll(re)) {
    if (typeof m.index === 'number' && isClaimed(m.index, m[0].length)) continue;
    return m;
  }
  return null;
}

const DIGITAL_CATEGORIES: readonly ProductCategory[] = ['mobiles', 'computers', 'electronics'];

/**
 * Pull structured, comparable attributes out of a listing title (plus any
 * attributes the marketplace gave us directly).
 *
 * Written to under-extract rather than over-extract: a wrong attribute value
 * causes a hard veto and silently hides a real cheaper offer, which is worse
 * than missing the attribute entirely.
 */
export function extractAttributes(
  title: string,
  opts: { category?: ProductCategory; provided?: Readonly<Record<string, string>> } = {},
): Attributes {
  const category = opts.category ?? 'unknown';
  const clean = stripListingChrome(title).toLowerCase();
  const out: Record<string, AttributeValue> = {};

  // Spans of `clean` already claimed by a more specific reading. Grams and the
  // "5G" in a phone name are lexically identical (`5g`), so weight extraction
  // must know which characters the network match already owns.
  const claimed: Array<[number, number]> = [];
  const claim = (m: RegExpExecArray | null): void => {
    if (m && typeof m.index === 'number') claimed.push([m.index, m.index + m[0].length]);
  };
  const isClaimed = (from: number, len: number): boolean =>
    claimed.some(([a, b]) => from < b && from + len > a);

  // --- Network (matched early so it can claim its span) --------------------
  const networkMatch = /\b(5g|4g|lte|wifi\s*6e|wifi\s*6|wi-fi)\b/i.exec(clean);
  if (networkMatch) {
    out['network'] = text((networkMatch[1] as string).replace(/\s+/g, '').toLowerCase(), networkMatch[0]);
    claim(networkMatch);
  }

  // --- RAM and storage -----------------------------------------------------
  // Explicit labels win; they are unambiguous.
  const ramLabelled = /(\d+(?:\.\d+)?)\s*(gb|mb|tb)\s*(?:of\s+)?ram|ram\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(gb|mb|tb)/i.exec(clean);
  if (ramLabelled) {
    const value = Number(ramLabelled[1] ?? ramLabelled[3]);
    const unit = canonicalUnit((ramLabelled[2] ?? ramLabelled[4]) as string);
    if (Number.isFinite(value) && unit) {
      out['ram'] = quantity(value, unit, ramLabelled[0]);
      claim(ramLabelled);
    }
  }

  const storageLabelled =
    /(\d+(?:\.\d+)?)\s*(gb|mb|tb)\s*(?:rom|storage|internal|ssd|hdd|emmc)/i.exec(clean) ??
    /(?:storage|rom|internal)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(gb|mb|tb)/i.exec(clean);
  if (storageLabelled) {
    const value = Number(storageLabelled[1]);
    const unit = canonicalUnit(storageLabelled[2] as string);
    if (Number.isFinite(value) && unit) {
      out['storage'] = quantity(value, unit, storageLabelled[0]);
      claim(storageLabelled);
    }
  }

  // Unlabelled capacities: "iPhone 15 (128 GB)", "(8GB, 256GB Storage)".
  const capacities: Array<{ base: number; value: number; unit: string; raw: string }> = [];
  for (const m of clean.matchAll(/(\d+(?:\.\d+)?)\s*(gb|tb|mb)\b/gi)) {
    const unit = canonicalUnit(m[2] as string);
    const value = Number(m[1]);
    if (!unit || !Number.isFinite(value)) continue;
    if (typeof m.index === 'number' && isClaimed(m.index, m[0].length)) continue;
    const scale = UNIT_SCALE[unit];
    capacities.push({ base: value * (scale ? scale.factor : 1), value, unit, raw: m[0] });
  }
  capacities.sort((a, b) => a.base - b.base);

  const isDigital = DIGITAL_CATEGORIES.includes(category) || category === 'unknown';
  if (isDigital && capacities.length > 0) {
    if (!out['storage']) {
      // One bare capacity on a phone or laptop is its storage, never its RAM.
      const largest = capacities.pop() as (typeof capacities)[number];
      out['storage'] = quantity(largest.value, largest.unit, largest.raw);
    }
    // Whatever capacity is left over and smaller than the storage is the RAM.
    const storageBase = toBaseUnit(out['storage'] as AttributeValue)?.value ?? Number.POSITIVE_INFINITY;
    const smallest = capacities[0];
    if (!out['ram'] && smallest && smallest.base < storageBase) {
      out['ram'] = quantity(smallest.value, smallest.unit, smallest.raw);
    }
  }

  // --- Screen size ---------------------------------------------------------
  const screen = /(\d+(?:\.\d+)?)\s*(?:-|\s)?\s*(inch|inches|in|cm)\b/i.exec(clean);
  if (screen) {
    const unit = canonicalUnit(screen[2] as string);
    const value = Number(screen[1]);
    // Guard against "10 in stock" and absurd diagonals.
    if (unit && Number.isFinite(value) && value >= 1 && value <= 120) {
      out['screen_size'] = quantity(value, unit, screen[0]);
    }
  }

  // --- Pack / count --------------------------------------------------------
  const pack =
    /pack\s+of\s+(\d+)/i.exec(clean) ??
    /\b(\d+)\s*(?:pcs|pieces|count|units|sachets|tablets|capsules|bars)\b/i.exec(clean) ??
    /\bcombo\s+of\s+(\d+)/i.exec(clean);
  if (pack) {
    const value = Number(pack[1]);
    if (Number.isFinite(value) && value > 0 && value <= 500) out['pack_count'] = quantity(value, 'count', pack[0]);
  }

  // --- Weight and volume (groceries, beauty) ------------------------------
  const weight = firstUnclaimed(clean, /(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|grams?|mg)\b/gi, isClaimed);
  if (weight) {
    const unit = canonicalUnit(weight[2] as string);
    const value = Number(weight[1]);
    if (unit && Number.isFinite(value)) out['net_weight'] = quantity(value, unit, weight[0]);
  }

  const volume = firstUnclaimed(clean, /(\d+(?:\.\d+)?)\s*(ml|l|litres?|liters?|ltr)\b/gi, isClaimed);
  if (volume) {
    const unit = canonicalUnit(volume[2] as string);
    const value = Number(volume[1]);
    if (unit && Number.isFinite(value)) out['volume'] = quantity(value, unit, volume[0]);
  }

  // --- Soft specs ----------------------------------------------------------
  const battery = /(\d{3,6})\s*mah\b/i.exec(clean);
  if (battery) out['battery'] = quantity(Number(battery[1]), 'mah', battery[0]);

  const camera = /(\d+(?:\.\d+)?)\s*mp\b/i.exec(clean);
  if (camera) out['camera'] = quantity(Number(camera[1]), 'mp', camera[0]);

  // --- Colour --------------------------------------------------------------
  const tokens = tokenize(title);
  for (const token of tokens) {
    const bare = token.replace(/[^a-z]/g, '');
    if (COLORS.includes(bare)) {
      out['color'] = text(COLOR_SYNONYMS[bare] ?? bare, token);
      break;
    }
  }

  // --- Apparel size --------------------------------------------------------
  const sizeLabelled = /\bsize\s*[:\-]?\s*([a-z0-9]{1,4})\b/i.exec(clean);
  if (sizeLabelled) {
    const value = (sizeLabelled[1] as string).toLowerCase();
    if (APPAREL_SIZES.has(value) || /^\d{1,2}$/.test(value)) {
      out['apparel_size'] = text(value, sizeLabelled[0]);
    }
  }

  // --- Model number --------------------------------------------------------
  // The single strongest title-derived signal. Take the longest model-like
  // token; longer tokens are more specific and less likely to be a false hit.
  const modelCandidates = tokens.filter(looksLikeModelNumber).sort((a, b) => b.length - a.length);
  const model = modelCandidates[0];
  if (model) out['model'] = text(normalizeIdentifier(model), model);

  // --- Marketplace-provided attributes override anything inferred ----------
  for (const [key, raw] of Object.entries(opts.provided ?? {})) {
    const name = canonicalAttributeName(key);
    if (!name) continue;
    const parsed = parseProvidedAttribute(name, raw);
    if (parsed) out[name] = parsed;
  }

  return out;
}

const PROVIDED_ALIASES: Record<string, string> = {
  'internal storage': 'storage', 'storage capacity': 'storage', storage: 'storage',
  rom: 'storage', 'memory storage capacity': 'storage', 'hard disk size': 'storage',
  ram: 'ram', 'ram size': 'ram', 'memory': 'ram',
  colour: 'color', color: 'color', 'colour name': 'color',
  size: 'apparel_size',
  'screen size': 'screen_size', 'display size': 'screen_size',
  'net quantity': 'net_weight', weight: 'net_weight', 'item weight': 'net_weight',
  volume: 'volume',
  'model number': 'model', 'item model number': 'model', model: 'model',
  'pack of': 'pack_count', 'number of items': 'pack_count', 'quantity': 'pack_count',
  'battery capacity': 'battery', 'camera': 'camera',
};

function canonicalAttributeName(key: string): string | null {
  return PROVIDED_ALIASES[key.trim().toLowerCase()] ?? null;
}

function parseProvidedAttribute(name: string, raw: string): AttributeValue | null {
  const value = raw.trim();
  if (value === '') return null;
  if (name === 'color') {
    const bare = value.toLowerCase().replace(/[^a-z ]/g, '');
    const found = COLORS.find((c) => bare.split(/\s+/).includes(c));
    return found ? text(COLOR_SYNONYMS[found] ?? found, value) : text(bare.trim(), value);
  }
  if (name === 'model') return text(normalizeIdentifier(value), value);
  if (name === 'apparel_size') return text(value.toLowerCase(), value);

  const m = /(\d+(?:\.\d+)?)\s*([a-z"]+)?/i.exec(value);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  const unit = m[2] ? canonicalUnit(m[2]) : null;
  if (!unit) {
    return name === 'pack_count' ? quantity(num, 'count', value) : null;
  }
  return quantity(num, unit, value);
}
