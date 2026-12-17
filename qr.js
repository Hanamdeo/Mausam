// Minimal ISO 18004 Byte-mode QR Code matrix generator (Versions 1-10, ECC Level M).

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function polyMul(p, q) {
  const res = new Uint8Array(p.length + q.length - 1);
  for (let i = 0; i < p.length; i++) {
    for (let j = 0; j < q.length; j++) {
      res[i + j] ^= gfMul(p[i], q[j]);
    }
  }
  return res;
}

function rsGenerator(degree) {
  let g = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    g = polyMul(g, new Uint8Array([1, EXP[i]]));
  }
  return g;
}

function rsRemainder(data, ecCount) {
  const gen = rsGenerator(ecCount);
  const work = new Uint8Array(data.length + ecCount);
  work.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = work[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        work[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return work.slice(data.length);
}

// Level M capacity & block tables for Versions 1..10:
// [version, dataCodewords, ecPerBlock, blocksGroup1, dataPerBlock1, blocksGroup2, dataPerBlock2, alignCoords]
const VERSION_SPECS = [
  [1, 16, 10, 1, 16, 0, 0, []],
  [2, 28, 16, 1, 28, 0, 0, [6, 18]],
  [3, 44, 26, 1, 44, 0, 0, [6, 22]],
  [4, 64, 18, 2, 32, 0, 0, [6, 26]],
  [5, 86, 24, 2, 43, 0, 0, [6, 30]],
  [6, 108, 16, 4, 27, 0, 0, [6, 34]],
  [7, 124, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 154, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 182, 22, 3, 36, 2, 37, [6, 26, 46]],
  [10, 216, 26, 4, 43, 1, 44, [6, 28, 50]],
];

function selectVersion(byteLen) {
  for (const spec of VERSION_SPECS) {
    const countBits = spec[0] >= 10 ? 16 : 8;
    const headerBits = 4 + countBits;
    const capacityBytes = Math.floor((spec[1] * 8 - headerBits) / 8);
    if (byteLen <= capacityBytes) return spec;
  }
  throw new Error('URL is too long for QR version 10 (M)');
}

function encodeCodewords(bytes, spec) {
  const [ver, totalData, ecPerBlock, g1Count, g1Data, g2Count, g2Data] = spec;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, ver >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalData * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(totalData);
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i + b];
    dataBytes[i >> 3] = v;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length >> 3, p = 0; i < totalData; i++, p++) {
    dataBytes[i] = padBytes[p & 1];
  }

  const blocks = [];
  let offset = 0;
  for (let i = 0; i < g1Count; i++) {
    const slice = dataBytes.slice(offset, offset + g1Data);
    offset += g1Data;
    blocks.push({ data: slice, ec: rsRemainder(slice, ecPerBlock) });
  }
  for (let i = 0; i < g2Count; i++) {
    const slice = dataBytes.slice(offset, offset + g2Data);
    offset += g2Data;
    blocks.push({ data: slice, ec: rsRemainder(slice, ecPerBlock) });
  }

  const interleaved = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of blocks) {
      if (i < blk.data.length) interleaved.push(blk.data[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of blocks) interleaved.push(blk.ec[i]);
  }
  return new Uint8Array(interleaved);
}

function buildMatrix(spec) {
  const [ver, , , , , , , align] = spec;
  const size = ver * 4 + 17;
  const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setFn = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mod[r][c] = val ? 1 : 0;
      reserved[r][c] = 1;
    }
  };

  const placeFinder = (row, col) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = row + r;
        const cc = col + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inBorder = r === -1 || r === 7 || c === -1 || c === 7;
        const onOuter = r === 0 || r === 6 || c === 0 || c === 6;
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setFn(rr, cc, !inBorder && (onOuter || inCenter));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, (i & 1) === 0);
    setFn(i, 6, (i & 1) === 0);
  }

  for (const ar of align) {
    for (const ac of align) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFn(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  setFn(4 * ver + 9, 8, 1);

  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }

  if (ver >= 7) {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        reserved[i][size - 11 + j] = 1;
        reserved[size - 11 + j][i] = 1;
      }
    }
  }

  return { size, mod, reserved };
}

function placeDataBits(size, mod, reserved, codewords) {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let dirUp = true;

  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = dirUp ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!reserved[r][c]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx++;
          }
          mod[r][c] = dark ? 1 : 0;
        }
      }
    }
    dirUp = !dirUp;
  }
}

function maskFn(id, r, c) {
  switch (id) {
    case 0: return ((r + c) & 1) === 0;
    case 1: return (r & 1) === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) & 1) === 0;
    case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
    case 6: return (((r * c) % 2 + (r * c) % 3) & 1) === 0;
    case 7: return (((r + c) % 2 + (r * c) % 3) & 1) === 0;
    default: return false;
  }
}

