import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ICON_DIR = path.join(ROOT, 'public', 'icons');
const SIZES = [192, 512];
const COLORS = Object.freeze({ background: [12, 17, 25, 255], cyan: [1, 180, 228, 255], gold: [245, 195, 92, 255], dark: [12, 17, 25, 255] });

function crc32(bytes) {
  let crc = 0xffff_ffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb8_8320 & -(crc & 1));
  }
  return (crc ^ 0xffff_ffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function renderIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const setPixel = (x, y, color) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const offset = (y * size + x) * 4;
    pixels.set(color, offset);
  };
  const rect = (left, top, width, height, color) => {
    for (let y = top; y < top + height; y += 1) {
      for (let x = left; x < left + width; x += 1) setPixel(x, y, color);
    }
  };
  const circle = (cx, cy, radius, color) => {
    const squared = radius * radius;
    for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
      for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= squared) setPixel(x, y, color);
      }
    }
  };
  const triangle = (cx, cy, width, height, color) => {
    const left = Math.round(cx - width / 2);
    const top = Math.round(cy - height / 2);
    for (let y = 0; y < height; y += 1) {
      const half = (y / Math.max(1, height - 1)) * (width / 2);
      const rowLeft = Math.round(cx - half);
      const rowRight = Math.round(cx + half);
      for (let x = rowLeft; x <= rowRight; x += 1) setPixel(x, top + y, color);
    }
  };

  rect(0, 0, size, size, COLORS.background);
  const unit = size / 192;
  const scale = (n) => Math.round(n * unit);
  const center = scale(96);
  circle(center, center, scale(66), COLORS.cyan);
  circle(center, center, scale(37), COLORS.dark);
  circle(scale(96), scale(49), scale(10), COLORS.dark);
  circle(scale(55), scale(120), scale(10), COLORS.dark);
  circle(scale(137), scale(120), scale(10), COLORS.dark);
  circle(center, center, scale(22), COLORS.gold);
  triangle(center + scale(3), center, scale(17), scale(22), COLORS.dark);
  // A geometric frame gives the mark a film-card silhouette without third-party artwork.
  const frame = scale(9);
  rect(scale(22), scale(22), scale(148), frame, COLORS.gold);
  rect(scale(22), scale(161), scale(148), frame, COLORS.gold);

  const stride = size * 4;
  const scanlines = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const target = y * (stride + 1);
    scanlines[target] = 0;
    pixels.copy(scanlines, target + 1, y * stride, (y + 1) * stride);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function main() {
  await mkdir(ICON_DIR, { recursive: true });
  for (const size of SIZES) {
    await writeFile(path.join(ICON_DIR, `icon-${size}.png`), renderIcon(size));
  }
  const webManifest = {
    name: 'At Home Movie Explorer',
    short_name: 'Movie Explorer',
    description: 'Explore filmes disponíveis para assistir em casa.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0c1119',
    theme_color: '#0c1119',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  };
  await writeFile(path.join(ROOT, 'public', 'manifest.webmanifest'), `${JSON.stringify(webManifest, null, 2)}\n`);
  process.stdout.write('Generated manifest.webmanifest and geometric PNG icons (192, 512).\n');
}

main().catch((error) => {
  process.stderr.write(`Icon generation failed: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
