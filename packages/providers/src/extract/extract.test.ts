import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { extractOfferFromHtml, inferCategory } from './product.ts';
import { findProductNode, parseJsonLd, parseMetaTags } from './jsonld.ts';
import { toMajor } from '@buy-smart/core';
import type { ProductRef } from '@buy-smart/core';

const ref: ProductRef = { marketplace: 'croma', productId: '270606', url: 'https://www.croma.com/p/270606' };
const base = { ref, currency: 'INR' as const, now: 1_700_000_000_000 };

const SINGLE_OFFER =
  '{"@type":"Offer","price":"68999.00","priceCurrency":"INR",' +
  '"availability":"https://schema.org/InStock",' +
  '"seller":{"@type":"Organization","name":"Croma Retail"}}';

/** Build a product page whose `offers` block the test can swap out wholesale. */
function page(offersJson: string = SINGLE_OFFER): string {
  return `<!doctype html><html><head>
<title>Apple iPhone 15 128GB Blue | Croma</title>
<meta property="og:image" content="https://cdn.example/iphone.jpg">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Product",
 "name":"Apple iPhone 15 (128 GB) - Blue","brand":{"@type":"Brand","name":"Apple"},
 "image":["https://cdn.example/iphone-1.jpg"],"gtin13":"0195949038655","mpn":"MTP43HN/A",
 "aggregateRating":{"@type":"AggregateRating","ratingValue":"4.6","reviewCount":"2381"},
 "additionalProperty":[{"@type":"PropertyValue","name":"Internal Storage","value":"128 GB"},
                       {"@type":"PropertyValue","name":"Colour","value":"Blue"}],
 "offers":${offersJson}}
</script></head><body></body></html>`;
}

const jsonLdPage = page();

describe('extractOfferFromHtml', () => {
  test('reads a full offer out of JSON-LD', () => {
    const offer = extractOfferFromHtml(jsonLdPage, base);
    assert.ok(offer, 'expected an offer');
    assert.equal(offer.title, 'Apple iPhone 15 (128 GB) - Blue');
    assert.equal(offer.brand, 'Apple');
    assert.equal(toMajor(offer.price), 68999);
    assert.equal(offer.availability.inStock, true);
    assert.equal(offer.identifiers?.gtin, '0195949038655');
    assert.equal(offer.identifiers?.mpn, 'MTP43HN/A');
    assert.equal(offer.rating, 4.6);
    assert.equal(offer.ratingCount, 2381);
    assert.equal(offer.seller?.name, 'Croma Retail');
    assert.equal(offer.category, 'mobiles');
    assert.equal(offer.attributes?.['storage']?.kind === 'quantity' && offer.attributes['storage'].value, 128);
  });

  test('falls back to Open Graph product tags when JSON-LD is absent', () => {
    const html = `<html><head>
      <meta property="og:title" content="Sony WH-1000XM5 Wireless Headphones">
      <meta property="product:price:amount" content="26990">
      <meta property="product:price:currency" content="INR">
      <meta property="product:brand" content="Sony">
      <meta property="og:image" content="https://cdn.example/xm5.jpg">
      </head></html>`;
    const offer = extractOfferFromHtml(html, base);
    assert.ok(offer);
    assert.equal(offer.title, 'Sony WH-1000XM5 Wireless Headphones');
    assert.equal(toMajor(offer.price), 26990);
    assert.equal(offer.brand, 'Sony');
    assert.equal(offer.category, 'electronics');
  });

  test('returns null when no price can be established', () => {
    const html = '<html><head><title>Some Product</title></head></html>';
    assert.equal(extractOfferFromHtml(html, base), null);
  });

  test('an out-of-stock page is reported as out of stock, not dropped', () => {
    const html = jsonLdPage.replace('schema.org/InStock', 'schema.org/OutOfStock');
    const offer = extractOfferFromHtml(html, base);
    assert.ok(offer);
    assert.equal(offer.availability.inStock, false);
  });

  test('an AggregateOffer uses lowPrice, which is what a shopper sees', () => {
    const offer = extractOfferFromHtml(
      page('{"@type":"AggregateOffer","lowPrice":"67499","highPrice":"71999","priceCurrency":"INR"}'),
      base,
    );
    assert.ok(offer);
    assert.equal(toMajor(offer.price), 67499);
    assert.equal(toMajor(offer.listPrice!), 71999);
  });

  test('an array of offers prefers in-stock, then cheapest', () => {
    const offer = extractOfferFromHtml(
      page(
        '[{"@type":"Offer","price":"60000","priceCurrency":"INR","availability":"https://schema.org/OutOfStock"},' +
          '{"@type":"Offer","price":"70000","priceCurrency":"INR","availability":"https://schema.org/InStock"},' +
          '{"@type":"Offer","price":"68000","priceCurrency":"INR","availability":"https://schema.org/InStock"}]',
      ),
      base,
    );
    assert.ok(offer);
    assert.equal(toMajor(offer.price), 68000, 'must not advertise an out-of-stock cheaper offer');
  });

  test('survives one invalid JSON-LD block alongside a valid one', () => {
    const html = `<html><head>
      <script type="application/ld+json">{ this is not json }</script>
      ${jsonLdPage.slice(jsonLdPage.indexOf('<script type="application/ld+json">'))}`;
    const offer = extractOfferFromHtml(html, base);
    assert.ok(offer, 'a broken block must not lose the good one');
    assert.equal(toMajor(offer.price), 68999);
  });

  test('unwraps @graph containers', () => {
    const html = `<html><head><script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[
        {"@type":"BreadcrumbList","itemListElement":[]},
        {"@type":"Product","name":"Dell Inspiron 15 Laptop 16GB RAM 512GB SSD",
         "offers":{"@type":"Offer","price":"58990","priceCurrency":"INR"}}]}
      </script></head></html>`;
    const offer = extractOfferFromHtml(html, base);
    assert.ok(offer);
    assert.equal(toMajor(offer.price), 58990);
    assert.equal(offer.category, 'computers');
  });

  test('decodes HTML entities in meta content', () => {
    const html = `<html><head>
      <meta property="og:title" content="Levi&#39;s Men&amp;apos;s Jeans">
      <meta property="product:price:amount" content="2,499"></head></html>`;
    const offer = extractOfferFromHtml(html, base);
    assert.ok(offer);
    assert.ok(offer.title.startsWith("Levi's"), offer.title);
    assert.equal(toMajor(offer.price), 2499);
  });
});

describe('jsonld primitives', () => {
  test('parseJsonLd flattens arrays and graphs', () => {
    assert.equal(parseJsonLd(jsonLdPage).length, 1);
    assert.ok(findProductNode(jsonLdPage));
  });

  test('parseMetaTags handles single quotes, no-quote values and self-closing tags', () => {
    const meta = parseMetaTags(`<meta name='og:a' content='1'><meta name=og:b content=2 /><meta property="og:c" content="3"/>`);
    assert.deepEqual(meta, { 'og:a': '1', 'og:b': '2', 'og:c': '3' });
  });
});

describe('inferCategory', () => {
  test('classifies common shapes', () => {
    assert.equal(inferCategory('Apple iPhone 15 smartphone'), 'mobiles');
    assert.equal(inferCategory('Dell laptop 15 inch'), 'computers');
    assert.equal(inferCategory('Sony wireless headphone'), 'electronics');
    assert.equal(inferCategory('Nondescript thing'), 'unknown');
  });
});
