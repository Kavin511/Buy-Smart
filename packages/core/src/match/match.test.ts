import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { matchOffers, rankMatches } from './index.ts';
import { offer } from './testkit.ts';

const iphoneAmazon = offer({
  marketplace: 'amazon_in',
  id: 'B0CHX1W1XY',
  title: 'Apple iPhone 15 (128 GB) - Blue',
  brand: 'Apple',
  category: 'mobiles',
  priceMajor: 71999,
});

describe('same product across marketplaces', () => {
  test('differently-worded titles for one SKU match as exact', () => {
    const flipkart = offer({
      marketplace: 'flipkart',
      id: 'MOBGTAGPTB3VS24W',
      title: 'APPLE iPhone 15 (Blue, 128 GB)',
      brand: 'Apple',
      category: 'mobiles',
      priceMajor: 69999,
    });
    const result = matchOffers(iphoneAmazon, flipkart);
    assert.equal(result.verdict, 'exact');
    assert.ok(result.confidence >= 0.82, `confidence ${result.confidence}`);
  });

  test('a padded marketing title still matches', () => {
    const croma = offer({
      marketplace: 'croma',
      id: '270606',
      title: 'Apple iPhone 15 128GB Blue | Buy Online at Best Price in India | Free Delivery',
      brand: 'Apple',
      category: 'mobiles',
      priceMajor: 72900,
    });
    const result = matchOffers(iphoneAmazon, croma);
    assert.ok(result.verdict === 'exact' || result.verdict === 'likely', result.verdict);
  });

  test('an identical GTIN short-circuits to full confidence', () => {
    const a = offer({
      marketplace: 'amazon_in', id: 'A1', title: 'Some Obscure Widget Mk II',
      priceMajor: 500, identifiers: { gtin: '8901234567890' },
    });
    const b = offer({
      marketplace: 'croma', id: 'C1', title: 'Totally Different Wording Widget',
      priceMajor: 470, identifiers: { gtin: '890-1234-567890' },
    });
    const result = matchOffers(a, b);
    assert.equal(result.verdict, 'exact');
    assert.equal(result.confidence, 1);
  });

  test('model number rescues heavy spelling drift', () => {
    const sonyA = offer({
      marketplace: 'amazon_in', id: 'S1', brand: 'Sony', category: 'electronics',
      title: 'Sony WH-1000XM5 Wireless Noise Cancelling Headphones', priceMajor: 29990,
    });
    const sonyB = offer({
      marketplace: 'vijay_sales', id: 'S2', brand: 'Sony', category: 'electronics',
      title: 'Sony Wh1000XM5 Over-Ear Bluetooth Headphone Black', priceMajor: 27499,
    });
    const result = matchOffers(sonyA, sonyB);
    assert.ok(result.verdict !== 'different', `got ${result.verdict}`);
    assert.ok(result.reasons.some((r) => r.includes('Model number matches')), result.reasons.join('; '));
  });
});

