import { chromium } from 'playwright';
import assert from 'node:assert/strict';

/**
 * End-to-end checks for the web app, served with its real security headers.
 *
 * Serving under the generated CSP is the point: the policy names the API origin
 * in `connect-src`, and getting that wrong fails closed — every comparison is
 * blocked while the build itself looks fine. That failure cannot be caught by a
 * unit test or by `vite preview`, which serves no headers at all.
 */

const BASE = process.env.WEB_URL ?? 'http://localhost:4173';
const EXECUTABLE = process.env.CHROMIUM_PATH;

const browser = await chromium.launch(EXECUTABLE ? { executablePath: EXECUTABLE } : {});
const page = await browser.newPage({ viewport: { width: 1024, height: 900 } });

const cspViolations = [];
const scriptErrors = [];
page.on('console', (m) => {
  const text = m.text();
  if (/Content Security Policy|Refused to/i.test(text)) cspViolations.push(text);
  // Remote placeholder images are blocked in CI, and one check deliberately
  // provokes a 422; neither is a script error.
  else if (m.type() === 'error' && !/placehold|Failed to load resource/.test(text)) scriptErrors.push(text);
});
page.on('pageerror', (e) => scriptErrors.push(`uncaught: ${e.message}`));

const checks = [];
const check = (name, fn) => { checks.push({ name, fn }); };

check('the page loads and reports which data source is live', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  assert.match(await page.locator('.wordmark').innerText(), /BuySmart/);
  assert.ok(await page.locator('.mode-pill').isVisible(), 'the demo/live badge should be shown');
});

check('a comparison runs under the production CSP', async () => {
  await page.getByRole('button', { name: 'iPhone 15' }).click();
  await page.waitForSelector('.savings-amount', { timeout: 25_000 });
  assert.equal((await page.locator('.savings-amount').innerText()).trim(), 'Save ₹2,801');
  assert.ok((await page.locator('.offer').count()) >= 4);
});

check('same-product and variant results are visibly separated', async () => {
  const sections = await page.locator('.section-head h3').allInnerTexts();
  assert.ok(sections.includes('Same product elsewhere'), sections.join(', '));
  assert.ok(sections.includes('Other variants'), sections.join(', '));
  // The variant must never head the list, whatever its price.
  const first = await page.locator('.offer').first().innerText();
  assert.ok(!/different variant/i.test(first), 'a variant must not be the top row');
});

check('delivery fees are disclosed, not folded into the total', async () => {
  assert.match(await page.locator('.offers').first().innerText(), /\+ ₹199 delivery/);
});

check('an out-of-stock offer cannot be bought', async () => {
  const row = page.locator('.offer', { hasText: 'Vijay Sales' }).first();
  assert.match(await row.innerText(), /out of stock/i);
  assert.equal(await row.locator('.buy.disabled').count(), 1, 'its buy link must be disabled');
});

check('the affiliate disclosure is shown', async () => {
  assert.match(await page.locator('.footer').innerText(), /commission/);
});

check('the PWA manifest is served and parses', async () => {
  const manifest = await page.evaluate(async () => {
    const response = await fetch('/manifest.webmanifest');
    if (!response.ok) return null;
    const body = await response.json();
    return { icons: body.icons?.length ?? 0, name: body.short_name };
  });
  assert.ok(manifest, 'manifest should be fetchable');
  assert.equal(manifest.name, 'Buy Smart');
  assert.ok(manifest.icons >= 2, 'needs at least a normal and a maskable icon');
});

check('an unsupported shop shows an actionable error', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('#product-url').fill('https://www.some-random-shop.com/p/1');
  await page.getByRole('button', { name: 'Find it cheaper' }).click();
  await page.waitForSelector('.notice.error', { timeout: 15_000 });
  assert.match(await page.locator('.notice.error').innerText(), /some-random-shop\.com/);
});

let failed = 0;
for (const { name, fn } of checks) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL ${name}\n       ${error.message.split('\n')[0]}`);
  }
}

for (const [label, list] of [['no CSP violations', cspViolations], ['no script errors', scriptErrors]]) {
  if (list.length > 0) {
    failed += 1;
    console.error(`  FAIL ${label}\n       ${list.slice(0, 3).join(' | ')}`);
  } else {
    console.log(`  ok   ${label}`);
  }
}

await browser.close();
console.log(failed === 0 ? `\n${checks.length + 2} checks passed` : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
