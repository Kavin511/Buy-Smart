import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildComparison } from './compare.ts';
import { buildRegistry } from './affiliate/index.ts';
import { offer } from './match/testkit.ts';
import { toMajor } from './util/money.ts';
import type { Offer } from './types.ts';

const source = offer({
  marketplace: 'amazon_in', id: 'B0CHX1W1XY', brand: 'Apple', category: 'mobiles',
  title: 'Apple iPhone 15 (128 GB) - Blue', priceMajor: 71999,
});

const affiliates = buildRegistry({ AMAZON_ASSOCIATES_TAG: 'buysmart-21', FLIPKART_AFFILIATE_ID: 'bs', CUELINKS_CID: '99' });
const opts = { affiliates, clickIdFactory: () => 'testclick', now: 1_700_000_000_000 };

describe('buildComparison', () => {
  test('ranks by landed price and reports honest savings', () => {
    const candidates: Offer[] = [
      offer({ marketplace: 'flipkart', id: 'F1', brand: 'Apple', category: 'mobiles', title: 'APPLE iPhone 15 (Blue, 128 GB)', priceMajor: 69999 }),
      offer({ marketplace: 'croma', id: 'C1', brand: 'Apple', category: 'mobiles', title: 'Apple iPhone 15 128GB Blue', priceMajor: 68999, deliveryFeeMajor: 199 }),
    ];
    const result = buildComparison(source, candidates, opts);
    assert.equal(result.matches.length, 2);
    // Croma is cheaper on the sticker (68,999 + 199 = 69,198) so it still wins,
    // but the delivery fee must be in the number we report.
    assert.equal(toMajor(result.matches[0]!.landedPrice), 69198);
    assert.equal(result.best?.offer.ref.marketplace, 'croma');
    assert.equal(toMajor(result.savings), 71999 - 69198);
  });

  test('delivery fees can reverse the ranking', () => {
    const candidates: Offer[] = [
      offer({ marketplace: 'flipkart', id: 'F1', brand: 'Apple', category: 'mobiles', title: 'APPLE iPhone 15 (Blue, 128 GB)', priceMajor: 69999 }),
      offer({ marketplace: 'croma', id: 'C1', brand: 'Apple', category: 'mobiles', title: 'Apple iPhone 15 128GB Blue', priceMajor: 69900, deliveryFeeMajor: 499 }),
    ];
    const result = buildComparison(source, candidates, opts);
    assert.equal(result.matches[0]?.offer.ref.marketplace, 'flipkart');
  });

  test('a cheaper variant is listed but never used for the savings headline', () => {
    const candidates: Offer[] = [
      offer({ marketplace: 'croma', id: 'C9', brand: 'Apple', category: 'mobiles', title: 'Apple iPhone 15 128GB Black', priceMajor: 64999 }),
    ];
    const result = buildComparison(source, candidates, opts);
    assert.equal(result.matches.length, 1);
    assert.equal(result.matches[0]?.verdict, 'variant');
    assert.equal(result.best, undefined);
    assert.equal(result.savings.minor, 0, 'a different colour must not be sold as a saving');
  });

  test('same-product matches are listed above variants, whatever the price', () => {
    const candidates: Offer[] = [
      offer({ marketplace: 'croma', id: 'C9', brand: 'Apple', category: 'mobiles', title: 'Apple iPhone 15 128GB Black', priceMajor: 64999 }),
      offer({ marketplace: 'flipkart', id: 'F1', brand: 'Apple', category: 'mobiles', title: 'APPLE iPhone 15 (Blue, 128 GB)', priceMajor: 69999 }),
    ];
    const result = buildComparison(source, candidates, opts);
    // The Black one is ₹5,000 cheaper, but it is not the product asked for, so
    // it must not head the list where it reads as the recommendation.
    assert.equal(result.matches[0]?.verdict, 'exact');
    assert.equal(result.matches[0]?.offer.ref.marketplace, 'flipkart');
    assert.equal(result.matches[1]?.verdict, 'variant');
  });

  test('out-of-stock offers sink below buyable ones and cannot be "best"', () => {
    const candidates: Offer[] = [
      offer({ marketplace: 'croma', id: 'C1', brand: 'Apple', category: 'mobiles', title: 'Apple iPhone 15 128GB Blue', priceMajor: 60999, inStock: false }),
      offer({ marketplace: 'flipkart', id: 'F1', brand: 'Apple', category: 'mobiles', title: 'APPLE iPhone 15 (Blue, 128 GB)', priceMajor: 69999 }),
    ];
    const result = buildComparison(source, candidates, opts);
    assert.equal(result.matches[0]?.offer.ref.marketplace, 'flipkart');
    assert.equal(result.best?.offer.ref.marketplace, 'flipkart');
  });

  test('reports zero savings when nothing is cheaper', () => {
    const candidates: Offer[] = [
      offer({ marketplace: 'flipkart', id: 'F1', brand: 'Apple', category: 'mobiles', title: 'APPLE iPhone 15 (Blue, 128 GB)', priceMajor: 74999 }),
    ];
    const result = buildComparison(source, candidates, opts);
    assert.equal(result.best, undefined);
    assert.equal(result.savings.minor, 0);
    assert.equal(result.matches[0]?.cheaper, false);
    assert.ok(result.matches[0]!.deltaVsSource.minor > 0);
  });

  test('attaches affiliate links per marketplace network', () => {
    const candidates: Offer[] = [
      offer({ marketplace: 'flipkart', id: 'F1', brand: 'Apple', category: 'mobiles', title: 'APPLE iPhone 15 (Blue, 128 GB)', priceMajor: 69999 }),
    ];
    const result = buildComparison(source, candidates, opts);
    const link = result.matches[0]!.affiliate;
    assert.equal(link.network, 'flipkart_affiliate');
    assert.equal(link.unmonetised, false);
    assert.ok(link.url.includes('affid=bs'), link.url);
  });

  test('surfaces marketplaces that failed so the UI can say the list is partial', () => {
    const result = buildComparison(source, [], { ...opts, incompleteMarketplaces: ['myntra'] });
    assert.deepEqual(result.incompleteMarketplaces, ['myntra']);
  });
});
