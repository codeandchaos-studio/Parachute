// Self-contained ISO/IEC 18004 QR Code generator (Byte mode, ECC L/M/Q/H, versions 1-7)
// with automatic Parachute halftone-dot canvas rendering. Zero network requests.

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsGeneratorPoly(ecLen: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecLen; i++) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsCompute(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) res[j] ^= gfMul(gen[j + 1], factor);
  }
  return res;
}

type EccLevel = 'L' | 'M' | 'Q' | 'H';
type ModuleRole = 'finder' | 'align' | 'timing' | 'format' | 'version' | 'dark' | 'data';

interface QrBlockSpec {
  ver: number;
  ec: number;
  blocks: [number, number][];
}

const ALIGN_TABLE: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
};

const QR_SPECS: Record<EccLevel, QrBlockSpec[]> = {
  L: [
    { ver: 1, ec: 7, blocks: [[1, 19]] },
    { ver: 2, ec: 10, blocks: [[1, 34]] },
    { ver: 3, ec: 15, blocks: [[1, 55]] },
    { ver: 4, ec: 20, blocks: [[1, 80]] },
    { ver: 5, ec: 26, blocks: [[1, 108]] },
    { ver: 6, ec: 18, blocks: [[2, 68]] },
    { ver: 7, ec: 20, blocks: [[2, 78]] },
  ],
  M: [
    { ver: 1, ec: 10, blocks: [[1, 16]] },
    { ver: 2, ec: 16, blocks: [[1, 28]] },
    { ver: 3, ec: 26, blocks: [[1, 44]] },
    { ver: 4, ec: 18, blocks: [[2, 32]] },
    { ver: 5, ec: 24, blocks: [[2, 43]] },
    { ver: 6, ec: 16, blocks: [[4, 27]] },
    { ver: 7, ec: 18, blocks: [[4, 31]] },
  ],
  Q: [
    { ver: 1, ec: 13, blocks: [[1, 13]] },
    { ver: 2, ec: 22, blocks: [[1, 22]] },
    { ver: 3, ec: 18, blocks: [[2, 17]] },
    { ver: 4, ec: 26, blocks: [[2, 24]] },
    { ver: 5, ec: 18, blocks: [[2, 15], [2, 16]] },
    { ver: 6, ec: 24, blocks: [[4, 19]] },
    { ver: 7, ec: 18, blocks: [[2, 14], [4, 15]] },
  ],
  H: [
    { ver: 1, ec: 17, blocks: [[1, 9]] },
    { ver: 2, ec: 28, blocks: [[1, 16]] },
    { ver: 3, ec: 22, blocks: [[2, 13]] },
    { ver: 4, ec: 16, blocks: [[4, 9]] },
    { ver: 5, ec: 22, blocks: [[2, 11], [2, 12]] },
    { ver: 6, ec: 28, blocks: [[4, 15]] },
    { ver: 7, ec: 26, blocks: [[4, 13], [1, 14]] },
  ],
};

function computeFormatBits(eccLevel: EccLevel, maskId: number): number {
  const eccBits: Record<EccLevel, number> = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };
  const data = (eccBits[eccLevel] << 3) | maskId;
  let d = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((d >>> i) & 1) d ^= 0x537 << (i - 10);
  }
  return ((data << 10) | d) ^ 0x5412;
}

function computeVersionBits(ver: number): number {
  let d = ver << 12;
  for (let i = 17; i >= 12; i--) {
    if ((d >>> i) & 1) d ^= 0x1f25 << (i - 12);
  }
  return (ver << 12) | d;
}

function totalDataBytes(spec: QrBlockSpec): number {
  return spec.blocks.reduce((sum, [cnt, d]) => sum + cnt * d, 0);
}

interface QrMatrixData {
  size: number;
  ver: number;
  ecc: EccLevel;
  grid: boolean[][];
  role: ModuleRole[][];
}

