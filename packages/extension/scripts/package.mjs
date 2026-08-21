import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { allMarketplaces } from '@buy-smart/core';

/**
 * Emit a loadable extension for each browser.
 *
 * The content-script match patterns come from the marketplace registry in
 * @buy-smart/core, so adding a marketplace never means remembering to edit a
 * manifest by hand — the single most likely way for the extension to silently
 * stop working on a newly supported site.
 */

const root = join(import.meta.dirname, '..');
const dist = join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

if (!existsSync(join(dist, 'background.js'))) {
  throw new Error('run the vite builds before packaging (npm run build)');
}

/**
 * Content-script match patterns, one per registrable domain.
 *
 * `*://*.flipkart.com/*` already covers `dl.flipkart.com`, so listing the
 * subdomain separately only inflates the permission list a user is asked to
 * approve at install — which is the thing most likely to make them decline.
 */
function matchPatterns() {
  const hosts = [...new Set(allMarketplaces().flatMap((m) => m.hosts))];
  const broadest = hosts.filter(
    (host) => !hosts.some((other) => other !== host && host.endsWith(`.${other}`)),
  );
  return broadest.map((host) => `*://*.${host}/*`).sort();
}

const matches = matchPatterns();

const ICONS = { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' };

// Vite writes the popup to the path its entry had, so read it back rather than
// assuming: a change to the entry path would otherwise produce a manifest
// pointing at a file that does not exist.
const popupPath = existsSync(join(dist, 'src/popup/index.html'))
  ? 'src/popup/index.html'
  : 'popup.html';

function manifest(target) {
  const base = {
    manifest_version: 3,
    name: 'Buy Smart — the same product, cheaper',
    short_name: 'Buy Smart',
    version: pkg.version,
    description:
      'On any product page, see whether the same product is cheaper on another shop — ranked by what you actually pay, delivery included.',
    icons: ICONS,
    action: { default_popup: popupPath, default_icon: ICONS, default_title: 'Buy Smart' },
    // `storage` for settings and the watchlist id; `activeTab` so the popup can
    // read the URL of the tab the user explicitly opened it on. No tab history,
    // no browsing data, no cookies.
    permissions: ['storage', 'activeTab'],
    host_permissions: [...matches, 'http://localhost/*'],
    optional_host_permissions: ['https://*/*'],
    content_scripts: [
      {
        matches,
        js: ['content.js'],
        // document_idle so the widget never competes with the page's own render.
        run_at: 'document_idle',
        all_frames: false,
      },
    ],
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'",
    },
  };

  if (target === 'firefox') {
    return {
      ...base,
      // Firefox implements MV3 background as an event page, not a service
      // worker; the same module runs either way.
      background: { scripts: ['background.js'], type: 'module' },
      browser_specific_settings: {
        gecko: { id: 'buysmart@example.com', strict_min_version: '121.0' },
      },
    };
  }

  return { ...base, background: { service_worker: 'background.js', type: 'module' } };
}

for (const target of ['chrome', 'firefox']) {
  const out = join(root, `dist-${target}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(dist, out, { recursive: true });
  cpSync(join(root, 'icons'), join(out, 'icons'), { recursive: true });
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest(target), null, 2)}\n`);
  console.log(`dist-${target}/  (${matches.length} marketplace match patterns)`);
}
