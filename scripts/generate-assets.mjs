import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Precomputed CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: None
    rgba.copy(raw, rowStart + 1, y * stride, y * stride + stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, x, y, r, g, b, a = 1) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= width) return;
  const idx = (iy * width + ix) * 4;
  if (idx < 0 || idx + 3 >= buf.length) return;
  const inv = 1 - a;
  buf[idx] = Math.round(r * a + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * a + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * a + buf[idx + 2] * inv);
  buf[idx + 3] = 255;
}

function fillRoundedRect(buf, width, height, x, y, w, h, radius, colorFn) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width - 1, Math.ceil(x + w));
  const y1 = Math.min(height - 1, Math.ceil(y + h));
  const r2 = radius * radius;
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      let inside = true;
      const cx = px < x + radius ? x + radius : px > x + w - radius ? x + w - radius : px;
      const cy = py < y + radius ? y + radius : py > y + h - radius ? y + h - radius : py;
      if (px !== cx && py !== cy) {
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy > r2) inside = false;
      }
      if (inside) {
        const [cr, cg, cb, ca] = colorFn(px, py);
        blendPixel(buf, width, px, py, cr, cg, cb, ca);
      }
    }
  }
}

function makeIconBuffer(size) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = size * 0.06;
  const inner = size - pad * 2;
  const r = size * 0.24;

  fillRoundedRect(buf, size, size, pad, pad, inner, inner, r, (px, py) => {
    const t = (px / size + py / size) * 0.5;
    return [
      Math.round(23 + t * 76), // #1769ff -> #6366f1
      Math.round(105 + t * -3),
      Math.round(255 + t * -14),
      1,
    ];
  });

  // Minimal geometric "stacked case study layers" emblem inside icon
  const barW = size * 0.54;
  const barX = (size - barW) / 2;
  // Top hero frame
  fillRoundedRect(buf, size, size, barX, size * 0.24, barW, size * 0.24, size * 0.05, () => [255, 255, 255, 0.96]);
  // Two side-by-side grid tiles
  const gap = size * 0.06;
  const halfW = (barW - gap) / 2;
  fillRoundedRect(buf, size, size, barX, size * 0.54, halfW, size * 0.22, size * 0.045, () => [255, 255, 255, 0.85]);
  fillRoundedRect(buf, size, size, barX + halfW + gap, size * 0.54, halfW, size * 0.22, size * 0.045, () => [147, 197, 253, 0.95]);

  return encodePng(size, size, buf);
}

function makeCoverBuffer(width, height) {
  const buf = Buffer.alloc(width * height * 4);
  // Deep slate-indigo gradient background
  for (let y = 0; y < height; y++) {
    const ty = y / height;
    for (let x = 0; x < width; x++) {
      const tx = x / width;
      const glow = Math.max(0, 1 - Math.hypot((tx - 0.72) * 1.4, (ty - 0.48) * 1.6));
      const idx = (y * width + x) * 4;
      buf[idx] = Math.round(14 + ty * 8 + glow * 26);
      buf[idx + 1] = Math.round(17 + ty * 12 + glow * 52);
      buf[idx + 2] = Math.round(27 + ty * 18 + glow * 130);
      buf[idx + 3] = 255;
    }
  }

  // Left side: clean Figma plugin card mockup
  fillRoundedRect(buf, width, height, 140, 210, 560, 540, 32, () => [25, 29, 41, 0.96]);
  fillRoundedRect(buf, width, height, 190, 270, 96, 96, 22, (px, py) => {
    const t = ((px - 190) / 96 + (py - 270) / 96) * 0.5;
    return [Math.round(23 + t * 76), Math.round(105 - t * 3), Math.round(255 - t * 14), 1];
  });
  // Title bars inside mockup
  fillRoundedRect(buf, width, height, 316, 290, 310, 24, 12, () => [243, 244, 246, 0.95]);
  fillRoundedRect(buf, width, height, 316, 330, 210, 14, 7, () => [148, 163, 184, 0.65]);
  // Sync code input bar
  fillRoundedRect(buf, width, height, 190, 420, 460, 68, 14, () => [17, 20, 27, 1]);
  fillRoundedRect(buf, width, height, 214, 444, 180, 20, 8, () => [147, 197, 253, 0.85]);
  // Primary CTA
  fillRoundedRect(buf, width, height, 190, 520, 460, 68, 14, () => [23, 105, 255, 1]);
  fillRoundedRect(buf, width, height, 330, 545, 180, 18, 9, () => [255, 255, 255, 0.95]);
  // Badge pills
  fillRoundedRect(buf, width, height, 190, 630, 130, 40, 20, () => [38, 48, 72, 1]);
  fillRoundedRect(buf, width, height, 336, 630, 130, 40, 20, () => [38, 48, 72, 1]);
  fillRoundedRect(buf, width, height, 482, 630, 130, 40, 20, () => [38, 48, 72, 1]);

  // Right side: imported vertical case study canvas mockup
  fillRoundedRect(buf, width, height, 890, 110, 880, 740, 28, () => [255, 255, 255, 0.98]);
  // Hero image block
  fillRoundedRect(buf, width, height, 940, 160, 780, 300, 18, (px, py) => {
    const t = (px - 940) / 780;
    return [Math.round(30 + t * 80), Math.round(90 + t * 60), Math.round(235 - t * 20), 1];
  });
  // Photo grid row (2-up)
  fillRoundedRect(buf, width, height, 940, 488, 378, 220, 16, () => [17, 24, 39, 1]);
  fillRoundedRect(buf, width, height, 1342, 488, 378, 220, 16, () => [99, 102, 241, 0.92]);
  // Bottom video bar indicator
  fillRoundedRect(buf, width, height, 940, 736, 780, 72, 14, () => [241, 245, 249, 1]);
  fillRoundedRect(buf, width, height, 976, 760, 260, 22, 10, () => [100, 116, 139, 0.55]);

  return encodePng(width, height, buf);
}

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1769FF"/>
      <stop offset="100%" stop-color="#6366F1"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="112" height="112" rx="28" fill="url(#g)"/>
  <rect x="30" y="31" width="68" height="30" rx="6" fill="#FFFFFF" fill-opacity="0.96"/>
  <rect x="30" y="69" width="30" height="28" rx="6" fill="#FFFFFF" fill-opacity="0.86"/>
  <rect x="68" y="69" width="30" height="28" rx="6" fill="#93C5FD" fill-opacity="0.95"/>
