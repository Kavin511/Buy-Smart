import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, type App } from './app.ts';
import { loadConfig } from './config.ts';
import { silentLogger } from './log.ts';
import { MemoryStore } from './store/memory.ts';

let app: App;
let base: string;
const store = new MemoryStore();

const IPHONE = 'https://www.amazon.in/dp/B0CHX1W1XY?tag=someoneelse-21&utm_source=x';

before(async () => {
  const config = {
    ...loadConfig({ PROVIDER_MODE: 'fixture', CORS_ORIGINS: 'https://buysmart.example' } as NodeJS.ProcessEnv),
    logLevel: 'error' as const,
  };
  app = createApp({ config, store, logger: silentLogger, publicBaseUrl: 'http://api.test' });
  const port = await app.listen(0);
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await app.close();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

describe('GET /health', () => {
  test('reports readiness and which provider mode is active', async () => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const body = await res.json() as { status: string; providerMode: string; pageReads: boolean };
    assert.equal(body.status, 'ok');
    assert.equal(body.providerMode, 'fixture');
    assert.equal(body.pageReads, false, 'page reads must default off');
  });
});

describe('POST /v1/compare', () => {
  test('returns a ranked comparison with honest savings and tracked buy links', async () => {
    const res = await post('/v1/compare', { url: IPHONE });
    assert.equal(res.status, 200);
    const body = await res.json() as {
      source: { title: string; price: { display: string } };
      matches: Array<{ offer: { marketplace: string }; verdict: string; landedPrice: { minor: number }; buyUrl: string; reasons: string[] }>;
      best?: { offer: { marketplace: string }; landedPrice: { minor: number } };
      savings: { minor: number; display: string };
      disclosure: string;
      dataSource: string;
    };

    assert.match(body.source.title, /iPhone 15/);
    assert.equal(body.source.price.display, '₹71,999');
    assert.ok(body.matches.length >= 2, `expected matches, got ${body.matches.length}`);

    // Croma (68,999 + 199 delivery) must beat Flipkart's 69,999.
    assert.equal(body.best?.offer.marketplace, 'croma');
    assert.equal(body.best?.landedPrice.minor, 6_919_800);
    assert.equal(body.savings.minor, 71_999_00 - 69_198_00);
    assert.equal(body.savings.display, '₹2,801');

    // Every buy link goes through our redirect, never straight to the network.
    for (const match of body.matches) {
      assert.ok(match.buyUrl.startsWith('http://api.test/r/'), match.buyUrl);
      assert.ok(match.reasons.length > 0, 'a match must explain itself');
    }
    assert.ok(body.disclosure.includes('commission'));
  });

  test('excludes accessories, other capacities, and other pack sizes', async () => {
    const res = await post('/v1/compare', { url: IPHONE });
    const body = await res.json() as { matches: Array<{ offer: { marketplace: string; productId: string } }> };
    const ids = body.matches.map((m) => m.offer.productId);
    assert.ok(!ids.includes('ACCGTAGPXYZ0001'), 'the ₹799 case must not appear');
    assert.ok(!ids.includes('mp000000015678901'), 'the 256 GB model must not appear');
  });

  test('serves a repeat request from cache', async () => {
    await post('/v1/compare', { url: IPHONE });
    const res = await post('/v1/compare', { url: IPHONE });
    const body = await res.json() as { cached: boolean };
    assert.equal(body.cached, true);
  });

  test('the same product with different tracking parameters is one cache entry', async () => {
    // Warm with one form, then request another. Both canonicalise to the same
    // product, so the second must be a cache hit rather than a fresh fan-out.
    await post('/v1/compare', { url: 'https://www.amazon.in/dp/B0BXQ1FQ8H?tag=a&ref=b' });
    const res = await post('/v1/compare', { url: 'https://www.amazon.in/Sony-Headphones/dp/B0BXQ1FQ8H/ref=sr_1_1?qid=99' });
    const body = await res.json() as { cached: boolean; source: { productId: string } };
    assert.equal(body.source.productId, 'B0BXQ1FQ8H');
    assert.equal(body.cached, true);
  });

  test('rejects a missing url with 400', async () => {
    const res = await post('/v1/compare', {});
    assert.equal(res.status, 400);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'bad_request');
  });

  test('reports an unsupported marketplace as 422 with the hostname', async () => {
    const res = await post('/v1/compare', { url: 'https://www.some-random-shop.com/p/1' });
    assert.equal(res.status, 422);
    const body = await res.json() as { error: { code: string; hostname: string } };
    assert.equal(body.error.code, 'unsupported_marketplace');
    assert.equal(body.error.hostname, 'www.some-random-shop.com');
  });

  test('reports a non-product marketplace page as 422', async () => {
    const res = await post('/v1/compare', { url: 'https://www.amazon.in/gp/help/customer/display.html' });
    assert.equal(res.status, 422);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'not_a_product_page');
  });

  test('rejects a malformed JSON body without crashing', async () => {
    const res = await fetch(`${base}/v1/compare`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json',
    });
    assert.equal(res.status, 400);
  });
});

