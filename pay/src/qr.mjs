// Minimal QR Code encoder (byte mode, EC level M, versions 1-10), pure
// Node stdlib. Produces a PNG data URL. No third-party dependency.
//
// Reference: ISO/IEC 18004. Tables below are the standard RS block layout
// and alignment-coordinate tables for versions 1-10, level M.

import { deflateSync } from "node:zlib";

// --- GF(256) arithmetic -------------------------------------------------

const EXP = new Array(256);
const LOG = new Array(256);
for (let i = 0; i < 8; i += 1) EXP[i] = 1 << i;
for (let i = 8; i < 256; i += 1) {
  EXP[i] = EXP[i - 4] ^ EXP[i - 5] ^ EXP[i - 6] ^ EXP[i - 8];
}
for (let i = 0; i < 255; i += 1) LOG[EXP[i]] = i;

const gexp = (n) => {
  let k = n % 255;
  if (k < 0) k += 255;
  return EXP[k];
};
const glog = (n) => (n < 1 ? 0 : LOG[n]);

// RS block layout, level M: [count, totalCodewords, dataCodewords] repeated.
// Versions 1-10 only.
const RS_BLOCKS_M = [
  [[1, 26, 16]],
  [[1, 44, 28]],
  [[1, 70, 44]],
  [[2, 50, 32]],
  [[2, 67, 43]],
  [[4, 43, 27]],
  [[4, 49, 31]],
  [[2, 60, 38], [2, 61, 39]],
  [[3, 58, 36], [2, 59, 37]],
  [[4, 69, 43], [1, 70, 44]],
];

const ALIGN_POS = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const MASK_FUNCS = [
  (r, c) => (r + c) % 2 === 0,
  (r, c) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
  (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
  (r, c) => (((r * c) % 3 + (r + c) % 2) % 2) === 0,
];

// Reed-Solomon error correction polynomial for `ecCount` EC codewords.
function ecPolynomial(ecCount) {
  let poly = [1];
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gexp(glog(poly[j]) + i);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = ecPolynomial(ecCount);
  const buf = new Array(data.length + ecCount).fill(0);
  data.forEach((v, i) => { buf[i] = v; });
  for (let i = 0; i < data.length; i += 1) {
    const coef = buf[i];
    if (coef !== 0) {
      const ratio = glog(coef);
      for (let j = 0; j < gen.length; j += 1) {
        buf[i + j] ^= gexp(glog(gen[j]) + ratio);
      }
    }
  }
  return buf.slice(data.length);
}

function buildCodewords(version, dataBytes) {
  const layout = RS_BLOCKS_M[version - 1];
  const blocks = [];
  let totalData = 0;
  for (const [count, total, dc] of layout) {
    for (let k = 0; k < count; k += 1) {
      blocks.push({ total, dc });
      totalData += dc;
    }
  }
  if (dataBytes.length > totalData) {
    throw new Error(`payload too large for version ${version}`);
  }

  const dcBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  let maxEc = 0;
  for (const block of blocks) {
    const dc = dataBytes.slice(offset, offset + block.dc);
    offset += block.dc;
    const ecCount = block.total - block.dc;
    maxEc = Math.max(maxEc, ecCount);
    dcBlocks.push(dc);
    ecBlocks.push(rsRemainder(dc, ecCount));
  }

  const out = [];
  const maxDc = Math.max(...dcBlocks.map((b) => b.length));
  for (let i = 0; i < maxDc; i += 1) {
    for (const block of dcBlocks) if (i < block.length) out.push(block[i]);
  }
  for (let i = 0; i < maxEc; i += 1) {
    for (const block of ecBlocks) if (i < block.length) out.push(block[i]);
  }
  return out;
}

function encodePayload(payload) {
  const bytes = Buffer.from(payload, "utf8");
  let version = 1;
  for (; version <= 10; version += 1) {
    const layout = RS_BLOCKS_M[version - 1];
    let capacity = 0;
    for (const [count, , dc] of layout) capacity += count * dc;
    const countBits = version < 10 ? 8 : 16;
    const neededBits = 4 + countBits + bytes.length * 8;
    if (neededBits <= capacity * 8) break;
  }
  if (version > 10) throw new Error("payload exceeds supported QR capacity");

  const countBits = version < 10 ? 8 : 16;
  const layout = RS_BLOCKS_M[version - 1];
  let dataCapacity = 0;
  for (const [count, , dc] of layout) dataCapacity += count * dc;

  const bits = [];
  const put = (value, len) => {
    for (let i = 0; i < len; i += 1) bits.push((value >> (len - 1 - i)) & 1);
  };
  put(0b0100, 4); // byte mode
  put(bytes.length, countBits);
  for (const b of bytes) put(b, 8);
  // Terminator + byte padding per spec.
  if (bits.length + 4 <= dataCapacity * 8) put(0, 4);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < dataCapacity * 8) {
    put(padBytes[pi % 2], 8);
    pi += 1;
  }
  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
    dataBytes.push(b);
  }
  return { version, dataBytes, codewords: buildCodewords(version, dataBytes) };
}