</svg>
`;

const coverSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="960" viewBox="0 0 1920 960">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0E111B"/>
      <stop offset="100%" stop-color="#1B2850"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1769FF"/>
      <stop offset="100%" stop-color="#6366F1"/>
    </linearGradient>
  </defs>
  <rect width="1920" height="960" fill="url(#bg)"/>
  <rect x="130" y="190" width="680" height="580" rx="32" fill="#171B26" stroke="#2D3650" stroke-width="2"/>
  <rect x="190" y="254" width="92" height="92" rx="22" fill="url(#accent)"/>
  <rect x="208" y="274" width="56" height="24" rx="5" fill="#fff"/>
  <rect x="208" y="305" width="25" height="22" rx="4" fill="#fff" fill-opacity="0.85"/>
  <rect x="239" y="305" width="25" height="22" rx="4" fill="#93C5FD"/>
  <text x="310" y="294" fill="#FFFFFF" font-family="Inter,-apple-system,sans-serif" font-size="38" font-weight="800">CaseStudy Importer</text>
  <text x="310" y="332" fill="#94A3B8" font-family="Inter,-apple-system,sans-serif" font-size="22" font-weight="500">for Behance · Free &amp; Open Source</text>
  <rect x="190" y="400" width="560" height="84" rx="16" fill="#0F131C" stroke="#304578" stroke-width="2"/>
  <text x="220" y="452" fill="#93C5FD" font-family="ui-monospace,monospace" font-size="30" font-weight="700" letter-spacing="4">SYNC: K7X-4M9</text>
  <rect x="190" y="520" width="560" height="78" rx="16" fill="#1769FF"/>
  <text x="470" y="569" text-anchor="middle" fill="#FFFFFF" font-family="Inter,-apple-system,sans-serif" font-size="28" font-weight="700">Import to Figma</text>
  <text x="190" y="660" fill="#CBD5E1" font-family="Inter,-apple-system,sans-serif" font-size="22" font-weight="600">Images  ·  Animated GIFs  ·  Videos  ·  Exact Grids</text>
  <text x="190" y="704" fill="#64748B" font-family="Inter,-apple-system,sans-serif" font-size="18">Powered by Cloudflare Workers Free Tier + 1-Click Chrome Extension</text>
  <rect x="920" y="100" width="870" height="760" rx="28" fill="#FFFFFF"/>
  <rect x="970" y="150" width="770" height="310" rx="18" fill="url(#accent)"/>
  <text x="1355" y="320" text-anchor="middle" fill="#FFFFFF" font-family="Inter,-apple-system,sans-serif" font-size="44" font-weight="800">01 · Hero Module</text>
  <rect x="970" y="488" width="372" height="220" rx="16" fill="#111827"/>
  <text x="1156" y="610" text-anchor="middle" fill="#E2E8F0" font-family="Inter,-apple-system,sans-serif" font-size="26" font-weight="700">02 · GIF</text>
  <rect x="1368" y="488" width="372" height="220" rx="16" fill="#4F46E5"/>
  <text x="1554" y="610" text-anchor="middle" fill="#FFFFFF" font-family="Inter,-apple-system,sans-serif" font-size="26" font-weight="700">03 · Video</text>
  <rect x="970" y="736" width="770" height="76" rx="14" fill="#F1F5F9"/>
  <text x="1355" y="782" text-anchor="middle" fill="#334155" font-family="Inter,-apple-system,sans-serif" font-size="24" font-weight="600">04 · Text &amp; Exact Spacing Preserved</text>
</svg>
`;

async function main() {
  const communityDir = path.join(rootDir, 'assets/community');
  const extIconsDir = path.join(rootDir, 'extension/icons');
  await fs.mkdir(communityDir, { recursive: true });
  await fs.mkdir(extIconsDir, { recursive: true });

  await Promise.all([
    fs.writeFile(path.join(communityDir, 'icon-128.svg'), iconSvg, 'utf8'),
    fs.writeFile(path.join(communityDir, 'cover-1920x960.svg'), coverSvg, 'utf8'),
    fs.writeFile(path.join(communityDir, 'icon-128.png'), makeIconBuffer(128)),
    fs.writeFile(path.join(communityDir, 'cover-1920x960.png'), makeCoverBuffer(1920, 960)),
    fs.writeFile(path.join(extIconsDir, 'icon-16.png'), makeIconBuffer(16)),
    fs.writeFile(path.join(extIconsDir, 'icon-48.png'), makeIconBuffer(48)),
    fs.writeFile(path.join(extIconsDir, 'icon-128.png'), makeIconBuffer(128)),
  ]);

  console.log('Generated Community icons/cover and Chrome Extension PNG icons.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
