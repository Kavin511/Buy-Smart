import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from './config.ts';
import { silentLogger } from './log.ts';
import { MemoryStore } from './store/memory.ts';
import { ComparisonService } from './service.ts';

const fixtureConfig = () =>
  loadConfig({ PROVIDER_MODE: 'fixture' } as NodeJS.ProcessEnv);

describe('ComparisonService short-link expansion', () => {
  test('compares an amzn.in short link by expanding it to the full product URL', async () => {
    let expandedInput: string | undefined;
    const service = new ComparisonService({
      config: fixtureConfig(),
      store: new MemoryStore(),
      logger: silentLogger,
      expandShortLink: async (url) => {
        expandedInput = url;
        return 'https://www.amazon.in/dp/B0CHX1W1XY';
      },
    });

    const result = await service.compare('https://amzn.in/d/0f4r72E3');
    assert.ok(result.ok, 'short link should resolve to a comparison');
    assert.equal(expandedInput, 'https://amzn.in/d/0f4r72E3');
    assert.match(result.value.comparison.source.title, /iPhone 15/);
  });

  test('does not attempt to expand a normal, already-supported URL', async () => {
    let called = false;
    const service = new ComparisonService({
      config: fixtureConfig(),
      store: new MemoryStore(),
      logger: silentLogger,
      expandShortLink: async (url) => {
        called = true;
        return url;
      },
    });

    const result = await service.compare('https://www.amazon.in/dp/B0CHX1W1XY');
    assert.ok(result.ok);
    assert.equal(called, false, 'a fully-qualified marketplace URL must not be expanded');
  });

  test('reports unsupported_marketplace when a short link cannot be expanded', async () => {
    const service = new ComparisonService({
      config: fixtureConfig(),
      store: new MemoryStore(),
      logger: silentLogger,
      expandShortLink: async () => null,
    });

    const result = await service.compare('https://amzn.in/d/0f4r72E3');
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'unsupported_marketplace');
  });
});