// --- Matrix -------------------------------------------------------------

function makeMatrix(size) {
  return Array.from({ length: size }, () => new Array(size).fill(null));
}

function placeFinder(matrix, row, col) {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || cc < 0 || rr >= matrix.length || cc >= matrix.length) continue;
      const dark =
        (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
        (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
        (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      matrix[rr][cc] = dark;
    }
  }
}

function placeAlignment(matrix, row, col) {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      const dark = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0);
      matrix[row + r][col + c] = dark;
    }
  }
}

const G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | 1;
const G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);
const G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | 1;

function bchTypeInfo(data) {
  let d = data << 10;
  const g15Digits = 11;
  while (d.toString(2).length - g15Digits >= 0) {
    d ^= G15 << (d.toString(2).length - g15Digits);
  }
  return ((data << 10) | d) ^ G15_MASK;
}

function bchTypeNumber(data) {
  let d = data << 12;
  const g18Digits = 13;
  while (d.toString(2).length - g18Digits >= 0) {
    d ^= G18 << (d.toString(2).length - g18Digits);
  }
  return (data << 12) | d;
}

function placeTypeInfo(matrix, mask) {
  const size = matrix.length;
  // EC level M = 00.
  const bits = bchTypeInfo((0 << 3) | mask);
  for (let i = 0; i < 15; i += 1) {
    const dark = ((bits >> i) & 1) === 1;
    if (i < 6) matrix[i][8] = dark;
    else if (i < 8) matrix[i + 1][8] = dark;
    else matrix[size - 15 + i][8] = dark;
  }
  for (let i = 0; i < 15; i += 1) {
    const dark = ((bits >> i) & 1) === 1;
    if (i < 8) matrix[8][size - 1 - i] = dark;
    else if (i < 9) matrix[8][15 - i] = dark;
    else matrix[8][15 - i - 1] = dark;
  }
  matrix[size - 8][8] = true;
}

function buildMatrix(version, codewords, mask) {
  const size = version * 4 + 17;
  const m = makeMatrix(size);

  placeFinder(m, 0, 0);
  placeFinder(m, size - 7, 0);
  placeFinder(m, 0, size - 7);

  for (const row of ALIGN_POS[version - 1]) {
    for (const col of ALIGN_POS[version - 1]) {
      if (m[row][col] !== null) continue;
      placeAlignment(m, row, col);
    }
  }

  for (let r = 8; r < size - 8; r += 1) {
    if (m[r][6] === null) m[r][6] = r % 2 === 0;
  }
  for (let c = 8; c < size - 8; c += 1) {
    if (m[6][c] === null) m[6][c] = c % 2 === 0;
  }

  placeTypeInfo(m, mask);

  if (version >= 7) {
    const bits = bchTypeNumber(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >> i) & 1) === 1;
      m[Math.floor(i / 3)][(i % 3) + size - 11] = dark;
      m[(i % 3) + size - 11][Math.floor(i / 3)] = dark;
    }
  }

  // Data placement, zigzag from the bottom-right.
  const maskFn = MASK_FUNCS[mask];
  let inc = -1;
  let row = size - 1;
  let bitIndex = 7;
  let byteIndex = 0;

  const bitAt = () => {
    if (byteIndex >= codewords.length) return false;
    return ((codewords[byteIndex] >>> bitIndex) & 1) === 1;
  };
  const advance = () => {
    bitIndex -= 1;
    if (bitIndex === -1) { byteIndex += 1; bitIndex = 7; }
  };

  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    let cc = col;
    while (true) {
      for (let c = 0; c < 2; c += 1) {
        const cur = cc - c;
        if (m[row][cur] === null) {
          let dark = bitAt();
          if (maskFn(row, cur)) dark = !dark;
          m[row][cur] = dark;
          advance();
        }
      }
      row += inc;
      if (row < 0 || row >= size) {
        row -= inc;
        inc = -inc;
        break;
      }
    }
  }
  return m;
}

