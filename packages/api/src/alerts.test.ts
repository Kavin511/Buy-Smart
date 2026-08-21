import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { ProductRef } from '@buy-smart/core';
import { ComparisonService } from './service.ts';
import { loadConfig } from './config.ts';
import { silentLogger } from './log.ts';
import { MemoryStore } from './store/memory.ts';
import type { PushMessage, PushSender } from './push.ts';
import type { DeviceToken } from './store/types.ts';

const REF: ProductRef = {
  marketplace: 'amazon_in', productId: 'B0CHX1W1XY', url: 'https://www.amazon.in/dp/B0CHX1W1XY',
};
const T0 = 1_700_000_000_000;

function recordingSender(overrides: Partial<PushResultShape> = {}) {
  const calls: Array<{ devices: readonly DeviceToken[]; message: PushMessage }> = [];
  const sender: PushSender = {
    enabled: true,
    async send(devices, message) {
      calls.push({ devices, message });
      return { sent: overrides.sent ?? devices.length, failed: 0, invalidTokens: overrides.invalidTokens ?? [] };
    },
  };
  return { sender, calls };
}
interface PushResultShape { sent?: number; invalidTokens?: string[] }

function makeService(store: MemoryStore, push: PushSender, now = () => T0) {
  return new ComparisonService({
    config: { ...loadConfig({ PROVIDER_MODE: 'fixture' } as NodeJS.ProcessEnv), logLevel: 'error' },
    store, logger: silentLogger, now, push,
  });
}

/**
 * Watch the fixture iPhone with a target above its real price.
 *
 * Deliberately no seeded price: `runAlertSweep` refreshes every watched product
 * first, so a hand-seeded price is overwritten by the live one. Setting the
 * target above the fixture's ₹71,999 exercises the real path — sweep refreshes,
 * price is under target, notification goes out.
 */
function watch(_store: MemoryStore, service: ComparisonService) {
  service.createAlert({ userId: 'alice', ref: REF, productTitle: 'Apple iPhone 15', targetPriceMajor: 75000 });
}

describe('alert sweep delivery', () => {
  test('notifies every registered device for the watching user', async () => {
    const store = new MemoryStore();
    const { sender, calls } = recordingSender();
    const service = makeService(store, sender);
    watch(store, service);
    service.registerDevice('alice', 'ExponentPushToken[phone]', 'android');
    service.registerDevice('alice', 'ExponentPushToken[tablet]', 'android');
    service.registerDevice('bob', 'ExponentPushToken[other]', 'android');

    const due = await service.runAlertSweep();
    assert.equal(due.length, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.devices.length, 2, "bob's device must not be notified");
    assert.match(calls[0]!.message.body, /Apple iPhone 15/);
    assert.match(calls[0]!.message.title, /₹71,999/);
    assert.equal(calls[0]?.message.url, REF.url);
  });

  test('a delivered notification is not repeated on the next sweep', async () => {
    const store = new MemoryStore();
    const { sender, calls } = recordingSender();
    const service = makeService(store, sender);
    watch(store, service);
    service.registerDevice('alice', 'ExponentPushToken[phone]', 'android');

    await service.runAlertSweep();
    await service.runAlertSweep();
    assert.equal(calls.length, 1, 'the one-per-day rule must hold across sweeps');
  });

  test('a dead token is removed so it is not retried forever', async () => {
    const store = new MemoryStore();
    const { sender } = recordingSender({ sent: 0, invalidTokens: ['ExponentPushToken[dead]'] });
    const service = makeService(store, sender);
    watch(store, service);
    service.registerDevice('alice', 'ExponentPushToken[dead]', 'android');

    await service.runAlertSweep();
    assert.deepEqual(store.devicesFor('alice'), []);
  });

  test('a push outage does not consume the alert; it retries next sweep', async () => {
    const store = new MemoryStore();
    // enabled, but delivering nothing — an outage rather than a dead token.
    const failing: PushSender = {
      enabled: true,
      async send() { return { sent: 0, failed: 1, invalidTokens: [] }; },
    };
    const service = makeService(store, failing);
    watch(store, service);
    service.registerDevice('alice', 'ExponentPushToken[phone]', 'android');

    assert.equal((await service.runAlertSweep()).length, 1);
    assert.equal(
      (await service.runAlertSweep()).length, 1,
      'an undelivered alert must stay due rather than being silently marked notified',
    );
  });

  test('with push disabled the alert is still marked, so it does not pile up', async () => {
    const store = new MemoryStore();
    const disabled: PushSender = {
      enabled: false,
      async send() { return { sent: 0, failed: 0, invalidTokens: [] }; },
    };
    const service = makeService(store, disabled);
    watch(store, service);

    assert.equal((await service.runAlertSweep()).length, 1);
    assert.equal((await service.runAlertSweep()).length, 0);
  });

  test('pushEnabled reflects the sender, so clients can be honest', () => {
    const store = new MemoryStore();
    assert.equal(makeService(store, recordingSender().sender).pushEnabled, true);
    assert.equal(
      makeService(store, { enabled: false, async send() { return { sent: 0, failed: 0, invalidTokens: [] }; } }).pushEnabled,
      false,
    );
  });

  test('registerDevice reports whether delivery is actually possible', () => {
    const store = new MemoryStore();
    const service = makeService(store, recordingSender().sender);
    assert.equal(service.registerDevice('alice', 'ExponentPushToken[a]', 'ios').deliveryEnabled, true);
    assert.equal(store.devicesFor('alice').length, 1);
  });

  test('re-registering the same token does not duplicate the device', () => {
    const store = new MemoryStore();
    const service = makeService(store, recordingSender().sender);
    service.registerDevice('alice', 'ExponentPushToken[a]', 'ios');
    service.registerDevice('alice', 'ExponentPushToken[a]', 'ios');
    assert.equal(store.devicesFor('alice').length, 1);
  });
});
