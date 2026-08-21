import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createProviderRegistry } from './registry.ts';
import type { ProviderContext } from './types.ts';
import { buildComparison, searchQueryForOffer, toMajor } from '@buy-smart/core';

const logs: string[] = [];
const ctx: ProviderContext = {
  fetch: (() => { throw new Error('network must not be touched in fixture mode'); }) as unknown as typeof fetch,
  now: () => 1_700_000_000_000,
  credentials: {},
  log: (event) => { logs.push(event); },
};

describe('ProviderRegistry mode selection', () => {
  test('defaults to fixture mode when nothing is configured', () => {
    assert.equal(createProviderRegistry({ credentials: {} }).mode, 'fixture');
  });

  test('goes live once an official API is configured', () => {
    const registry = createProviderRegistry({
      credentials: { FLIPKART_AFFILIATE_ID: 'x', FLIPKART_AFFILIATE_TOKEN: 'y' },
    });
    assert.equal(registry.mode, 'live');
    assert.equal(registry.get('flipkart')?.capabilities.source, 'api');
  });

  test('live mode without page reads still serves other marketplaces from fixtures', () => {
    const registry = createProviderRegistry({
      credentials: { FLIPKART_AFFILIATE_ID: 'x', FLIPKART_AFFILIATE_TOKEN: 'y' },
    });
    assert.equal(registry.get('croma')?.capabilities.source, 'fixture');
  });

  test('page reads are opt-in, never implicit', () => {
    const off = createProviderRegistry({ credentials: {} });
    assert.equal(off.get('croma')?.capabilities.source, 'fixture');
    const on = createProviderRegistry({ credentials: {}, allowPageReads: true });
    assert.equal(on.get('croma')?.capabilities.source, 'structured_data');
  });
});

describe('end-to-end comparison over the fixture catalog', () => {
  const registry = createProviderRegistry({ credentials: {}, mode: 'fixture' });

  test('finds the iPhone across marketplaces and picks the cheapest landed price', async () => {
    const source = await registry.lookup(
      { marketplace: 'amazon_in', productId: 'B0CHX1W1XY', url: 'https://www.amazon.in/dp/B0CHX1W1XY' },
      ctx,
    );
    assert.ok(source, 'source offer should resolve');
    assert.equal(toMajor(source.price), 71999);

    const { offers, failed } = await registry.searchAll(
      { text: searchQueryForOffer(source), category: source.category, limit: 10 },
      ctx,
    );
    assert.equal(failed.length, 0);
    assert.ok(offers.length >= 4, `expected several candidates, got ${offers.length}`);

    const comparison = buildComparison(source, offers, { now: 1_700_000_000_000 });
    const ids = comparison.matches.map((m) => `${m.offer.ref.marketplace}:${m.verdict}`);

    // The 256 GB Tata CLiQ listing and the ₹799 case must both be excluded.
    assert.ok(!ids.some((id) => id.startsWith('tata_cliq')), ids.join(', '));
    assert.equal(comparison.matches.some((m) => toMajor(m.landedPrice) === 799), false);

    // Croma at 68,999 + 199 delivery = 69,198 beats Flipkart's 69,999.
    assert.equal(comparison.best?.offer.ref.marketplace, 'croma');
    assert.equal(toMajor(comparison.best!.landedPrice), 69198);
    assert.equal(toMajor(comparison.savings), 2801);
  });

  test('an out-of-stock cheaper listing never becomes the recommendation', async () => {
    const source = await registry.lookup(
      { marketplace: 'amazon_in', productId: 'B0CHX1W1XY', url: 'x' }, ctx,
    );
    const { offers } = await registry.searchAll({ text: searchQueryForOffer(source!), category: 'mobiles', limit: 10 }, ctx);
    const comparison = buildComparison(source!, offers, {});
    const vijay = comparison.matches.find((m) => m.offer.ref.marketplace === 'vijay_sales');
    assert.ok(vijay, 'the out-of-stock listing should still be shown');
    assert.equal(vijay.offer.availability.inStock, false);
    assert.notEqual(comparison.best?.offer.ref.marketplace, 'vijay_sales');
  });

  test('a grocery pack-size difference is excluded from the comparison', async () => {
    const source = await registry.lookup({ marketplace: 'jiomart', productId: '590003344', url: 'x' }, ctx);
    assert.ok(source);
    const { offers } = await registry.searchAll({ text: searchQueryForOffer(source), category: 'grocery', limit: 10 }, ctx);
    const comparison = buildComparison(source, offers, {});
    assert.equal(
      comparison.matches.some((m) => m.offer.ref.productId === 'GROGZ8HYRSALT001'),
      false,
      '500 g must not be compared against 1 kg',
    );
  });

  test('the headphone model number survives Croma\'s different spelling', async () => {
    const source = await registry.lookup({ marketplace: 'amazon_in', productId: 'B0BXQ1FQ8H', url: 'x' }, ctx);
    assert.ok(source);
    const { offers } = await registry.searchAll({ text: searchQueryForOffer(source), category: 'electronics', limit: 10 }, ctx);
    const comparison = buildComparison(source, offers, {});
    const croma = comparison.matches.find((m) => m.offer.ref.marketplace === 'croma');
    assert.ok(croma, `Croma's "Wh1000XM5" should still match; got ${comparison.matches.map((m) => m.offer.ref.marketplace).join(',')}`);
    // The XM4 is a different product and must not appear.
    assert.equal(comparison.matches.some((m) => m.offer.ref.productId === 'B09XS7JWHH'), false);
  });

  test('a failing provider is reported rather than silently dropped', async () => {
    const registry2 = createProviderRegistry({ credentials: {}, mode: 'fixture' });
    const broken = registry2.get('croma');
    assert.ok(broken);
    broken.search = async () => { throw new Error('boom'); };
    const { failed } = await registry2.searchAll({ text: 'apple iphone 15 128gb', category: 'mobiles' }, ctx);
    assert.deepEqual(failed, ['croma']);
  });
});
