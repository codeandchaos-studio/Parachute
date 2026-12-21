// Compact self-contained QR Code matrix generator (Byte mode, ECC level L, versions 1-6).
// Zero external dependencies and zero network requests.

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

interface VersionSpec {
  ver: number;
  size: number;
  dataCodewords: number;
  ecCodewords: number;
  align: number[];
}

const SPECS: VersionSpec[] = [
  { ver: 1, size: 21, dataCodewords: 19, ecCodewords: 7, align: [] },
  { ver: 2, size: 25, dataCodewords: 34, ecCodewords: 10, align: [6, 18] },
  { ver: 3, size: 29, dataCodewords: 55, ecCodewords: 15, align: [6, 22] },
  { ver: 4, size: 33, dataCodewords: 80, ecCodewords: 20, align: [6, 26] },
  { ver: 5, size: 37, dataCodewords: 108, ecCodewords: 26, align: [6, 30] },
  { ver: 6, size: 41, dataCodewords: 136, ecCodewords: 18, align: [6, 34] },
];

function encodeBytes(text: string): { spec: VersionSpec; codewords: Uint8Array } | null {
  const utf8 = new TextEncoder().encode(text);
  const spec = SPECS.find((s) => utf8.length + 2 <= s.dataCodewords);
  if (!spec) return null;

  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  push(0b0100, 4); // byte mode
  push(utf8.length, 8);
  for (const b of utf8) push(b, 8);
  const maxBits = spec.dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i * 8 + j];
    data[i] = byte;
  }
  const pad = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < data.length; i++, p++) data[i] = pad[p & 1];

  // Version 6 uses 2 EC blocks of 68 data + 18 ec codewords
  if (spec.ver === 6) {
    const b1 = data.subarray(0, 68);
    const b2 = data.subarray(68, 136);
    const ec1 = rsCompute(b1, 18);
    const ec2 = rsCompute(b2, 18);
    const out = new Uint8Array(136 + 36);
    let idx = 0;
    for (let i = 0; i < 68; i++) {
      out[idx++] = b1[i];
      out[idx++] = b2[i];
    }
    for (let i = 0; i < 18; i++) {
      out[idx++] = ec1[i];
      out[idx++] = ec2[i];
    }
    return { spec, codewords: out };
  }

  const ec = rsCompute(data, spec.ecCodewords);
  const out = new Uint8Array(data.length + ec.length);
  out.set(data, 0);
  out.set(ec, data.length);
  return { spec, codewords: out };
}

function buildMatrix(text: string): boolean[][] | null {
  const encoded = encodeBytes(text);
  if (!encoded) return null;
  const { spec, codewords } = encoded;
  const n = spec.size;
  const grid: (boolean | null)[][] = Array.from({ length: n }, () => Array(n).fill(null));
  const reserved: boolean[][] = Array.from({ length: n }, () => Array(n).fill(false));

  const setFixed = (r: number, c: number, v: boolean) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = v;
    reserved[r][c] = true;
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onRing = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFixed(r, c, onRing || inCore);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  for (const r of spec.align) {
    for (const c of spec.align) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const edge = Math.max(Math.abs(dr), Math.abs(dc));
          setFixed(r + dr, c + dc, edge === 2 || edge === 0);
        }
      }
    }
  }

  for (let i = 8; i < n - 8; i++) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }
  setFixed(n - 8, 8, true);

  // Reserve format info strips
  for (let i = 0; i <= 8; i++) {
    if (!reserved[8][i]) setFixed(8, i, false);
    if (!reserved[i][8]) setFixed(i, 8, false);
  }
  for (let i = n - 8; i < n; i++) setFixed(8, i, false);
  for (let i = n - 7; i < n; i++) setFixed(i, 8, false);

  // Place data bits with mask 0 ((r + c) % 2 === 0)
  const bits: number[] = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) bits.push((cw >>> i) & 1);
  }
  let bi = 0;
  let upward = true;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        const rawBit = bi < bits.length ? bits[bi++] : 0;
        const masked = ((r + c) & 1) === 0 ? rawBit ^ 1 : rawBit;
        grid[r][c] = masked === 1;
      }
    }
    upward = !upward;
  }

  // Format bits for ECC L (01) + Mask 0 (000) -> 0x77C4 (111011111000100)
  const fmt = 0x77c4;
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

  return grid.map((row) => row.map((cell) => Boolean(cell)));
}

export function renderQrPath(text: string): { size: number; path: string } | null {
  const mat = buildMatrix(text);
  if (!mat) return null;
  const n = mat.length;
  const quiet = 2;
  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) {
        parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  return { size: n + quiet * 2, path: parts.join('') };
}
