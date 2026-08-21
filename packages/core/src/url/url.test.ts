import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { extractUrlFromText, isSupportedUrl, marketplacesForCategory, parseProductUrl, refKey } from './index.ts';

describe('parseProductUrl', () => {
  const cases: Array<[string, string, string]> = [
    ['https://www.amazon.in/dp/B0CHX1W1XY/ref=sr_1_3?tag=other-21&qid=1', 'amazon_in', 'B0CHX1W1XY'],
    ['https://www.amazon.in/Apple-iPhone-15/dp/B0CHX2F5QT?th=1&psc=1', 'amazon_in', 'B0CHX2F5QT'],
    ['https://www.amazon.in/gp/product/B0CHX2F5QT', 'amazon_in', 'B0CHX2F5QT'],
    ['https://www.flipkart.com/apple-iphone-15/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W', 'flipkart', 'MOBGTAGPTB3VS24W'],
    ['www.myntra.com/tshirts/roadster/x/1364628/buy', 'myntra', '1364628'],
    ['https://www.croma.com/apple-iphone-15/p/270606', 'croma', '270606'],
    ['https://www.tatacliq.com/apple/p-mp000000015678901', 'tata_cliq', 'mp000000015678901'],
    ['https://www.ajio.com/roadster-tshirt/p/461066029_black', 'ajio', '461066029_black'],
    ['https://www.nykaa.com/lakme-lipstick/p/123456', 'nykaa', '123456'],
  ];

  for (const [url, marketplace, id] of cases) {
    test(`resolves ${marketplace} from ${url.slice(0, 48)}`, () => {
      const result = parseProductUrl(url);
      assert.ok(result.ok, `failed: ${JSON.stringify(result)}`);
      assert.equal(result.value.ref.marketplace, marketplace);
      assert.equal(result.value.ref.productId, id);
    });
  }

  test('strips foreign tracking and affiliate tags from the cleaned URL', () => {
    const result = parseProductUrl('https://www.amazon.in/dp/B0CHX1W1XY?tag=rival-21&utm_source=x&pd_rd_w=abc');
    assert.ok(result.ok);
    assert.equal(result.value.cleanedUrl, 'https://www.amazon.in/dp/B0CHX1W1XY');
  });

  test('keeps the Flipkart variant id, which identifies the SKU', () => {
    const result = parseProductUrl('https://www.flipkart.com/x/p/itm1?pid=MOBABC123DEF456&lid=LSTMOBABC123DEF456XYZ');
    assert.ok(result.ok);
    assert.equal(result.value.ref.variantId, 'LSTMOBABC123DEF456XYZ');
    assert.equal(refKey(result.value.ref), 'flipkart:MOBABC123DEF456:LSTMOBABC123DEF456XYZ');
  });

  test('distinguishes the three failure modes', () => {
    assert.equal(parseProductUrl('https://example.com/p/1').ok, false);
    assert.equal((parseProductUrl('https://example.com/p/1') as { error: { kind: string } }).error.kind, 'unsupported_marketplace');
    assert.equal((parseProductUrl('https://www.amazon.in/gp/help/customer') as { error: { kind: string } }).error.kind, 'not_a_product_page');
    assert.equal((parseProductUrl('nonsense') as { error: { kind: string } }).error.kind, 'invalid_url');
  });

  test('rejects non-http schemes', () => {
    assert.equal(parseProductUrl('javascript:alert(1)').ok, false);
    assert.equal(parseProductUrl('file:///etc/passwd').ok, false);
  });

  test('isSupportedUrl accepts marketplace non-product pages', () => {
    assert.equal(isSupportedUrl('https://www.amazon.in/'), true);
    assert.equal(isSupportedUrl('https://example.com/'), false);
  });

  test('extracts a URL from shared chat text', () => {
    assert.equal(
      extractUrlFromText('look at this https://www.flipkart.com/x/p/itm1?pid=ABC deal!'),
      'https://www.flipkart.com/x/p/itm1?pid=ABC',
    );
  });
});

describe('marketplace registry coverage', () => {
  test('every category has at least two marketplaces to compare against', () => {
    // A comparison needs somewhere to compare *to*. A category served by one
    // marketplace can never produce a result, and a mis-tagged registry entry
    // silently removes a shop from a fan-out with no error anywhere.
    const categories = [
      'electronics', 'mobiles', 'computers', 'appliances', 'fashion',
      'beauty', 'grocery', 'home', 'books', 'toys', 'sports',
    ] as const;
    for (const category of categories) {
      const shops = marketplacesForCategory(category);
      assert.ok(shops.length >= 2, `${category} is served by only ${shops.length} marketplace(s)`);
    }
  });

  test('the marketplaces holding fixture data are reachable for their categories', () => {
    // These pairings are what the demo catalog relies on; if a registry edit
    // drops one, the app silently stops finding matches for that category.
    const expected: Array<[string, string]> = [
      ['beauty', 'jiomart'],
      ['beauty', 'nykaa'],
      ['grocery', 'jiomart'],
      ['mobiles', 'croma'],
      ['electronics', 'vijay_sales'],
      ['fashion', 'ajio'],
      ['computers', 'flipkart'],
    ];
    for (const [category, marketplace] of expected) {
      const ids = marketplacesForCategory(category as never).map((m) => m.id);
      assert.ok(ids.includes(marketplace), `${marketplace} is missing from the ${category} fan-out`);
    }
  });
});
