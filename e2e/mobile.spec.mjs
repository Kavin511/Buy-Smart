import { chromium } from 'playwright';
import assert from 'node:assert/strict';

/**
 * End-to-end check for the mobile client.
 *
 * The Android app's component tree is run through React Native Web and driven
 * in a real browser at phone dimensions. It is not a native runtime — it cannot
 * catch a native-module or Gradle problem — but it exercises the actual
 * screens, state machine, API calls and copy, which bundling alone does not.
 *
 * Prerequisites (see e2e/README.md):
 *   API on :8787, the RN web export served on :4174.
 */

const RN_WEB = process.env.RN_WEB_URL ?? 'http://localhost:4174';
const EXECUTABLE = process.env.CHROMIUM_PATH;

const browser = await chromium.launch(EXECUTABLE ? { executablePath: EXECUTABLE } : {});
const page = await browser.newPage({
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

/**
 * Only real script errors count.
 *
 * Chromium logs every non-2xx response as a console error, and one check
 * deliberately triggers a 422 to prove the error path works — counting those
 * would make a passing test look like a failure. Remote placeholder images are
 * also blocked in CI. Uncaught exceptions still fail the run.
 */
const errors = [];
const IGNORED = /placehold|favicon|Failed to load resource/;
page.on('console', (m) => {
  if (m.type() === 'error' && !IGNORED.test(m.text())) errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`uncaught: ${e.message}`));

const body = () => page.locator('body').innerText();
const checks = [];
const check = (name, fn) => { checks.push({ name, fn }); };

check('the app boots to the compare screen', async () => {
  await page.goto(RN_WEB, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  const text = await body();
  assert.match(text, /BuySmart/);
  assert.match(text, /Share a product link/);
});

check('a real comparison renders with honest structure', async () => {
  await page.getByPlaceholder('Paste a product link').fill('https://www.amazon.in/dp/B0CHX1W1XY');
  await page.getByText('Find it cheaper').click();
  await page.waitForFunction(() => /Save ₹/.test(document.body.innerText), { timeout: 25_000 });

  const text = await body();
  assert.match(text, /Save ₹2,801/, 'expected the fixture saving');
  assert.match(text, /Same product elsewhere/);
  assert.match(text, /Other variants/, 'variants must be a separate section');
  assert.match(text, /different variant/i, 'the variant must be labelled');
  assert.match(text, /out of stock/i, 'the out-of-stock listing must be marked');
  assert.match(text, /₹68,999 \+ ₹199 delivery/, 'the delivery fee must be visible, not folded in');
  assert.match(text, /commission/, 'the affiliate disclosure must be shown');
});

check('the cheapest listing is not recommended when it is out of stock', async () => {
  const text = await body();
  // Vijay Sales is cheapest at ₹67,990 but unavailable, so Croma must win.
  assert.match(text, /Buy at Croma/);
  assert.ok(!/Buy at Vijay Sales/.test(text));
});

check('watching a price never promises a notification it cannot deliver', async () => {
  await page.getByText('Watch', { exact: true }).click();
  await page.waitForFunction(() => /watchlist|notify/i.test(document.body.innerText), { timeout: 10_000 });
  const text = await body();
  const message = (text.match(/Saved[^\n]*/) ?? [''])[0];
  assert.ok(message.length > 0, 'saving an alert must report an outcome');
  // Either it can deliver, or it says plainly that it cannot.
  assert.ok(
    /We'll notify you/.test(message) || /not switched on|Settings|no push project|physical device/.test(message),
    `unclear watch outcome: ${message}`,
  );
});

check('the watchlist shows the saved product', async () => {
  // Selected by ARIA role: "Watchlist" also appears as a tab label and inside
  // the empty-state copy, so a text match resolves before the list has loaded.
  await page.getByRole('tab', { name: 'Watchlist' }).click();
  await page.waitForFunction(
    () => /iPhone 15|Nothing on your watchlist/.test(document.body.innerText),
    { timeout: 10_000 },
  );
  assert.match(await body(), /iPhone 15/, 'the alert saved a moment ago should be listed');
});

check('an unsupported shop produces an actionable error', async () => {
  await page.getByRole('tab', { name: 'Compare' }).click();
  await page.getByPlaceholder('Paste a product link').fill('https://www.some-random-shop.com/p/1');
  await page.getByText('Find it cheaper').click();
  await page.waitForFunction(() => /don't support|doesn't look/i.test(document.body.innerText), { timeout: 15_000 });
  assert.match(await body(), /some-random-shop\.com/);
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

if (errors.length > 0) {
  failed += 1;
  console.error(`  FAIL no script errors\n       ${errors.join(' | ')}`);
} else {
  console.log('  ok   no script errors');
}

await browser.close();
console.log(failed === 0 ? `\n${checks.length + 1} checks passed` : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
