import type { Logger } from './log.ts';

export interface ExpandDeps {
  readonly fetch: typeof globalThis.fetch;
  readonly logger: Logger;
  /** Gate: only hosts this returns truthy for are ever fetched. */
  readonly isShortener: (hostname: string) => boolean;
  readonly timeoutMs?: number;
  readonly maxHops?: number;
}

const DEFAULT_TIMEOUT_MS = 4000;
const DEFAULT_MAX_HOPS = 5;

// Hosts that must never be fetched, even if a shortener redirects to one. A
// trusted shortener that has been compromised (or simply misbehaves) must not
// become a way to probe the network the API server sits inside.
const LOOPBACK_OR_PRIVATE =
  /^(?:localhost|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|\[?::1\]?|\[?fe80:|\[?fc00:|\[?fd)/i;

function isPublicHttpUrl(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (LOOPBACK_OR_PRIVATE.test(host) || LOOPBACK_OR_PRIVATE.test(`[${host}`)) return false;
  // A bare hostname with no dot (`intranet`) resolves to an internal name; a
  // real marketplace is always fully-qualified.
  if (!host.includes('.') && !host.includes(':')) return false;
  return true;
}

/**
 * Follow an official marketplace short link to the full product URL it points
 * at, without downloading any page body.
 *
 * Redirects are followed manually rather than by handing `redirect: 'follow'`
 * to fetch, so every hop can be re-validated against the allowlist and the
 * private-host guard — automatic redirect following would chase a hop to an
 * internal address before we ever saw the Location header.
 *
 * Returns the resolved URL, or `null` if the link could not be safely expanded
 * (unknown host, redirect to a private address, timeout, too many hops). A
 * `null` result is not an error: the caller re-parses the original URL and
 * reports the ordinary "unsupported"/"not a product page" message.
 */
export async function expandShortLink(
  input: string,
  deps: ExpandDeps,
  signal?: AbortSignal,
): Promise<string | null> {
  const maxHops = deps.maxHops ?? DEFAULT_MAX_HOPS;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let current: URL;
  try {
    current = new URL(input);
  } catch {
    return null;
  }

  // The entry point must itself be an allowlisted shortener. Intermediate hops
  // need only be public — a shortener legitimately redirects to the marketplace
  // proper, whose host is not in the shortener map.
  if (!deps.isShortener(current.hostname)) return null;

  for (let hop = 0; hop < maxHops; hop += 1) {
    if (!isPublicHttpUrl(current)) {
      deps.logger.warn('short_link_unsafe_host', { host: current.hostname });
      return null;
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await deps.fetch(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal: combined,
        headers: {
          'user-agent': 'BuySmartBot/0.1 (+https://buysmart.example/bot; link expansion)',
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
      });
    } catch (error) {
      deps.logger.warn('short_link_fetch_failed', { host: current.hostname, error: String(error) });
      return null;
    }

    // We never need the body — cancel it so the connection is not held open.
    response.body?.cancel().catch(() => {});

    const location = response.headers.get('location');
    const isRedirect = response.status >= 300 && response.status < 400 && location;
    if (!isRedirect) {
      // Arrived at a non-redirect response: `current` is the resolved URL.
      return current.href;
    }

    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      deps.logger.warn('short_link_bad_location', { host: current.hostname, location });
      return null;
    }
    current = next;
  }

  deps.logger.warn('short_link_too_many_hops', { input, maxHops });
  return null;
}