function buildQrData(text: string, preferredEcc: EccLevel = 'H'): QrMatrixData | null {
  const utf8 = new TextEncoder().encode(text);
  let chosenEcc: EccLevel = preferredEcc;
  let spec = QR_SPECS[preferredEcc].find((s) => utf8.length + 2 <= totalDataBytes(s));
  if (!spec) {
    for (const fallback of ['Q', 'M', 'L'] as EccLevel[]) {
      const f = QR_SPECS[fallback].find((s) => utf8.length + 2 <= totalDataBytes(s));
      if (f) {
        spec = f;
        chosenEcc = fallback;
        break;
      }
    }
  }
  if (!spec) return null;

  const cap = totalDataBytes(spec);
  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  push(0b0100, 4); // byte mode
  push(utf8.length, 8);
  for (const b of utf8) push(b, 8);
  const maxBits = cap * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(cap);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i * 8 + j];
    data[i] = byte;
  }
  const pad = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < data.length; i++, p++) data[i] = pad[p & 1];

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [cnt, dLen] of spec.blocks) {
    for (let c = 0; c < cnt; c++) {
      const blk = data.subarray(offset, offset + dLen);
      dataBlocks.push(blk);
      ecBlocks.push(rsCompute(blk, spec.ec));
      offset += dLen;
    }
  }

  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const codewords: number[] = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of dataBlocks) if (i < b.length) codewords.push(b[i]);
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const e of ecBlocks) codewords.push(e[i]);
  }

  const n = 17 + 4 * spec.ver;
  const grid: boolean[][] = Array.from({ length: n }, () => Array(n).fill(false));
  const role: ModuleRole[][] = Array.from({ length: n }, () => Array(n).fill('data'));
  const reserved: boolean[][] = Array.from({ length: n }, () => Array(n).fill(false));

  const setFixed = (r: number, c: number, v: boolean, kind: ModuleRole) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = v;
    reserved[r][c] = true;
    role[r][c] = kind;
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onRing = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFixed(r0 + dr, c0 + dc, onRing || inCore, 'finder');
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  const align = ALIGN_TABLE[spec.ver] || [];
  for (const r of align) {
    for (const c of align) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const edge = Math.max(Math.abs(dr), Math.abs(dc));
          setFixed(r + dr, c + dc, edge === 2 || edge === 0, 'align');
        }
      }
    }
  }

  for (let i = 8; i < n - 8; i++) {
    setFixed(6, i, i % 2 === 0, 'timing');
    setFixed(i, 6, i % 2 === 0, 'timing');
  }
  setFixed(n - 8, 8, true, 'dark');

  for (let i = 0; i <= 8; i++) {
    if (!reserved[8][i]) setFixed(8, i, false, 'format');
    if (!reserved[i][8]) setFixed(i, 8, false, 'format');
  }
  for (let i = n - 8; i < n; i++) setFixed(8, i, false, 'format');
  for (let i = n - 7; i < n; i++) setFixed(i, 8, false, 'format');

  if (spec.ver >= 7) {
    const vb = computeVersionBits(spec.ver);
    for (let i = 0; i < 18; i++) {
      const bit = ((vb >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = (i % 3) + n - 11;
      setFixed(a, b, bit, 'version');
      setFixed(b, a, bit, 'version');
    }
  }

  const dataBits: number[] = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1);
  }
  let bi = 0;
  let upward = true;
  const maskId = 0;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        const raw = bi < dataBits.length ? dataBits[bi++] : 0;
        const masked = ((r + c) & 1) === 0 ? raw ^ 1 : raw;
        grid[r][c] = masked === 1;
      }
    }
    upward = !upward;
  }

  const fmt = computeFormatBits(chosenEcc, maskId);
  const fbit = (idx: number) => ((fmt >>> idx) & 1) === 1;
  const c1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const c2 = [
    [n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8],
    [8, n - 8], [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1],
  ];
  for (let i = 0; i < 15; i++) {
    grid[c1[i][0]][c1[i][1]] = fbit(14 - i);
    grid[c2[i][0]][c2[i][1]] = fbit(14 - i);
  }

  return { size: n, ver: spec.ver, ecc: chosenEcc, grid, role };
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function subjectMaskFactor(nx: number, ny: number): number {
  const rx = 0.54;
  const ry = 0.56;
  const dist = Math.hypot(nx / rx, ny / ry);
  const feather = 0.288;
  if (dist <= 1 - feather * 0.5) return 1;
  if (dist >= 1 + feather * 0.5) return 0;
  const t = (dist - (1 - feather * 0.5)) / feather;
  return 1 - t * t * (3 - 2 * t);
}

