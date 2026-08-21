import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Build-integrity checks for the packaged extensions.
 *
 * Every failure mode below is silent at package time and only shows up as a
 * broken extension on a user's machine: a manifest pointing at a file the build
 * renamed, or a content script Rollup decided to emit as an ES module. Both are
 * cheap to assert and expensive to discover from a store review.
 */

const root = join(import.meta.dirname, '..');
const problems = [];

for (const target of ['chrome', 'firefox']) {
  const dir = join(root, `dist-${target}`);
  const label = `dist-${target}`;

  if (!existsSync(dir)) {
    problems.push(`${label}: missing — run the build first`);
    continue;
  }

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  } catch (error) {
    problems.push(`${label}/manifest.json: not valid JSON (${error.message})`);
    continue;
  }

  if (manifest.manifest_version !== 3) {
    problems.push(`${label}: expected manifest_version 3, got ${manifest.manifest_version}`);
  }

  // Every path the manifest names must actually exist in the package.
  const referenced = [
    manifest.action?.default_popup,
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
    ...(manifest.content_scripts ?? []).flatMap((entry) => entry.js ?? []),
    ...(manifest.background?.scripts ?? []),
    manifest.background?.service_worker,
  ].filter(Boolean);

  for (const relative of new Set(referenced)) {
    if (!existsSync(join(dir, relative))) {
      problems.push(`${label}: manifest references ${relative}, which is not in the package`);
    }
  }

  if (!(manifest.content_scripts?.[0]?.matches?.length > 0)) {
    problems.push(`${label}: no content-script match patterns — the extension would never activate`);
  }

  // Content scripts are injected as classic scripts. A stray import — including
  // a code-split chunk Rollup emitted on its own — fails at runtime with
  // nothing in the extension's error surface to explain it.
  const contentPath = join(dir, 'content.js');
  if (existsSync(contentPath)) {
    const source = readFileSync(contentPath, 'utf8');
    if (/(^|[\s;}])import\s*[({"'`]/.test(source) || /(^|[\s;}])export\s[\w{*]/.test(source)) {
      problems.push(`${label}/content.js: contains module syntax; content scripts must be a self-contained classic script`);
    }
  }

  // The service worker may use modules, but only if the manifest says so.
  const workerName = manifest.background?.service_worker ?? manifest.background?.scripts?.[0];
  if (workerName && manifest.background?.type !== 'module') {
    const source = readFileSync(join(dir, workerName), 'utf8');
    if (/(^|[\s;}])import\s*[({"'`]/.test(source)) {
      problems.push(`${label}: background uses imports but background.type is not "module"`);
    }
  }
}

if (problems.length > 0) {
  console.error('Extension package verification failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('Extension packages verified: manifests, referenced files, and script formats are consistent.');
