/**
 * Extract schema.org data from raw HTML without a DOM.
 *
 * Regex over HTML is normally a mistake, but the target here is narrow and
 * well-formed by construction: the contents of `<script type="application/
 * ld+json">` blocks and `<meta>` tags. Doing it this way keeps the package
 * dependency-free, which matters because the same extraction runs inside the
 * browser-extension content script where bundle size is a real constraint.
 */

const LD_JSON_RE = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
const META_RE = /<meta\s+([^>]+?)\/?>/gi;
const ATTR_RE = /([a-zA-Z-:]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)));
}

/** All JSON-LD objects on the page, with `@graph` containers flattened out. */
export function parseJsonLd(html: string): unknown[] {
  const nodes: unknown[] = [];
  for (const match of html.matchAll(LD_JSON_RE)) {
    const raw = (match[1] ?? '').replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '').trim();
    if (raw === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Real pages ship invalid JSON-LD often enough that a single bad block
      // must not lose the good ones on the same page.
      continue;
    }
    for (const node of flatten(parsed)) nodes.push(node);
  }
  return nodes;
}

function flatten(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(flatten);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const graph = record['@graph'];
    if (graph) return flatten(graph);
    return [record];
  }
  return [];
}

function typesOf(node: Record<string, unknown>): string[] {
  const raw = node['@type'];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.filter((t): t is string => typeof t === 'string').map((t) => t.split('/').pop() ?? t);
}

/** The first JSON-LD node that describes a product. */
export function findProductNode(html: string): Record<string, unknown> | null {
  for (const node of parseJsonLd(html)) {
    if (!node || typeof node !== 'object') continue;
    const record = node as Record<string, unknown>;
    const types = typesOf(record);
    if (types.some((t) => t === 'Product' || t === 'IndividualProduct' || t === 'ProductModel')) {
      return record;
    }
  }
  return null;
}

export type MetaTags = Readonly<Record<string, string>>;

/**
 * All `<meta>` tags keyed by `property` or `name`, lower-cased.
 * Covers Open Graph (`og:title`) and the product namespace
 * (`product:price:amount`), which several marketplaces populate even when their
 * JSON-LD is missing or wrong.
 */
export function parseMetaTags(html: string): MetaTags {
  const out: Record<string, string> = {};
  for (const tag of html.matchAll(META_RE)) {
    const attrs: Record<string, string> = {};
    for (const attr of (tag[1] ?? '').matchAll(ATTR_RE)) {
      const key = (attr[1] ?? '').toLowerCase();
      attrs[key] = decodeEntities(attr[2] ?? attr[3] ?? attr[4] ?? '');
    }
    const key = (attrs['property'] ?? attrs['name'] ?? attrs['itemprop'] ?? '').toLowerCase();
    const content = attrs['content'];
    if (key !== '' && content !== undefined && out[key] === undefined) out[key] = content;
  }
  return out;
}

/** Microdata `itemprop` values, a fallback for pages with neither JSON-LD nor OG. */
export function parseMicrodata(html: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  const re = /<[^>]*itemprop=["']([a-zA-Z]+)["'][^>]*?(?:content=["']([^"']*)["'])?[^>]*>(?:([^<]{0,200}))?/gi;
  for (const m of html.matchAll(re)) {
    const key = (m[1] ?? '').toLowerCase();
    const value = (m[2] ?? m[3] ?? '').trim();
    if (key !== '' && value !== '' && out[key] === undefined) out[key] = decodeEntities(value);
  }
  return out;
}

export function pageTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? decodeEntities((m[1] ?? '').trim()).replace(/\s+/g, ' ') : null;
}

/** Read a possibly-nested schema.org value: `"Apple"` or `{ "name": "Apple" }`. */
export function scalar(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = scalar(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return scalar(record['name'] ?? record['@value'] ?? record['url'] ?? record['value']);
  }
  return null;
}
