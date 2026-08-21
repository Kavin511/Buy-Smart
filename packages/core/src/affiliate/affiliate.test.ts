import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildAffiliateLink, buildRegistry } from './index.ts';

describe('buildAffiliateLink', () => {
  const registry = buildRegistry({
    AMAZON_ASSOCIATES_TAG: 'buysmart-21',
    FLIPKART_AFFILIATE_ID: 'buysmart',
    CUELINKS_CID: '12345',
  });

  test('appends Amazon credentials and our click id', () => {
    const link = buildAffiliateLink('https://www.amazon.in/dp/B0CHX1W1XY', registry['amazon_associates'], 'click123');
    const url = new URL(link.url);
    assert.equal(url.searchParams.get('tag'), 'buysmart-21');
    assert.equal(url.searchParams.get('ascsubtag'), 'click123');
    assert.equal(link.unmonetised, false);
  });

  test('replaces a foreign affiliate tag rather than stacking ours after it', () => {
    const link = buildAffiliateLink('https://www.amazon.in/dp/B0X?tag=someoneelse-21', registry['amazon_associates'], 'c1');
    assert.deepEqual(new URL(link.url).searchParams.getAll('tag'), ['buysmart-21']);
  });

  test('wraps a deeplink network and URL-encodes the target', () => {
    const link = buildAffiliateLink('https://www.myntra.com/1364628/buy', registry['myntra_affiliate'], 'c2');
    assert.ok(link.url.startsWith('https://linksredirect.com/?cid=12345'), link.url);
    assert.ok(link.url.includes(encodeURIComponent('https://www.myntra.com/1364628/buy')));
    assert.ok(link.url.includes('subid=c2'));
  });

  test('falls back to the plain URL when no program is configured', () => {
    const empty = buildRegistry({});
    const link = buildAffiliateLink('https://www.amazon.in/dp/B0X', empty['amazon_associates'], 'c3');
    assert.equal(link.url, 'https://www.amazon.in/dp/B0X');
    assert.equal(link.unmonetised, true);
  });

  test('a malformed target degrades to unmonetised instead of throwing', () => {
    const link = buildAffiliateLink('not a url', registry['amazon_associates'], 'c4');
    assert.equal(link.unmonetised, true);
    assert.equal(link.url, 'not a url');
  });
});
