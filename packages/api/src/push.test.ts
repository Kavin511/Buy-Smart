import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createDisabledSender, createExpoPushSender } from './push.ts';
import { silentLogger } from './log.ts';
import type { DeviceToken } from './store/types.ts';

const device = (token: string, platform: DeviceToken['platform'] = 'android'): DeviceToken => ({
  token, platform, userId: 'u1', registeredAt: 0, lastSeenAt: 0,
});

const message = { title: 'Price drop', body: 'Cheaper now', url: 'https://example.test/p' };

function stubFetch(handler: (body: unknown) => Response): typeof globalThis.fetch {
  return ((_url: string, init: RequestInit) =>
    Promise.resolve(handler(JSON.parse(String(init.body))))) as unknown as typeof globalThis.fetch;
}

const ok = (tickets: unknown[]) =>
  new Response(JSON.stringify({ data: tickets }), { status: 200, headers: { 'content-type': 'application/json' } });

describe('push sender without credentials', () => {
  test('reports itself disabled and delivers nothing', async () => {
    const sender = createDisabledSender(silentLogger);
    assert.equal(sender.enabled, false);
    const result = await sender.send([device('ExponentPushToken[abc]')], message);
    assert.deepEqual(result, { sent: 0, failed: 0, invalidTokens: [] });
  });

  test('a missing access token yields the disabled sender, not a broken one', async () => {
    const sender = createExpoPushSender({ logger: silentLogger });
    assert.equal(sender.enabled, false);
  });
});

describe('Expo push sender', () => {
  test('sends one message per device and counts successes', async () => {
    let received: unknown;
    const sender = createExpoPushSender({
      accessToken: 'tok', logger: silentLogger,
      fetch: stubFetch((body) => { received = body; return ok([{ status: 'ok' }, { status: 'ok' }]); }),
    });
    const result = await sender.send(
      [device('ExponentPushToken[a]'), device('ExponentPushToken[b]')],
      message,
    );
    assert.equal(result.sent, 2);
    assert.equal(result.failed, 0);
    const payload = received as Array<{ to: string; title: string; data: { url: string } }>;
    assert.equal(payload.length, 2);
    assert.equal(payload[0]?.title, 'Price drop');
    assert.equal(payload[0]?.data.url, 'https://example.test/p');
  });

  test('drops a token the service says is permanently dead', async () => {
    const sender = createExpoPushSender({
      accessToken: 'tok', logger: silentLogger,
      fetch: stubFetch(() => ok([
        { status: 'ok' },
        { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
      ])),
    });
    const result = await sender.send(
      [device('ExponentPushToken[live]'), device('ExponentPushToken[dead]')],
      message,
    );
    assert.equal(result.sent, 1);
    assert.equal(result.failed, 1);
    assert.deepEqual(result.invalidTokens, ['ExponentPushToken[dead]']);
  });

  test('a transient ticket error is counted but the token is kept', async () => {
    const sender = createExpoPushSender({
      accessToken: 'tok', logger: silentLogger,
      fetch: stubFetch(() => ok([{ status: 'error', message: 'rate limited', details: { error: 'MessageRateExceeded' } }])),
    });
    const result = await sender.send([device('ExponentPushToken[a]')], message);
    assert.equal(result.failed, 1);
    assert.deepEqual(result.invalidTokens, [], 'a rate limit must not discard the device');
  });

  test('batches at the 100-message API limit', async () => {
    const batches: number[] = [];
    const sender = createExpoPushSender({
      accessToken: 'tok', logger: silentLogger,
      fetch: stubFetch((body) => {
        const list = body as unknown[];
        batches.push(list.length);
        return ok(list.map(() => ({ status: 'ok' })));
      }),
    });
    const devices = Array.from({ length: 250 }, (_, i) => device(`ExponentPushToken[${i}]`));
    const result = await sender.send(devices, message);
    assert.deepEqual(batches, [100, 100, 50]);
    assert.equal(result.sent, 250);
  });

  test('skips web registrations and non-Expo tokens without calling the service', async () => {
    let called = false;
    const sender = createExpoPushSender({
      accessToken: 'tok', logger: silentLogger,
      fetch: stubFetch(() => { called = true; return ok([]); }),
    });
    const result = await sender.send(
      [device('ExponentPushToken[x]', 'web'), device('raw-fcm-token', 'android')],
      message,
    );
    assert.equal(called, false, 'nothing deliverable means no request at all');
    assert.equal(result.sent, 0);
  });

  test('an HTTP failure is counted, not thrown', async () => {
    const sender = createExpoPushSender({
      accessToken: 'tok', logger: silentLogger,
      fetch: (() => Promise.resolve(new Response('nope', { status: 503 }))) as unknown as typeof globalThis.fetch,
    });
    const result = await sender.send([device('ExponentPushToken[a]')], message);
    assert.equal(result.failed, 1);
    assert.equal(result.sent, 0);
  });

  test('a network throw is counted, not propagated', async () => {
    const sender = createExpoPushSender({
      accessToken: 'tok', logger: silentLogger,
      fetch: (() => Promise.reject(new Error('offline'))) as unknown as typeof globalThis.fetch,
    });
    const result = await sender.send([device('ExponentPushToken[a]')], message);
    assert.equal(result.failed, 1);
  });
});