// --- Mask penalty -------------------------------------------------------

function penalty(matrix) {
  const n = matrix.length;
  let score = 0;

  // Rule 1: runs of five or more same-colored modules in a row/column.
  for (let i = 0; i < n; i += 1) {
    let runRow = 1;
    let runCol = 1;
    for (let j = 1; j < n; j += 1) {
      if (matrix[i][j] === matrix[i][j - 1]) runRow += 1;
      else { if (runRow >= 5) score += 3 + (runRow - 5); runRow = 1; }
      if (matrix[j][i] === matrix[j - 1][i]) runCol += 1;
      else { if (runCol >= 5) score += 3 + (runCol - 5); runCol = 1; }
    }
    if (runRow >= 5) score += 3 + (runRow - 5);
    if (runCol >= 5) score += 3 + (runCol - 5);
  }

  // Rule 2: 2x2 blocks of the same color.
  for (let r = 0; r < n - 1; r += 1) {
    for (let c = 0; c < n - 1; c += 1) {
      const d = matrix[r][c];
      if (d === matrix[r][c + 1] && d === matrix[r + 1][c] && d === matrix[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // Rule 3: finder-like patterns.
  const patternDark = [1, 0, 1, 1, 1, 0, 1];
  const patternLight = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n - 6; j += 1) {
      const rowSlice = matrix[i].slice(j, j + 7).map(Number);
      if (sameSeq(rowSlice, patternDark)) score += 40;
      if (j >= 4 && sameSeq(matrix[i].slice(j - 4, j + 3).map(Number), patternLight) &&
          sameSeq(rowSlice, patternDark)) score += 40;
      const colSlice = [];
      for (let k = 0; k < 7; k += 1) colSlice.push(Number(matrix[j + k][i]));
      if (sameSeq(colSlice, patternDark)) score += 40;
    }
  }

  // Rule 4: dark module proportion.
  let dark = 0;
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (matrix[r][c]) dark += 1;
  const ratio = (dark / (n * n)) * 100;
  score += Math.floor(Math.abs(ratio - 50) / 5) * 10;

  return score;
}

function sameSeq(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// --- PNG ----------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function matrixToPng(matrix, cellSize = 4, quietZone = 4) {
  const modules = matrix.length;
  const size = (modules + quietZone * 2) * cellSize;
  const pixels = Buffer.alloc(size * size);
  pixels.fill(255);

  for (let r = 0; r < modules; r += 1) {
    for (let c = 0; c < modules; c += 1) {
      if (!matrix[r][c]) continue;
      for (let y = 0; y < cellSize; y += 1) {
        for (let x = 0; x < cellSize; x += 1) {
          const py = (r + quietZone) * cellSize + y;
          const px = (c + quietZone) * cellSize + x;
          pixels[py * size + px] = 0;
        }
      }
    }
  }

  const scanlines = [];
  for (let y = 0; y < size; y += 1) {
    const row = Buffer.alloc(size + 1);
    row[0] = 0; // filter: none
    pixels.copy(row, 1, y * size, (y + 1) * size);
    scanlines.push(row);
  }
  const raw = Buffer.concat(scanlines);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

function pickMatrix(payload, { forceMask = null } = {}) {
  const { version, codewords } = encodePayload(payload);
  let bestMask = 0;
  let bestScore = Infinity;
  let bestMatrix = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const matrix = buildMatrix(version, codewords, mask);
    if (forceMask !== null) {
      if (mask === forceMask) return { matrix, version, mask };
      continue;
    }
    const score = penalty(matrix);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestMatrix = matrix;
    }
  }
  return { matrix: bestMatrix, version, mask: bestMask };
}

export function encodeQrDataUrl(payload, { cellSize = 4, forceMask = null } = {}) {
  const { matrix, version, mask } = pickMatrix(payload, { forceMask });
  return {
    dataUrl: matrixToPng(matrix, cellSize),
    version,
    mask,
    moduleCount: matrix.length,
  };
}

// Exported for tests: build the plain module matrix without PNG encoding.
export function encodeMatrix(payload, options = {}) {
  return pickMatrix(payload, options);
}

export const __debug = { RS_BLOCKS_M, ALIGN_POS };
