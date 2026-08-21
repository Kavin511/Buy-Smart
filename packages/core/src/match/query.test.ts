import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isPlausibleCandidate, searchQueryForOffer } from './query.ts';
import { offer } from './testkit.ts';

describe('searchQueryForOffer', () => {
  test('reduces a padded title to brand plus model number', () => {
    const source = offer({
      marketplace: 'amazon_in', id: 'A1', brand: 'Sony', category: 'electronics',
      title: 'Sony WH-1000XM5 Wireless Noise Cancelling Headphones, 30 Hours Battery, Multipoint',
      priceMajor: 29990,
    });
    assert.equal(searchQueryForOffer(source), 'Sony wh-1000xm5');
  });

  test('keeps a short generation number — "15" separates the product from an iPhone 14', () => {
    const make = (title: string) =>
      searchQueryForOffer(
        offer({ marketplace: 'amazon_in', id: 'A', brand: 'Apple', category: 'mobiles', title, priceMajor: 71999 }),
      );
    const fifteen = make('Apple iPhone 15 (128 GB) - Blue');
    const fourteen = make('Apple iPhone 14 (128 GB) - Blue');
    assert.ok(fifteen.includes('15'), `generation number dropped: ${fifteen}`);
    assert.notEqual(fifteen, fourteen, 'two generations must not distil to the same query');
  });

  test('puts the product words before the spec values, as a shopper would type it', () => {
    const query = searchQueryForOffer(
      offer({
        marketplace: 'amazon_in', id: 'A', brand: 'Apple', category: 'mobiles',
        title: 'Apple iPhone 15 (128 GB) - Blue', priceMajor: 71999,
      }),
    );
    assert.ok(query.indexOf('iphone') < query.indexOf('128gb'), query);
  });

  test('keeps the spec that distinguishes a SKU when there is no model number', () => {
    const source = offer({
      marketplace: 'amazon_in', id: 'A2', brand: 'Apple', category: 'mobiles',
      title: 'Apple iPhone 15 (128 GB) - Blue', priceMajor: 71999,
    });
    const query = searchQueryForOffer(source);
    assert.ok(query.toLowerCase().includes('apple'), query);
    assert.ok(query.includes('128gb'), query);
  });

  test('falls back to distinctive words for a title with neither', () => {
    const source = offer({ marketplace: 'a', id: '1', brand: 'Tata', category: 'grocery', title: 'Tata Salt Iodised', priceMajor: 28 });
    const query = searchQueryForOffer(source);
    assert.ok(query.split(' ').length >= 2, query);
  });
});

describe('isPlausibleCandidate', () => {
  test('accepts a shared model number across separator drift', () => {
    assert.equal(
      isPlausibleCandidate('Sony WH-1000XM5 Headphones', 'Sony Wh1000XM5 Over-Ear Bluetooth Headphone with Mic'),
      true,
    );
  });

  test('accepts a differently-worded title for the same product', () => {
    assert.equal(isPlausibleCandidate('Apple iPhone 15 128 GB Blue', 'APPLE iPhone 15 (Blue, 128 GB)'), true);
  });

  test('rejects an unrelated product', () => {
    assert.equal(isPlausibleCandidate('Apple iPhone 15 128 GB Blue', 'Tata Salt Iodised 1 kg'), false);
  });

  test('lets near-misses through — precision is the matcher\'s job, not recall\'s', () => {
    // The XM4 is a different product, but the recall gate must still surface it
    // so the matching engine gets to make that call explicitly.
    assert.equal(isPlausibleCandidate('Sony WH-1000XM5 Headphones', 'Sony WH-1000XM4 Wireless Headphones'), true);
  });

  test('handles empty input without throwing', () => {
    assert.equal(isPlausibleCandidate('', 'anything'), false);
    assert.equal(isPlausibleCandidate('anything', ''), false);
  });
});
