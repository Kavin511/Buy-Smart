import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromMajor, type ProductRef } from '@buy-smart/core';
import { MemoryStore } from './memory.ts';
import { SqliteStore } from './sqlite.ts';
import type { Store } from './types.ts';

const REF: ProductRef = {
  marketplace: 'amazon_in',
  productId: 'B0CHX1W1XY',
  url: 'https://www.amazon.in/dp/B0CHX1W1XY',
};
const KEY = 'amazon_in:B0CHX1W1XY';
const DAY = 86_400_000;
const T0 = 1_700_000_000_000;

/**
 * One suite, both implementations.
 *
 * The in-memory store is not a stub — it is what tests and a credential-free
 * dev server actually run on — so any behavioural divergence from SQLite is a
 * bug that would only show up in production.
 */
const implementations: Array<[string, () => { store: Store; cleanup: () => void }]> = [
  ['MemoryStore', () => ({ store: new MemoryStore(), cleanup: () => {} })],
  ['SqliteStore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'buysmart-'));
    const store = new SqliteStore(join(dir, 'test.db'));
    return { store, cleanup: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
  }],
];

for (const [name, make] of implementations) {
  describe(name, () => {
    test('records price points and reads them back in order', () => {
      const { store, cleanup } = make();
      try {
        store.recordPrice(REF, { at: T0, price: fromMajor(1000, 'INR'), inStock: true });
        store.recordPrice(REF, { at: T0 + DAY, price: fromMajor(900, 'INR'), inStock: true });
        const points = store.priceHistory(KEY);
        assert.equal(points.length, 2);
        assert.equal(points[0]?.price.minor, 100_000);
        assert.equal(points[1]?.price.minor, 90_000);
        assert.equal(points[1]?.inStock, true);
      } finally { cleanup(); }
    });

    test('collapses consecutive identical observations', () => {
      const { store, cleanup } = make();
      try {
        for (let i = 0; i < 5; i += 1) {
          store.recordPrice(REF, { at: T0 + i * 1000, price: fromMajor(1000, 'INR'), inStock: true });
        }
        assert.equal(store.priceHistory(KEY).length, 1, 'five identical prices are one data point');
      } finally { cleanup(); }
    });

    test('records a change back to a previously seen price', () => {
      const { store, cleanup } = make();
      try {
        store.recordPrice(REF, { at: T0, price: fromMajor(1000, 'INR'), inStock: true });
        store.recordPrice(REF, { at: T0 + DAY, price: fromMajor(900, 'INR'), inStock: true });
        store.recordPrice(REF, { at: T0 + 2 * DAY, price: fromMajor(1000, 'INR'), inStock: true });
        assert.equal(store.priceHistory(KEY).length, 3);
      } finally { cleanup(); }
    });

    test('a stock change alone is a data point', () => {
      const { store, cleanup } = make();
      try {
        store.recordPrice(REF, { at: T0, price: fromMajor(1000, 'INR'), inStock: true });
        store.recordPrice(REF, { at: T0 + DAY, price: fromMajor(1000, 'INR'), inStock: false });
        assert.equal(store.priceHistory(KEY).length, 2);
      } finally { cleanup(); }
    });

    test('filters history by timestamp', () => {
      const { store, cleanup } = make();
      try {
        store.recordPrice(REF, { at: T0, price: fromMajor(1000, 'INR'), inStock: true });
        store.recordPrice(REF, { at: T0 + 10 * DAY, price: fromMajor(900, 'INR'), inStock: true });
        assert.equal(store.priceHistory(KEY, T0 + 5 * DAY).length, 1);
      } finally { cleanup(); }
    });

    test('alerts are scoped to their owner', () => {
      const { store, cleanup } = make();
      try {
        const base = {
          ref: REF, refKey: KEY, productTitle: 'iPhone 15',
          targetPrice: fromMajor(60000, 'INR'), createdAt: T0,
        };
        store.createAlert({ id: 'a1', userId: 'alice', ...base });
        store.createAlert({ id: 'b1', userId: 'bob', ...base });

        assert.equal(store.listAlerts('alice').length, 1);
        assert.equal(store.listAlerts('bob').length, 1);
        assert.equal(store.deleteAlert('a1', 'bob'), false, 'bob must not delete alice\'s alert');
        assert.equal(store.deleteAlert('a1', 'alice'), true);
        assert.equal(store.listAlerts('alice').length, 0);
      } finally { cleanup(); }
    });

    test('dueAlerts fires only at or below target, and only when in stock', () => {
      const { store, cleanup } = make();
      try {
        store.createAlert({
          id: 'a1', userId: 'alice', ref: REF, refKey: KEY, productTitle: 'iPhone 15',
          targetPrice: fromMajor(65000, 'INR'), createdAt: T0,
        });

        store.recordPrice(REF, { at: T0, price: fromMajor(70000, 'INR'), inStock: true });
        assert.equal(store.dueAlerts(T0 + DAY).length, 0, 'above target must not fire');

        store.recordPrice(REF, { at: T0 + DAY, price: fromMajor(64000, 'INR'), inStock: false });
        assert.equal(store.dueAlerts(T0 + 2 * DAY).length, 0, 'out of stock must not fire');

        store.recordPrice(REF, { at: T0 + 2 * DAY, price: fromMajor(64000, 'INR'), inStock: true });
        assert.equal(store.dueAlerts(T0 + 3 * DAY).length, 1);
      } finally { cleanup(); }
    });

    test('a notified alert stays quiet for a day', () => {
      const { store, cleanup } = make();
      try {
        store.createAlert({
          id: 'a1', userId: 'alice', ref: REF, refKey: KEY, productTitle: 'iPhone 15',
          targetPrice: fromMajor(65000, 'INR'), createdAt: T0,
        });
        store.recordPrice(REF, { at: T0, price: fromMajor(60000, 'INR'), inStock: true });
        assert.equal(store.dueAlerts(T0).length, 1);

        store.markAlertNotified('a1', T0, fromMajor(60000, 'INR'));
        assert.equal(store.dueAlerts(T0 + 60_000).length, 0, 'must not re-notify minutes later');
        assert.equal(store.dueAlerts(T0 + 2 * DAY).length, 1, 'but may notify again a day later');

        const [alert] = store.listAlerts('alice');
        assert.equal(alert?.lastSeenPrice?.minor, 6_000_000);
      } finally { cleanup(); }
    });

    test('watchedRefs lists each watched product once', () => {
      const { store, cleanup } = make();
      try {
        const base = { ref: REF, refKey: KEY, productTitle: 'x', targetPrice: fromMajor(1, 'INR'), createdAt: T0 };
        store.createAlert({ id: 'a1', userId: 'alice', ...base });
        store.createAlert({ id: 'a2', userId: 'bob', ...base });
        const refs = store.watchedRefs();
        assert.equal(refs.length, 1);
        assert.equal(refs[0]?.productId, 'B0CHX1W1XY');
      } finally { cleanup(); }
    });

    test('clicks round-trip and unknown ids resolve to null', () => {
      const { store, cleanup } = make();
      try {
        store.recordClick({
          clickId: 'c1', refKey: KEY, targetUrl: 'https://example.test/buy',
          network: 'amazon_associates', createdAt: T0, sourceRefKey: 'flipkart:X', surface: 'web',
        });
        const found = store.resolveClick('c1');
        assert.equal(found?.targetUrl, 'https://example.test/buy');
        assert.equal(found?.sourceRefKey, 'flipkart:X');
        assert.equal(found?.surface, 'web');
        assert.equal(store.resolveClick('nope'), null);
      } finally { cleanup(); }
    });

    test('variant ids produce distinct series', () => {
      const { store, cleanup } = make();
      try {
        const withVariant: ProductRef = { ...REF, marketplace: 'flipkart', productId: 'PID1', variantId: 'LID1' };
        const other: ProductRef = { ...withVariant, variantId: 'LID2' };
        store.recordPrice(withVariant, { at: T0, price: fromMajor(100, 'INR'), inStock: true });
        store.recordPrice(other, { at: T0, price: fromMajor(200, 'INR'), inStock: true });
        assert.equal(store.priceHistory('flipkart:PID1:LID1').length, 1);
        assert.equal(store.priceHistory('flipkart:PID1:LID2')[0]?.price.minor, 20_000);
      } finally { cleanup(); }
    });
  });
}