describe('hard vetoes', () => {
  test('a different storage size is a different product', () => {
    const bigger = offer({
      marketplace: 'flipkart', id: 'F2', title: 'APPLE iPhone 15 (Blue, 256 GB)',
      brand: 'Apple', category: 'mobiles', priceMajor: 79999,
    });
    const result = matchOffers(iphoneAmazon, bigger);
    assert.equal(result.verdict, 'different');
    assert.ok(result.reasons[0]?.includes('storage'), result.reasons[0]);
  });

  test('a different brand is a different product even with a similar title', () => {
    const other = offer({
      marketplace: 'flipkart', id: 'F3', title: 'SAMSUNG Galaxy 15 (Blue, 128 GB)',
      brand: 'Samsung', category: 'mobiles', priceMajor: 71999,
    });
    assert.equal(matchOffers(iphoneAmazon, other).verdict, 'different');
  });

  test('an accessory priced at a fraction of the product is rejected', () => {
    const cover = offer({
      marketplace: 'flipkart', id: 'F4',
      title: 'Apple iPhone 15 Silicone Case Cover Blue', brand: 'Apple',
      category: 'mobiles', priceMajor: 499,
    });
    const result = matchOffers(iphoneAmazon, cover);
    assert.equal(result.verdict, 'different');
    assert.ok(result.reasons.some((r) => r.includes('implausibly low')), result.reasons.join('; '));
  });

  test('a smaller grocery pack is a different product', () => {
    const oneKg = offer({ marketplace: 'jiomart', id: 'J1', title: 'Tata Salt 1 kg', brand: 'Tata', category: 'grocery', priceMajor: 28 });
    const halfKg = offer({ marketplace: 'flipkart', id: 'F5', title: 'Tata Salt 500 g', brand: 'Tata', category: 'grocery', priceMajor: 16 });
    const result = matchOffers(oneKg, halfKg);
    assert.equal(result.verdict, 'different');
    assert.ok(result.reasons[0]?.includes('net weight'), result.reasons[0]);
  });

  test('a different pack count is a different product', () => {
    const one = offer({ marketplace: 'nykaa', id: 'N1', title: 'Dove Shampoo 650 ml', brand: 'Dove', category: 'beauty', priceMajor: 649 });
    const two = offer({ marketplace: 'amazon_in', id: 'A9', title: 'Dove Shampoo 650 ml Pack of 2', brand: 'Dove', category: 'beauty', priceMajor: 1199 });
    assert.equal(matchOffers(one, two).verdict, 'different');
  });
});

describe('variants', () => {
  test('another colour is flagged as a variant, not hidden and not passed off as exact', () => {
    const black = offer({
      marketplace: 'croma', id: 'C9', title: 'Apple iPhone 15 128GB Black',
      brand: 'Apple', category: 'mobiles', priceMajor: 70490,
    });
    const result = matchOffers(iphoneAmazon, black);
    assert.equal(result.verdict, 'variant');
    assert.ok(result.reasons.some((r) => r.toLowerCase().includes('color')), result.reasons.join('; '));
  });

  test('another apparel size is a variant', () => {
    const large = offer({ marketplace: 'myntra', id: 'M1', title: 'Roadster Men Blue Solid T-Shirt, Size: L', brand: 'Roadster', category: 'fashion', priceMajor: 799 });
    const medium = offer({ marketplace: 'ajio', id: 'AJ1', title: 'Roadster Men Blue Solid T-Shirt, Size: M', brand: 'Roadster', category: 'fashion', priceMajor: 699 });
    assert.equal(matchOffers(large, medium).verdict, 'variant');
  });
});

describe('rankMatches', () => {
  test('drops non-matches, excludes the source itself, and puts exact above variant', () => {
    const candidates = [
      offer({ marketplace: 'amazon_in', id: 'B0CHX1W1XY', title: 'Apple iPhone 15 (128 GB) - Blue', brand: 'Apple', category: 'mobiles', priceMajor: 71999 }),
      offer({ marketplace: 'croma', id: 'C9', title: 'Apple iPhone 15 128GB Black', brand: 'Apple', category: 'mobiles', priceMajor: 70490 }),
      offer({ marketplace: 'flipkart', id: 'F1', title: 'APPLE iPhone 15 (Blue, 128 GB)', brand: 'Apple', category: 'mobiles', priceMajor: 69999 }),
      offer({ marketplace: 'flipkart', id: 'F4', title: 'Apple iPhone 15 Silicone Case Blue', brand: 'Apple', category: 'mobiles', priceMajor: 499 }),
      offer({ marketplace: 'flipkart', id: 'F2', title: 'APPLE iPhone 15 (Blue, 256 GB)', brand: 'Apple', category: 'mobiles', priceMajor: 79999 }),
    ];
    const ranked = rankMatches(iphoneAmazon, candidates);
    assert.deepEqual(ranked.map((r) => r.offer.ref.productId), ['F1', 'C9']);
    assert.equal(ranked[0]?.verdict, 'exact');
    assert.equal(ranked[1]?.verdict, 'variant');
  });
});
