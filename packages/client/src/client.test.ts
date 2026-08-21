import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, BuySmartClient, deltaLabel, friendlyMessage, generateUserId, priceBreakdown, relativeTime, verdictBadge } from './index.ts';
import type { MatchDto, OfferDto } from './types.ts';

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): typeof globalThis.fetch {
  return ((url: string, init: RequestInit = {}) => Promise.resolve(handler(String(url), init))) as unknown as typeof globalThis.fetch;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('BuySmartClient', () => {
  test('sends the url and the client id, and returns the parsed body', async () => {
    let seenBody = '';
    let seenUserId: string | null = null;
    const client = new BuySmartClient({
      baseUrl: 'https://api.test/',
      userId: 'user-abcdef12',
      fetch: stubFetch((url, init) => {
        assert.equal(url, 'https://api.test/v1/compare');
        seenBody = String(init.body);
        seenUserId = new Headers(init.headers).get('x-user-id');
        return json(200, { savings: { minor: 100, currency: 'INR', display: '₹1' } });
      }),
    });

    const result = await client.compare('https://www.amazon.in/dp/B0X');
    assert.deepEqual(JSON.parse(seenBody), { url: 'https://www.amazon.in/dp/B0X' });
    assert.equal(seenUserId, 'user-abcdef12');
    assert.equal(result.savings.display, '₹1');
  });

  test('turns an API error body into a typed ApiError', async () => {
    const client = new BuySmartClient({
      baseUrl: 'https://api.test',
      fetch: stubFetch(() =>
        json(422, { error: { code: 'unsupported_marketplace', message: 'nope', hostname: 'shop.example' } }, { 'x-request-id': 'req1' }),
      ),
    });

    await assert.rejects(
      () => client.compare('https://shop.example/p/1'),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.code, 'unsupported_marketplace');
        assert.equal(error.hostname, 'shop.example');
        assert.equal(error.requestId, 'req1');
        assert.equal(error.retryable, false);
        return true;
      },
    );
  });

  test('marks 429 and 5xx as retryable', async () => {
    for (const [status, expected] of [[429, true], [503, true], [400, false]] as const) {
      const client = new BuySmartClient({
        baseUrl: 'https://api.test',
        fetch: stubFetch(() => json(status, { error: { code: 'bad_request', message: 'x' } })),
      });
      await client.compare('u').then(
        () => assert.fail('should have thrown'),
        (error: ApiError) => assert.equal(error.retryable, expected, `status ${status}`),
      );
    }
  });

  test('a network failure becomes a network_error, not a raw TypeError', async () => {
    const client = new BuySmartClient({
      baseUrl: 'https://api.test',
      fetch: (() => Promise.reject(new TypeError('failed to fetch'))) as unknown as typeof globalThis.fetch,
    });
    await assert.rejects(() => client.compare('u'), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'network_error');
      return true;
    });
  });

  test('a caller abort propagates instead of surfacing as an error state', async () => {
    const controller = new AbortController();
    controller.abort();
    const client = new BuySmartClient({
      baseUrl: 'https://api.test',
      fetch: (() => Promise.reject(new DOMException('Aborted', 'AbortError'))) as unknown as typeof globalThis.fetch,
    });
    await assert.rejects(
      () => client.compare('u', controller.signal),
      (error: unknown) => !(error instanceof ApiError),
    );
  });

  test('a 204 resolves without trying to parse a body', async () => {
    const client = new BuySmartClient({
      baseUrl: 'https://api.test',
      userId: 'user-abcdef12',
      fetch: stubFetch(() => new Response(null, { status: 204 })),
    });
    assert.equal(await client.deleteAlert('a1'), undefined);
  });

  test('escapes path parameters', async () => {
    let seen = '';
    const client = new BuySmartClient({
      baseUrl: 'https://api.test',
      fetch: stubFetch((url) => { seen = url; return json(200, { points: [] }); }),
    });
    await client.history('flipkart:PID1:LID1', 30);
    assert.ok(seen.includes('flipkart%3APID1%3ALID1'), seen);
    assert.ok(seen.endsWith('days=30'), seen);
  });
});

describe('generateUserId', () => {
  test('produces a URL-safe id the API will accept', () => {
    for (let i = 0; i < 20; i += 1) {
      const id = generateUserId();
      assert.match(id, /^[A-Za-z0-9_-]{8,64}$/, id);
    }
  });

  test('produces distinct ids', () => {
    assert.notEqual(generateUserId(), generateUserId());
  });
});

describe('display helpers', () => {
  const offer = (over: Partial<OfferDto> = {}): OfferDto => ({
    marketplace: 'croma', marketplaceName: 'Croma', productId: '1', url: 'u',
    title: 'Thing', price: { minor: 6_899_900, currency: 'INR', display: '₹68,999' },
    inStock: true, fetchedAt: 0, ...over,
  });

  test('never hides a delivery fee inside the total', () => {
    assert.equal(priceBreakdown(offer()), '₹68,999 · free delivery');
    assert.equal(
      priceBreakdown(offer({ deliveryFee: { minor: 19_900, currency: 'INR', display: '₹199' } })),
      '₹68,999 + ₹199 delivery',
    );
  });

  test('phrases the delta from the shopper\'s point of view', () => {
    const match = (over: Partial<MatchDto>): MatchDto => ({
      offer: offer(), verdict: 'exact', confidence: 1, reasons: [],
      landedPrice: offer().price, cheaper: true,
      delta: { minor: -280100, currency: 'INR', display: '-₹2,801' },
      buyUrl: 'b', monetised: true, ...over,
    });
    assert.equal(deltaLabel(match({})), '₹2,801 cheaper');
    assert.equal(deltaLabel(match({ cheaper: false, delta: { minor: 5000, currency: 'INR', display: '₹50' } })), '₹50 more');
    assert.equal(deltaLabel(match({ delta: { minor: 0, currency: 'INR', display: '₹0' } })), 'Same price');
  });

  test('a variant is never labelled as the same product', () => {
    assert.equal(verdictBadge('exact').label, 'Same product');
    assert.equal(verdictBadge('variant').tone, 'caution');
    assert.ok(verdictBadge('variant').label.toLowerCase().includes('variant'));
  });

  test('friendlyMessage gives an actionable hint per failure', () => {
    const unsupported = friendlyMessage(new ApiError({ code: 'unsupported_marketplace', message: '', hostname: 'shop.example' }));
    assert.ok(unsupported.title.includes('shop.example'));
    assert.ok(unsupported.hint?.includes('Flipkart'));
    assert.ok(friendlyMessage(new ApiError({ code: 'invalid_url', message: '' })).hint?.includes('https://'));
  });

  test('relativeTime reads naturally', () => {
    const now = 1_700_000_000_000;
    assert.equal(relativeTime(now - 5_000, now), 'just now');
    assert.equal(relativeTime(now - 120_000, now), '2m ago');
    assert.equal(relativeTime(now - 7_200_000, now), '2h ago');
    assert.equal(relativeTime(now - 3 * 86_400_000, now), '3d ago');
  });
});