function formatBits(eccLevelBits, maskId) {
  const data = (eccLevelBits << 3) | maskId;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let bit = 14; bit >= 10; bit--) {
    if ((rem >>> bit) & 1) rem ^= poly << (bit - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function versionBits(ver) {
  let rem = ver << 12;
  const poly = 0b1111100100101;
  for (let bit = 17; bit >= 12; bit--) {
    if ((rem >>> bit) & 1) rem ^= poly << (bit - 12);
  }
  return (ver << 12) | rem;
}

function applyFormatAndVersion(size, mod, ver, maskId) {
  const fmt = formatBits(0b00, maskId); // Level M = 00
  for (let i = 0; i <= 5; i++) {
    const bit = (fmt >>> i) & 1;
    mod[i][8] = bit;
    mod[8][size - 1 - i] = bit;
  }
  mod[7][8] = (fmt >>> 6) & 1;
  mod[8][size - 7] = (fmt >>> 6) & 1;
  mod[8][8] = (fmt >>> 7) & 1;
  mod[8][size - 8] = (fmt >>> 7) & 1;
  mod[8][7] = (fmt >>> 8) & 1;
  mod[size - 7][8] = (fmt >>> 8) & 1;
  for (let i = 9; i < 15; i++) {
    const bit = (fmt >>> i) & 1;
    mod[8][14 - i] = bit;
    mod[size - 15 + i][8] = bit;
  }

  if (ver >= 7) {
    const vb = versionBits(ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >>> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      mod[r][c] = bit;
      mod[c][r] = bit;
    }
  }
}

function penaltyScore(size, mod) {
  let score = 0;

  for (let r = 0; r < size; r++) {
    let runRow = 1;
    let runCol = 1;
    for (let c = 1; c < size; c++) {
      if (mod[r][c] === mod[r][c - 1]) {
        runRow++;
        if (runRow === 5) score += 3;
        else if (runRow > 5) score += 1;
      } else {
        runRow = 1;
      }
      if (mod[c][r] === mod[c - 1][r]) {
        runCol++;
        if (runCol === 5) score += 3;
        else if (runCol > 5) score += 1;
      } else {
        runCol = 1;
      }
    }
  }

  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = mod[r][c];
      if (v === mod[r][c + 1] && v === mod[r + 1][c] && v === mod[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  const matchesPattern = (arr, idx) => {
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    let ok1 = true;
    let ok2 = true;
    for (let k = 0; k < 11; k++) {
      if (arr[idx + k] !== p1[k]) ok1 = false;
      if (arr[idx + k] !== p2[k]) ok2 = false;
    }
    return ok1 || ok2;
  };

  const colBuf = new Int8Array(size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) colBuf[c] = mod[c][r];
    for (let c = 0; c <= size - 11; c++) {
      if (matchesPattern(mod[r], c)) score += 40;
      if (matchesPattern(colBuf, c)) score += 40;
    }
  }

  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (mod[r][c]) darkCount++;
    }
  }
  const pct = (darkCount * 100) / (size * size);
  const prev5 = Math.floor(pct / 5) * 5;
  const next5 = Math.ceil(pct / 5) * 5;
  score += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5) * 10;

  return score;
}

export function createQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  const spec = selectVersion(bytes.length);
  const ver = spec[0];
  const codewords = encodeCodewords(bytes, spec);
  const { size, mod, reserved } = buildMatrix(spec);
  placeDataBits(size, mod, reserved, codewords);

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = null;

  for (let maskId = 0; maskId < 8; maskId++) {
    const candidate = mod.map((row, r) => row.map((val, c) => (reserved[r][c] ? val : val ^ (maskFn(maskId, r, c) ? 1 : 0))));
    applyFormatAndVersion(size, candidate, ver, maskId);
    const s = penaltyScore(size, candidate);
    if (s < bestScore) {
      bestScore = s;
      bestMask = maskId;
      bestGrid = candidate;
    }
  }

  return { size, version: ver, mask: bestMask, modules: bestGrid };
}

export function renderQrToCanvas(canvas, text, options = {}) {
  const { size = 260, quiet = 4, darkColor = '#0a0e13', lightColor = '#ffffff' } = options;
  const qr = createQrMatrix(text);
  const total = qr.size + quiet * 2;
  const scale = Math.max(4, Math.floor(size / total));
  const pxSize = total * scale;

  canvas.width = pxSize;
  canvas.height = pxSize;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = lightColor;
  ctx.fillRect(0, 0, pxSize, pxSize);
  ctx.fillStyle = darkColor;

  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) {
        ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
      }
    }
  }
  return qr;
}
