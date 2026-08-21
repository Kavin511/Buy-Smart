import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Generate the app icons and splash artwork.
 *
 * Generated rather than committed as binaries so the mark stays identical
 * across every size and platform variant. A designer replacing these only has
 * to drop PNGs of the same names into assets/.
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

const crc32 = (buffer) => {
  let c = -1;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(size, draw) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = draw(x, y, size);
      const offset = rowStart + 1 + x * 4;
      raw[offset] = r; raw[offset + 1] = g; raw[offset + 2] = b; raw[offset + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BLUE = [47, 91, 215];
const WHITE = [255, 255, 255];
const CLEAR = [0, 0, 0, 0];

/**
 * A downward arrow: the price goes down.
 * `scale` shrinks the mark within the canvas — Android's adaptive icon crops to
 * a circle, so the foreground has to sit inside a 66% safe zone or the arrow
 * loses its head on round-icon launchers.
 */
function arrow(x, y, size, scale) {
  const cx = size / 2;
  const cy = size / 2;
  const px = (x + 0.5 - cx) / scale + cx;
  const py = (y + 0.5 - cy) / scale + cy;

  const shaftHalf = size * 0.055;
  const inShaft = Math.abs(px - cx) <= shaftHalf && py >= size * 0.24 && py <= size * 0.56;

  const headTop = size * 0.5;
  const headBottom = size * 0.78;
  const progress = (py - headTop) / (headBottom - headTop);
  const halfWidth = size * 0.24 * (1 - progress);
  const inHead = py >= headTop && py <= headBottom && Math.abs(px - cx) <= halfWidth;

  return inShaft || inHead;
}

/** iOS and the Play listing want a full-bleed square; the OS applies its own mask. */
const squareIcon = (x, y, size) => (arrow(x, y, size, 1) ? [...WHITE, 255] : [...BLUE, 255]);

/** Android adaptive foreground: transparent, mark inside the circular safe zone. */
const adaptiveForeground = (x, y, size) => (arrow(x, y, size, 0.62) ? [...WHITE, 255] : CLEAR);

/** Splash mark: drawn on the blue background declared in app.json. */
const splashMark = (x, y, size) => (arrow(x, y, size, 0.8) ? [...WHITE, 255] : CLEAR);

/** Notification icon: Android tints this, so only the alpha channel matters. */
const notificationIcon = (x, y, size) => (arrow(x, y, size, 0.7) ? [...WHITE, 255] : CLEAR);

const dir = join(import.meta.dirname, '..', 'assets');
mkdirSync(dir, { recursive: true });

const outputs = [
  ['icon.png', 1024, squareIcon],
  ['adaptive-icon.png', 1024, adaptiveForeground],
  ['splash-icon.png', 512, splashMark],
  ['notification-icon.png', 96, notificationIcon],
  ['favicon.png', 48, squareIcon],
];

for (const [name, size, draw] of outputs) {
  writeFileSync(join(dir, name), png(size, draw));
  console.log(`assets/${name} (${size}x${size})`);
}
