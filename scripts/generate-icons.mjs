import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const brandDir = path.join(root, 'assets', 'brand');
fs.mkdirSync(brandDir, { recursive: true });

// Pure Node PNG encoder (RGBA 8-bit)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcBuf), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function blend(dst, r, g, b, a) {
  const srcA = Math.max(0, Math.min(1, a));
  const invA = 1 - srcA;
  const outA = srcA + dst.a * invA;
  if (outA <= 0) return;
  dst.r = (r * srcA + dst.r * dst.a * invA) / outA;
  dst.g = (g * srcA + dst.g * dst.a * invA) / outA;
  dst.b = (b * srcA + dst.b * dst.a * invA) / outA;
  dst.a = outA;
}

function sdRoundedRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function samplePixel(u, v, foregroundOnly) {
  const px = { r: 0, g: 0, b: 0, a: 0 };
  const x = u * 256;
  const y = v * 256;

  if (!foregroundOnly) {
    const dBg = sdRoundedRect(x, y, 128, 128, 118, 118, 54);
    const bgAlpha = Math.max(0, Math.min(1, 0.5 - dBg));
    if (bgAlpha > 0) {
      const t = Math.max(0, Math.min(1, (u + v) * 0.5));
      let r, g, b;
      if (t < 0.5) {
        const k = t * 2;
        r = lerp(59, 109, k);
        g = lerp(7, 40, k);
        b = lerp(100, 217, k);
      } else {
        const k = (t - 0.5) * 2;
        r = lerp(109, 168, k);
        g = lerp(40, 85, k);
        b = lerp(217, 247, k);
      }
      blend(px, r, g, b, bgAlpha);
      // Soft inner highlight border
      const border = Math.max(0, Math.min(1, 1 - Math.abs(dBg + 4) / 2.2));
      blend(px, 233, 213, 255, border * 0.28 * bgAlpha);
    }
  }

  // Suspension cords
  const cords = [
    [64, 128, 116, 184, 3.6],
    [102, 128, 124, 184, 3.0],
    [154, 128, 132, 184, 3.0],
    [192, 128, 140, 184, 3.6],
  ];
  for (const [ax, ay, bx, by, w] of cords) {
    const d = sdSegment(x, y, ax, ay, bx, by) - w;
    const a = Math.max(0, Math.min(1, 0.5 - d));
    if (a > 0) blend(px, 245, 243, 255, a * 0.96);
  }

  // Canopy outer dome
  if (y <= 128.5) {
    const outerDist = Math.hypot((x - 128) / 76, (y - 128) / 78) - 1;
    const innerDist = Math.hypot((x - 128) / 38, (y - 128) / 40) - 1;
    const bottomEdge = y - 128;
    const outerAlpha = Math.max(0, Math.min(1, 0.5 - Math.max(outerDist * 76, bottomEdge)));
    if (outerAlpha > 0) {
      const k = Math.max(0, Math.min(1, (y - 50) / 78));
      const r = lerp(255, 221, k);
      const g = lerp(255, 214, k);
      const b = lerp(255, 254, k);
      blend(px, r, g, b, outerAlpha);
    }
    const innerAlpha = Math.max(0, Math.min(1, 0.5 - Math.max(innerDist * 38, bottomEdge)));
    if (innerAlpha > 0) {
      blend(px, 196, 181, 253, innerAlpha * 0.92);
    }
  }

  // Payload box
  const dBox = sdRoundedRect(x, y, 128, 192, 16, 14, 7);
  const boxA = Math.max(0, Math.min(1, 0.5 - dBox));
  if (boxA > 0) blend(px, 255, 255, 255, boxA);

  const dInner = sdRoundedRect(x, y, 128, 192, 6, 5, 2.5);
  const innerA = Math.max(0, Math.min(1, 0.5 - dInner));
  if (innerA > 0) blend(px, 124, 58, 237, innerA);

  return px;
}

function renderIcon(size, foregroundOnly = false) {
  const buf = Buffer.alloc(size * size * 4);
  const samples = size <= 48 ? 3 : 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          const p = samplePixel(u, v, foregroundOnly);
          sr += p.r * p.a;
          sg += p.g * p.a;
          sb += p.b * p.a;
          sa += p.a;
        }
      }
      const n = samples * samples;
      const outA = sa / n;
      const i = (y * size + x) * 4;
      if (outA > 0) {
        buf[i] = Math.round(Math.max(0, Math.min(255, sr / sa)));
        buf[i + 1] = Math.round(Math.max(0, Math.min(255, sg / sa)));
        buf[i + 2] = Math.round(Math.max(0, Math.min(255, sb / sa)));
        buf[i + 3] = Math.round(Math.max(0, Math.min(255, outA * 255)));
      }
    }
  }
  return encodePng(size, size, buf);
}

function buildIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(count, 4);

  let offset = 6 + count * 16;
  const dirBuffers = [];
  const dataBuffers = [];
  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    offset += png.length;
    dirBuffers.push(dir);
    dataBuffers.push(png);
  }
  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoEntries = icoSizes.map((size) => ({ size, png: renderIcon(size, false) }));
const icoPath = path.join(brandDir, 'parachute.ico');
fs.writeFileSync(icoPath, buildIco(icoEntries));

const png256 = icoEntries.find((e) => e.size === 256).png;
fs.writeFileSync(path.join(brandDir, 'parachute-256.png'), png256);

// Android mipmap icons
const mipmaps = [
  ['mipmap-mdpi', 48],
  ['mipmap-hdpi', 72],
  ['mipmap-xhdpi', 96],
  ['mipmap-xxhdpi', 144],
  ['mipmap-xxxhdpi', 192],
];
for (const [folder, size] of mipmaps) {
  const dir = path.join(root, 'android', 'app', 'src', 'main', 'res', folder);
  fs.mkdirSync(dir, { recursive: true });
  const png = renderIcon(size, false);
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), png);
  fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), png);
}

const fgDir = path.join(root, 'android', 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi');
fs.mkdirSync(fgDir, { recursive: true });
fs.writeFileSync(path.join(fgDir, 'ic_launcher_foreground.png'), renderIcon(192, true));

console.log('Generated assets/brand/parachute.ico, parachute-256.png, and Android mipmap icons.');