describe('GET /r/:clickId', () => {
  test('redirects to the affiliate target and refuses to be cached', async () => {
    const compare = await post('/v1/compare', { url: IPHONE });
    const body = await compare.json() as { matches: Array<{ buyUrl: string; offer: { marketplace: string } }> };
    const clickId = body.matches[0]!.buyUrl.split('/r/')[1] as string;

    const res = await fetch(`${base}/r/${clickId}`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.ok(res.headers.get('location')?.startsWith('http'), res.headers.get('location') ?? 'none');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  test('an unknown click id is a clean 404, not a crash', async () => {
    const res = await fetch(`${base}/r/does-not-exist`, { redirect: 'manual' });
    assert.equal(res.status, 404);
  });
});

describe('price alerts', () => {
  const user = { 'x-user-id': 'test-user-abcdef12' };

  test('requires a client id', async () => {
    const res = await post('/v1/alerts', { url: IPHONE, targetPrice: 60000 });
    assert.equal(res.status, 400);
  });

  test('rejects a malformed client id rather than trusting it', async () => {
    const res = await post('/v1/alerts', { url: IPHONE, targetPrice: 60000 }, { 'x-user-id': '../../etc/passwd' });
    assert.equal(res.status, 400);
  });

  test('creates, lists and deletes an alert', async () => {
    const created = await post('/v1/alerts', { url: IPHONE, targetPrice: 65000 }, user);
    assert.equal(created.status, 201);
    const { alert } = await created.json() as { alert: { id: string; targetPrice: { display: string }; productTitle: string } };
    assert.equal(alert.targetPrice.display, '₹65,000');
    assert.match(alert.productTitle, /iPhone 15/);

    const listed = await fetch(`${base}/v1/alerts`, { headers: user });
    assert.equal((await listed.json() as { alerts: unknown[] }).alerts.length, 1);

    const deleted = await fetch(`${base}/v1/alerts/${alert.id}`, { method: 'DELETE', headers: user });
    assert.equal(deleted.status, 204);

    const after = await fetch(`${base}/v1/alerts`, { headers: user });
    assert.equal((await after.json() as { alerts: unknown[] }).alerts.length, 0);
  });

  test('one client cannot delete another client\'s alert', async () => {
    const created = await post('/v1/alerts', { url: IPHONE, targetPrice: 65000 }, user);
    const { alert } = await created.json() as { alert: { id: string } };
    const res = await fetch(`${base}/v1/alerts/${alert.id}`, {
      method: 'DELETE', headers: { 'x-user-id': 'someone-else-9999' },
    });
    assert.equal(res.status, 404);
  });

  test('rejects a non-positive target price', async () => {
    const res = await post('/v1/alerts', { url: IPHONE, targetPrice: -5 }, user);
    assert.equal(res.status, 400);
  });
});

describe('price history', () => {
  test('accumulates as a side effect of comparing', async () => {
    await post('/v1/compare', { url: IPHONE });
    const res = await fetch(`${base}/v1/products/amazon_in:B0CHX1W1XY/history?days=90`);
    assert.equal(res.status, 200);
    const body = await res.json() as { points: Array<{ price: { minor: number } }> };
    assert.ok(body.points.length >= 1, 'comparing should have recorded a price point');
    assert.equal(body.points[0]?.price.minor, 7_199_900);
  });
});

describe('routing and CORS', () => {
  test('an unknown path is 404', async () => {
    assert.equal((await fetch(`${base}/nope`)).status, 404);
  });

  test('a known path with the wrong method is 405, not 404', async () => {
    const res = await fetch(`${base}/v1/compare`);
    assert.equal(res.status, 405);
  });

  test('echoes an allowed origin and withholds a disallowed one', async () => {
    const allowed = await fetch(`${base}/health`, { headers: { origin: 'https://buysmart.example' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://buysmart.example');

    const denied = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
  });

  test('allows a browser extension origin by scheme', async () => {
    const res = await fetch(`${base}/health`, { headers: { origin: 'chrome-extension://abcdefghijklmnop' } });
    assert.equal(res.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefghijklmnop');
  });

  test('answers a CORS preflight', async () => {
    const res = await fetch(`${base}/v1/compare`, {
      method: 'OPTIONS',
      headers: { origin: 'https://buysmart.example', 'access-control-request-method': 'POST' },
    });
    assert.equal(res.status, 204);
    assert.ok(res.headers.get('access-control-allow-methods')?.includes('POST'));
  });

  test('rejects an oversized body', async () => {
    const res = await fetch(`${base}/v1/compare`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'x'.repeat(100_000) }),
    });
    assert.equal(res.status, 413);
  });
});

describe('GET /v1/search', () => {
  test('returns offers sorted by landed price', async () => {
    const res = await fetch(`${base}/v1/search?q=${encodeURIComponent('Sony wh-1000xm5')}`);
    assert.equal(res.status, 200);
    const body = await res.json() as { offers: Array<{ price: { minor: number }; marketplace: string }> };
    assert.ok(body.offers.length >= 2);
    const prices = body.offers.map((o) => o.price.minor);
    assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
  });

  test('requires a query', async () => {
    assert.equal((await fetch(`${base}/v1/search`)).status, 400);
  });
});

describe('DELETE /v1/me', () => {
  const user = { 'x-user-id': 'deletion-test-user' };

  test('erases the watchlist and reports what went', async () => {
    await post('/v1/alerts', { url: IPHONE, targetPrice: 65000 }, user);
    await post('/v1/devices', { token: 'ExponentPushToken[del]', platform: 'android' }, user);

    const res = await fetch(`${base}/v1/me`, { method: 'DELETE', headers: user });
    assert.equal(res.status, 200);
    const body = await res.json() as { deleted: { alerts: number; devices: number } };
    assert.equal(body.deleted.alerts, 1);
    assert.equal(body.deleted.devices, 1);

    const after = await fetch(`${base}/v1/alerts`, { headers: user });
    assert.equal((await after.json() as { alerts: unknown[] }).alerts.length, 0);
  });

  test('requires a client id', async () => {
    assert.equal((await fetch(`${base}/v1/me`, { method: 'DELETE' })).status, 400);
  });
});

describe('POST /v1/devices', () => {
  const user = { 'x-user-id': 'device-test-user' };

  test('registers a token and says whether delivery is possible', async () => {
    const res = await post('/v1/devices', { token: 'ExponentPushToken[abc]', platform: 'android' }, user);
    assert.equal(res.status, 201);
    const body = await res.json() as { registered: boolean; deliveryEnabled: boolean };
    assert.equal(body.registered, true);
    // No EXPO_ACCESS_TOKEN in tests, so the server must admit it cannot deliver.
    assert.equal(body.deliveryEnabled, false);
  });

  test('rejects an unknown platform and a missing token', async () => {
    assert.equal((await post('/v1/devices', { token: 'x', platform: 'symbian' }, user)).status, 400);
    assert.equal((await post('/v1/devices', { platform: 'android' }, user)).status, 400);
  });

  test('rejects an implausibly long token', async () => {
    const res = await post('/v1/devices', { token: 'x'.repeat(600), platform: 'ios' }, user);
    assert.equal(res.status, 400);
  });
});

describe('production safety guard', () => {
  test('a production process refuses to serve fixture prices', async () => {
    const { assertServableInProduction, loadConfig: load } = await import('./config.ts');
    const prodConfig = load({ NODE_ENV: 'production' } as NodeJS.ProcessEnv);
    assert.throws(
      () => assertServableInProduction(prodConfig, 'fixture'),
      /Refusing to start/,
      'shipping invented prices to real shoppers must be impossible by accident',
    );
  });

  test('it allows fixture data when that is a deliberate choice', async () => {
    const { assertServableInProduction, loadConfig: load } = await import('./config.ts');
    const staging = load({ NODE_ENV: 'production', ALLOW_FIXTURE_DATA: 'true' } as NodeJS.ProcessEnv);
    assertServableInProduction(staging, 'fixture');
  });

  test('it never blocks a live data source, or a non-production process', async () => {
    const { assertServableInProduction, loadConfig: load } = await import('./config.ts');
    assertServableInProduction(load({ NODE_ENV: 'production' } as NodeJS.ProcessEnv), 'live');
    assertServableInProduction(load({} as NodeJS.ProcessEnv), 'fixture');
  });
});
