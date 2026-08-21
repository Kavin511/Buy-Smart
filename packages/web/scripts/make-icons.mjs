import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** PWA icons, generated so they stay identical to the app and extension marks. */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, draw) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = draw(x, y, size);
      const o = row + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BLUE = [47, 91, 215];
const WHITE = [255, 255, 255];

/** `scale` shrinks the mark so a maskable icon survives a circular crop. */
function arrow(x, y, size, scale) {
  const c = size / 2;
  const px = (x + 0.5 - c) / scale + c;
  const py = (y + 0.5 - c) / scale + c;
  const inShaft = Math.abs(px - c) <= size * 0.055 && py >= size * 0.24 && py <= size * 0.56;
  const top = size * 0.5;
  const bottom = size * 0.78;
  const half = size * 0.24 * (1 - (py - top) / (bottom - top));
  const inHead = py >= top && py <= bottom && Math.abs(px - c) <= half;
  return inShaft || inHead;
}

const solid = (scale) => (x, y, size) => (arrow(x, y, size, scale) ? [...WHITE, 255] : [...BLUE, 255]);

const dir = join(import.meta.dirname, '..', 'public');
mkdirSync(dir, { recursive: true });
for (const [name, size, scale] of [
  ['icon-192.png', 192, 1],
  ['icon-512.png', 512, 1],
  // Maskable icons are cropped to a circle inscribed in an 80% safe zone.
  ['icon-maskable-512.png', 512, 0.62],
  ['apple-touch-icon.png', 180, 1],
]) {
  writeFileSync(join(dir, name), png(size, solid(scale)));
  console.log(`public/${name} (${size}x${size})`);
}
