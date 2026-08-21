import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

/**
 * Static server that applies the generated `_headers` block.
 *
 * `vite preview` serves no headers at all, so it cannot catch a CSP that blocks
 * the API — the single most likely way for a web deploy to break while the build
 * looks perfectly healthy. This parses the global `/*` section of dist/_headers
 * and applies it, so the e2e run exercises the policy a real host would send.
 *
 * Unknown paths fall back to index.html, matching the SPA rewrite every static
 * host is configured with.
 */
const root = process.argv[2];
const port = Number(process.argv[3] ?? 4173);
const raw = readFileSync(join(root, '_headers'), 'utf8');
const globalHeaders = {};
let inGlobal = false;
for (const line of raw.split('\n')) {
  if (line.startsWith('/*')) { inGlobal = true; continue; }
  if (/^\/\S/.test(line)) { inGlobal = false; continue; }
  const m = /^\s\s([A-Za-z-]+):\s*(.+)$/.exec(line);
  if (inGlobal && m) globalHeaders[m[1]] = m[2];
}
const TYPES = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png',
  '.webmanifest':'application/manifest+json', '.json':'application/json', '.xml':'application/xml',
  '.txt':'text/plain', '.map':'application/json' };
createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = join(root, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  res.writeHead(200, { ...globalHeaders, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(port, () => console.log(`serving ${root} on ${port} with ${Object.keys(globalHeaders).length} headers`));
