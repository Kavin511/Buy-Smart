import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Generate the toolbar icons.
 *
 * Written rather than checked in as binaries so the mark can be adjusted in one
 * place and every size stays consistent. A designer replacing these only needs
 * to drop PNGs of the same names into icons/.
 */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = -1;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(size, draw) {
  const bytesPerPixel = 4;
  const raw = Buffer.alloc(size * (size * bytesPerPixel + 1));
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * bytesPerPixel + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = draw(x, y, size);
      const offset = rowStart + 1 + x * bytesPerPixel;
      raw[offset] = r; raw[offset + 1] = g; raw[offset + 2] = b; raw[offset + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BLUE = [47, 91, 215];
const WHITE = [255, 255, 255];

/** Rounded square with a downward arrow: "the price goes down". */
function draw(x, y, size) {
  const radius = size * 0.22;
  const cornerDistance = (cx, cy) => Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
  const inCorner =
    (x < radius && y < radius && cornerDistance(radius, radius) > radius) ||
    (x > size - radius && y < radius && cornerDistance(size - radius, radius) > radius) ||
    (x < radius && y > size - radius && cornerDistance(radius, size - radius) > radius) ||
    (x > size - radius && y > size - radius && cornerDistance(size - radius, size - radius) > radius);
  if (inCorner) return [0, 0, 0, 0];

  const cx = size / 2;
  const shaftWidth = Math.max(1, size * 0.11);
  const inShaft = Math.abs(x + 0.5 - cx) <= shaftWidth / 2 && y >= size * 0.22 && y <= size * 0.58;

  // Arrowhead: a triangle that narrows as it descends.
  const headTop = size * 0.52;
  const headBottom = size * 0.8;
  const progress = (y - headTop) / (headBottom - headTop);
  const halfWidth = size * 0.26 * (1 - progress);
  const inHead = y >= headTop && y <= headBottom && Math.abs(x + 0.5 - cx) <= halfWidth;

  return inShaft || inHead ? [...WHITE, 255] : [...BLUE, 255];
}

const dir = join(import.meta.dirname, '..', 'icons');
mkdirSync(dir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  writeFileSync(join(dir, `icon-${size}.png`), png(size, draw));
}
console.log('wrote icons for 16, 32, 48, 128');
