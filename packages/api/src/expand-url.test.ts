import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { shortenerForHost } from '@buy-smart/core';
import { expandShortLink } from './expand-url.ts';
import { silentLogger } from './log.ts';

const isShortener = (h: string) => shortenerForHost(h) !== undefined;

/** A fetch stub that returns a scripted response per URL. */
function fetchFrom(routes: Record<string, Response>): typeof globalThis.fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const res = routes[url];
    if (!res) throw new Error(`no route for ${url}`);
    return res;
  }) as typeof globalThis.fetch;
}

const redirect = (location: string, status = 301) => new Response(null, { status, headers: { location } });

describe('expandShortLink', () => {
  test('follows an amzn.in short link to the full product URL', async () => {
    const fetch = fetchFrom({
      'https://amzn.in/d/0f4r72E3': redirect('https://www.amazon.in/dp/B0CHX1W1XY?tag=x'),
      'https://www.amazon.in/dp/B0CHX1W1XY?tag=x': new Response('ok', { status: 200 }),
    });
    const out = await expandShortLink('https://amzn.in/d/0f4r72E3', { fetch, logger: silentLogger, isShortener });
    assert.equal(out, 'https://www.amazon.in/dp/B0CHX1W1XY?tag=x');
  });

  test('follows a chain of redirects up to the limit', async () => {
    const fetch = fetchFrom({
      'https://amzn.in/a': redirect('https://amzn.in/b'),
      'https://amzn.in/b': redirect('https://www.amazon.in/dp/B0CHX1W1XY'),
      'https://www.amazon.in/dp/B0CHX1W1XY': new Response('ok', { status: 200 }),
    });
    const out = await expandShortLink('https://amzn.in/a', { fetch, logger: silentLogger, isShortener });
    assert.equal(out, 'https://www.amazon.in/dp/B0CHX1W1XY');
  });

  test('refuses to expand a host that is not an allowlisted shortener', async () => {
    let called = false;
    const fetch = (async () => {
      called = true;
      return new Response('ok');
    }) as typeof globalThis.fetch;
    const out = await expandShortLink('https://bit.ly/xyz', { fetch, logger: silentLogger, isShortener });
    assert.equal(out, null);
    assert.equal(called, false, 'a non-shortener host must never be fetched');
  });

  test('will not follow a redirect to a private address (SSRF guard)', async () => {
    const fetch = fetchFrom({
      'https://amzn.in/evil': redirect('http://169.254.169.254/latest/meta-data/'),
    });
    const out = await expandShortLink('https://amzn.in/evil', { fetch, logger: silentLogger, isShortener });
    assert.equal(out, null);
  });

  test('will not follow a redirect to localhost', async () => {
    const fetch = fetchFrom({
      'https://amzn.in/evil': redirect('http://localhost:8787/v1/me'),
    });
    const out = await expandShortLink('https://amzn.in/evil', { fetch, logger: silentLogger, isShortener });
    assert.equal(out, null);
  });

  test('gives up after too many hops rather than looping forever', async () => {
    const fetch = fetchFrom({
      'https://amzn.in/loop': redirect('https://amzn.in/loop'),
    });
    const out = await expandShortLink('https://amzn.in/loop', { fetch, logger: silentLogger, isShortener }, undefined);
    assert.equal(out, null);
  });

  test('returns null when the fetch fails rather than throwing', async () => {
    const fetch = (async () => {
      throw new Error('network down');
    }) as typeof globalThis.fetch;
    const out = await expandShortLink('https://amzn.in/d/x', { fetch, logger: silentLogger, isShortener });
    assert.equal(out, null);
  });
});
