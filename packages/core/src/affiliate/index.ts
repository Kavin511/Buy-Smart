import type { AffiliateLink } from '../types.ts';

/**
 * How a given affiliate network wants its links built.
 *
 * `query`    append our credentials to the merchant URL (Amazon, Flipkart).
 * `deeplink` hand the merchant URL to the network, which redirects
 *            (Cuelinks, EarnKaro, Admitad, Optimise).
 * `none`     no program configured — send the user to the plain URL. We would
 *            rather lose the commission than lose the user's trust.
 */
export type AffiliateProgram =
  | {
      readonly kind: 'query';
      readonly network: string;
      /** Static credential params, e.g. `{ tag: 'buysmart-21' }`. */
      readonly params: Readonly<Record<string, string>>;
      /** Param that carries our own click id back to us in reports. */
      readonly clickIdParam?: string;
    }
  | {
      readonly kind: 'deeplink';
      readonly network: string;
      /** Template containing `{url}` (URL-encoded target) and optionally `{clickId}`. */
      readonly template: string;
    }
  | { readonly kind: 'none'; readonly network: string };

export type AffiliateRegistry = Readonly<Record<string, AffiliateProgram>>;

/** Cryptographically random click id, safe in Node and in the browser. */
export function newClickId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 24);
  }
  // Deterministic-length fallback for exotic runtimes.
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Build the outbound link for one offer.
 *
 * Never throws: a misconfigured program degrades to an unmonetised link rather
 * than breaking the user's ability to buy the thing.
 */
export function buildAffiliateLink(
  targetUrl: string,
  program: AffiliateProgram | undefined,
  clickId: string = newClickId(),
): AffiliateLink {
  if (!program || program.kind === 'none') {
    return { url: targetUrl, network: program?.network ?? 'none', clickId, unmonetised: true };
  }

  try {
    if (program.kind === 'query') {
      const url = new URL(targetUrl);
      for (const [key, value] of Object.entries(program.params)) {
        if (value !== '') url.searchParams.set(key, value);
      }
      if (program.clickIdParam) url.searchParams.set(program.clickIdParam, clickId);
      return { url: url.href, network: program.network, clickId, unmonetised: false };
    }

    const url = program.template
      .replaceAll('{url}', encodeURIComponent(targetUrl))
      .replaceAll('{clickId}', encodeURIComponent(clickId));
    // Validate before handing it to a browser.
    // eslint-disable-next-line no-new
    new URL(url);
    return { url, network: program.network, clickId, unmonetised: false };
  } catch {
    return { url: targetUrl, network: program.network, clickId, unmonetised: true };
  }
}

/**
 * Default program shapes for the networks we support, with credentials left
 * blank. The API fills these in from environment variables; anything still
 * blank stays `none`, so a fresh checkout runs and shows real comparisons
 * without a single affiliate account.
 */
export function buildRegistry(credentials: Readonly<Record<string, string | undefined>>): AffiliateRegistry {
  const registry: Record<string, AffiliateProgram> = {};

  const amazonTag = credentials['AMAZON_ASSOCIATES_TAG'];
  registry['amazon_associates'] = amazonTag
    ? { kind: 'query', network: 'amazon_associates', params: { tag: amazonTag }, clickIdParam: 'ascsubtag' }
    : { kind: 'none', network: 'amazon_associates' };

  const flipkartId = credentials['FLIPKART_AFFILIATE_ID'];
  registry['flipkart_affiliate'] = flipkartId
    ? { kind: 'query', network: 'flipkart_affiliate', params: { affid: flipkartId }, clickIdParam: 'affExtParam1' }
    : { kind: 'none', network: 'flipkart_affiliate' };

  // Cuelinks and EarnKaro cover the long tail (Myntra, AJIO, Croma, Nykaa,
  // Tata CLiQ, Reliance, Vijay Sales) through one integration each.
  const cuelinksCid = credentials['CUELINKS_CID'];
  const cuelinks: AffiliateProgram = cuelinksCid
    ? {
        kind: 'deeplink',
        network: 'cuelinks',
        template: `https://linksredirect.com/?cid=${encodeURIComponent(cuelinksCid)}&source=linkkit&url={url}&subid={clickId}`,
      }
    : { kind: 'none', network: 'cuelinks' };

  registry['cuelinks'] = cuelinks;
  for (const network of ['myntra_affiliate', 'reliance_affiliate', 'tata_affiliate', 'nykaa_affiliate']) {
    const explicit = credentials[`${network.toUpperCase()}_TEMPLATE`];
    registry[network] = explicit
      ? { kind: 'deeplink', network, template: explicit }
      : cuelinks;
  }

  return registry;
}

/** Required disclosure text. Every surface that shows an affiliate link shows this. */
export const AFFILIATE_DISCLOSURE =
  'We may earn a commission when you buy through these links. It never changes the price you pay, ' +
  'and it never affects how we rank offers — we always rank by the lowest total price.';
