import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isMeaningfulDrop, landedPrice, priceStats, priceVerdict } from './index.ts';
import { fromMajor, toMajor } from '../util/money.ts';
import { offer } from '../match/testkit.ts';
import type { Offer, PricePoint } from '../types.ts';

const DAY = 86_400_000;
const NOW = 1_700_000_000_000;

describe('landedPrice', () => {
  test('adds delivery and subtracts only unconditional discounts', () => {
    const base = offer({ marketplace: 'croma', id: 'C1', title: 'Widget', priceMajor: 1000, deliveryFeeMajor: 99 });
    const withOffers: Offer = {
      ...base,
      discounts: [
        { kind: 'coupon', label: 'Auto coupon', amount: fromMajor(50, 'INR'), conditional: false },
        { kind: 'bank_offer', label: 'HDFC Card', amount: fromMajor(200, 'INR'), conditional: true },
      ],
    };
    const result = landedPrice(withOffers);
    assert.equal(toMajor(result.landed), 1049);
    assert.equal(toMajor(result.bestCase), 849);
    assert.ok(result.notes.some((n) => n.includes('HDFC')), result.notes.join('|'));
  });

  test('a cheaper headline price can lose on landed price', () => {
    const cheapWithShipping = offer({ marketplace: 'a', id: '1', title: 'X', priceMajor: 900, deliveryFeeMajor: 149 });
    const dearerFreeShip = offer({ marketplace: 'b', id: '2', title: 'X', priceMajor: 1000 });
    assert.ok(landedPrice(cheapWithShipping).landed.minor > landedPrice(dearerFreeShip).landed.minor);
  });

  test('discounts never push the landed price below zero', () => {
    const base = offer({ marketplace: 'a', id: '1', title: 'X', priceMajor: 100 });
    const absurd: Offer = {
      ...base,
      discounts: [{ kind: 'cashback', label: 'Glitch', amount: fromMajor(500, 'INR'), conditional: false }],
    };
    assert.equal(landedPrice(absurd).landed.minor, 0);
  });
});

describe('priceStats', () => {
  const points = (majors: number[]): PricePoint[] =>
    majors.map((m, i) => ({ at: NOW - (majors.length - 1 - i) * DAY, price: fromMajor(m, 'INR'), inStock: true }));

  test('returns null with no history', () => {
    assert.equal(priceStats([], 90, NOW), null);
  });

  test('identifies an all-time low', () => {
    const stats = priceStats(points([1200, 1100, 1300, 1000]), 90, NOW);
    assert.ok(stats);
    assert.equal(stats.isAllTimeLow, true);
    assert.equal(toMajor(stats.min), 1000);
    assert.equal(toMajor(stats.max), 1300);
    assert.equal(priceVerdict(stats).tone, 'good');
  });

  test('flags a price near its ceiling', () => {
    const stats = priceStats(points([1000, 1100, 1050, 1300]), 90, NOW);
    assert.ok(stats);
    assert.equal(stats.percentile, 1);
    assert.equal(priceVerdict(stats).tone, 'bad');
  });

  test('ignores samples older than the window but never returns nothing', () => {
    const old: PricePoint[] = [{ at: NOW - 400 * DAY, price: fromMajor(500, 'INR'), inStock: true }];
    const stats = priceStats(old, 90, NOW);
    assert.ok(stats);
    assert.equal(stats.sampleCount, 1);
    assert.equal(toMajor(stats.current), 500);
  });
});

describe('isMeaningfulDrop', () => {
  test('ignores jitter and catches real drops', () => {
    assert.equal(isMeaningfulDrop(fromMajor(1000, 'INR'), fromMajor(995, 'INR')), false);
    assert.equal(isMeaningfulDrop(fromMajor(1000, 'INR'), fromMajor(900, 'INR')), true);
    assert.equal(isMeaningfulDrop(fromMajor(1000, 'INR'), fromMajor(1100, 'INR')), false);
  });
});