/**
 * Renders an ISO/IEC 18004 QR code with the Parachute symbol woven underneath
 * a purple-gradient halftone-dot grid. Structural markers remain solid for fast scanning.
 */
export function renderParachuteQrToCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  logoImg: HTMLImageElement | null,
): boolean {
  const qr = buildQrData(text, 'H');
  if (!qr) return false;

  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  roundRectPath(ctx, 0, 0, W, H, Math.round(W * 0.04));
  ctx.fill();

  const quiet = 3.0;
  const mod = W / (qr.size + quiet * 2);
  const qrStart = quiet * mod;
  const qrPx = qr.size * mod;

  if (logoImg && logoImg.complete && logoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.96;
    ctx.filter = 'brightness(1.0) contrast(1.05) saturate(1.08)';
    const baseScale = Math.min((qrPx * 0.96) / logoImg.naturalWidth, (qrPx * 0.96) / logoImg.naturalHeight);
    const drawW = logoImg.naturalWidth * baseScale * 0.94;
    const drawH = logoImg.naturalHeight * baseScale * 0.94;
    ctx.drawImage(logoImg, W / 2 - drawW / 2, H / 2 - drawH / 2, drawW, drawH);
    ctx.restore();

    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, 0, W, H);
  }

  const inkFill = ctx.createLinearGradient(0, 0, W, H);
  inkFill.addColorStop(0, '#3b0764');
  inkFill.addColorStop(0.5, '#5b21b6');
  inkFill.addColorStop(1, '#7e22ce');

  const isStructural = (kind: ModuleRole) =>
    kind === 'finder' || kind === 'align' || kind === 'timing' || kind === 'dark';

  // Solid white backing behind corner finder patterns for reliable camera detection
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  const fpPad = mod * 0.45;
  const fpSize = mod * 7;
  const backings: [number, number][] = [
    [0, 0],
    [0, qr.size - 7],
    [qr.size - 7, 0],
  ];
  for (const [r0, c0] of backings) {
    roundRectPath(
      ctx,
      qrStart + c0 * mod - fpPad,
      qrStart + r0 * mod - fpPad,
      fpSize + fpPad * 2,
      fpSize + fpPad * 2,
      mod * 0.8,
    );
    ctx.fill();
  }

  const protectBoost = 0.62;
  const dotsBg = 0.94;
  const dotsSubject = 0.32;

  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      const dark = qr.grid[r][c];
      const kind = qr.role[r][c];
      const x = qrStart + c * mod;
      const y = qrStart + r * mod;
      const cx = x + mod / 2;
      const cy = y + mod / 2;

      if (isStructural(kind)) {
        if (dark) {
          ctx.fillStyle = inkFill;
          ctx.fillRect(x, y, mod + 0.35, mod + 0.35);
        } else if (kind === 'finder' || kind === 'align' || kind === 'timing') {
          ctx.fillStyle = 'rgba(255,255,255,0.90)';
          ctx.fillRect(x, y, mod + 0.35, mod + 0.35);
        }
        continue;
      }

      const nx = ((c + 0.5) / qr.size) * 2 - 1;
      const ny = ((r + 0.5) / qr.size) * 2 - 1;
      const m = subjectMaskFactor(nx, ny);
      const baseScale = dotsBg * (1 - m) + dotsSubject * m;
      const dSize = mod * Math.max(0.24, Math.min(0.96, baseScale + protectBoost * m * 0.24));

      if (dark) {
        ctx.fillStyle = inkFill;
        ctx.globalAlpha = Math.max(0.58, 1 - m * (1 - protectBoost) * 0.32);
        roundRectPath(ctx, cx - dSize / 2, cy - dSize / 2, dSize, dSize, dSize * 0.28);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        const haloAlpha = Math.min(0.86, 0.35 + (1 - m) * 0.40 + protectBoost * 0.26);
        ctx.fillStyle = `rgba(255,255,255,${haloAlpha.toFixed(2)})`;
        roundRectPath(ctx, cx - dSize / 2, cy - dSize / 2, dSize, dSize, dSize * 0.28);
        ctx.fill();
      }
    }
  }

  return true;
}