describe('SqliteStore persistence', () => {
  test('price history survives reopening the database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'buysmart-persist-'));
    const path = join(dir, 'test.db');
    try {
      const first = new SqliteStore(path);
      first.recordPrice(REF, { at: T0, price: fromMajor(1000, 'INR'), inStock: true });
      first.close();

      const second = new SqliteStore(path);
      const points = second.priceHistory(KEY);
      assert.equal(points.length, 1);
      assert.equal(points[0]?.price.minor, 100_000);
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('data deletion', () => {
  for (const [name, make] of implementations) {
    test(`${name} erases everything for one install and nothing for another`, () => {
      const { store, cleanup } = make();
      try {
        const base = {
          ref: REF, refKey: KEY, productTitle: 'iPhone 15',
          targetPrice: fromMajor(60000, 'INR'), createdAt: T0,
        };
        store.createAlert({ id: 'a1', userId: 'alice', ...base });
        store.createAlert({ id: 'a2', userId: 'alice', ...base });
        store.createAlert({ id: 'b1', userId: 'bob', ...base });
        store.registerDevice({ token: 'ExponentPushToken[a]', userId: 'alice', platform: 'android', registeredAt: T0, lastSeenAt: T0 });
        store.registerDevice({ token: 'ExponentPushToken[b]', userId: 'bob', platform: 'ios', registeredAt: T0, lastSeenAt: T0 });
        store.recordPrice(REF, { at: T0, price: fromMajor(1000, 'INR'), inStock: true });

        const removed = store.deleteUserData('alice');
        assert.deepEqual(removed, { alerts: 2, devices: 1 });
        assert.equal(store.listAlerts('alice').length, 0);
        assert.equal(store.devicesFor('alice').length, 0);

        assert.equal(store.listAlerts('bob').length, 1, "bob's data must be untouched");
        assert.equal(store.devicesFor('bob').length, 1);
        assert.equal(
          store.priceHistory(KEY).length, 1,
          'price observations are facts about products, not people, and are kept',
        );
      } finally { cleanup(); }
    });

    test(`${name} deleting an unknown install is a no-op`, () => {
      const { store, cleanup } = make();
      try {
        assert.deepEqual(store.deleteUserData('nobody'), { alerts: 0, devices: 0 });
      } finally { cleanup(); }
    });
  }
});

describe('data retention', () => {
  for (const [name, make] of implementations) {
    test(`${name} drops clicks past the retention window and keeps recent ones`, () => {
      const { store, cleanup } = make();
      try {
        const click = (id: string, at: number) => store.recordClick({
          clickId: id, refKey: KEY, targetUrl: 'https://example.test', network: 'n', createdAt: at,
        });
        click('old', T0 - 200 * DAY);
        click('recent', T0 - 10 * DAY);

        const pruned = store.pruneOldData(T0, { clickRetentionDays: 180 });
        assert.equal(pruned.clicks, 1);
        assert.equal(store.resolveClick('old'), null);
        assert.ok(store.resolveClick('recent'), 'a click inside the window must survive');
      } finally { cleanup(); }
    });

    test(`${name} caps a price series at the newest N points`, () => {
      const { store, cleanup } = make();
      try {
        // Alternating prices, so no two consecutive observations collapse.
        for (let i = 0; i < 40; i += 1) {
          store.recordPrice(REF, { at: T0 + i * 1000, price: fromMajor(1000 + (i % 2), 'INR'), inStock: true });
        }
        assert.equal(store.priceHistory(KEY).length, 40);

        const pruned = store.pruneOldData(T0, { maxPointsPerProduct: 10 });
        assert.equal(pruned.pricePoints, 30);
        const kept = store.priceHistory(KEY);
        assert.equal(kept.length, 10);
        // The newest must be the ones retained; a trend needs the recent shape.
        assert.equal(kept.at(-1)?.at, T0 + 39 * 1000);
      } finally { cleanup(); }
    });

    test(`${name} pruning an empty store is a no-op`, () => {
      const { store, cleanup } = make();
      try {
        assert.deepEqual(store.pruneOldData(T0), { clicks: 0, pricePoints: 0 });
      } finally { cleanup(); }
    });
  }
});
