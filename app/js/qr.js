/*
 * A small QR code encoder: byte mode, error correction level M, versions 1 to 10 (up to 213 bytes), which is
 * all the pairing link needs. window.MugarQR.encode(text) returns { size, dark(row, col) } or null when the
 * text does not fit. No dependencies.
 */
(function () {
  'use strict';
  // per version: [error correction codewords per block, blocks in group 1, data codewords each, blocks in group 2, data codewords each]
  const BLOCKS = [null, [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  // GF(256) tables for Reed-Solomon
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  function rsRemainder(data, count) {
    let gen = [1];
    for (let i = 0; i < count; i++) {
      const next = new Array(gen.length + 1).fill(0);
      for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= gen[j] ? EXP[LOG[gen[j]] + i] : 0; }
      gen = next;
    }
    const rem = new Array(count).fill(0);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem.shift();
      rem.push(0);
      if (factor) for (let j = 0; j < count; j++) rem[j] ^= EXP[LOG[gen[j + 1]] + LOG[factor]];
    }
    return rem;
  }
  function utf8(text) {
    return Array.from(new TextEncoder().encode(text));
  }
  function bch(value, poly, bits) {
    let rem = value << bits;
    const top = 1 << bits;
    for (let i = 31 - Math.clz32(rem); i >= bits; i = 31 - Math.clz32(rem)) { rem ^= poly << (i - bits); if (rem < top) break; }
    return rem;
  }

  function encode(text) {
    const bytes = utf8(String(text));
    let version = 0;
    for (let v = 1; v <= 10; v++) {
      const b = BLOCKS[v], room = b[1] * b[2] + b[3] * b[4];
      if (bytes.length + (v < 10 ? 2 : 3) <= room) { version = v; break; }   // mode (4 bits) + length (8 or 16) + data, in whole bytes
    }
    if (!version) return null;
    const spec = BLOCKS[version], dataCount = spec[1] * spec[2] + spec[3] * spec[4];

    // data bits: mode 0100, length, bytes, terminator, padding
    const bits = [];
    const put = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
    put(4, 4); put(bytes.length, version < 10 ? 8 : 16);
    bytes.forEach(b => put(b, 8));
    for (let i = 0; i < 4 && bits.length < dataCount * 8; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data.push(b); }
    for (let pad = 0xec; data.length < dataCount; pad ^= 0xec ^ 0x11) data.push(pad);

    // blocks, each with its error correction, then interleaved
    const blocks = [], ecs = [];
    let at = 0;
    for (let g = 0; g < 2; g++) for (let i = 0; i < spec[1 + g * 2]; i++) {
      const block = data.slice(at, at + spec[2 + g * 2]); at += block.length;
      blocks.push(block); ecs.push(rsRemainder(block, spec[0]));
    }
    const stream = [];
    for (let i = 0; i < 45; i++) blocks.forEach(b => { if (i < b.length) stream.push(b[i]); });
    for (let i = 0; i < spec[0]; i++) ecs.forEach(e => stream.push(e[i]));

    // the grid: function patterns first (and which cells they own)
    const size = 17 + 4 * version, grid = [], owned = [];
    for (let r = 0; r < size; r++) { grid.push(new Uint8Array(size)); owned.push(new Uint8Array(size)); }
    const set = (r, c, dark) => { if (r >= 0 && r < size && c >= 0 && c < size) { grid[r][c] = dark ? 1 : 0; owned[r][c] = 1; } };
    const finder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(r0 + r, c0 + c, ring <= 1 || ring === 3);
      }
    };
    finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
    const centres = ALIGN[version];
    centres.forEach(r => centres.forEach(c => {
      if (owned[r][c]) return;   // would sit on a finder
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }));
    for (let i = 8; i < size - 8; i++) { if (!owned[6][i]) set(6, i, i % 2 === 0); if (!owned[i][6]) set(i, 6, i % 2 === 0); }
    set(size - 8, 8, true);   // the dark module
    // format cells are reserved now and written once the mask is chosen
    for (let i = 0; i < 9; i++) { if (!owned[8][i]) set(8, i, false); if (!owned[i][8]) set(i, 8, false); }
    for (let i = 0; i < 8; i++) { set(8, size - 1 - i, false); set(size - 1 - i, 8, false); }
    set(size - 8, 8, true);
    if (version >= 7) {
      const info = (version << 12) | bch(version, 0x1f25, 12);
      for (let i = 0; i < 18; i++) {
        const dark = (info >> i) & 1, a = Math.floor(i / 3), b = size - 11 + (i % 3);
        set(a, b, dark); set(b, a, dark);
      }
    }

    // data, in the zigzag from the bottom right
    let bit = 0;
    const total = stream.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const up = ((size - 1 - right + (right < 6 ? 1 : 0)) / 2) % 2 === 0;   // columns alternate direction
        const r = up ? size - 1 - step : step;
        for (let k = 0; k < 2; k++) {
          const c = right - k;
          if (owned[r][c]) continue;
          grid[r][c] = bit < total ? (stream[bit >> 3] >> (7 - (bit & 7))) & 1 : 0;
          bit++;
        }
      }
    }

    // mask: try all eight, keep the one with the lowest penalty
    const MASKS = [(r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
      (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];
    function build(mask) {
      const out = grid.map(row => Uint8Array.from(row));
      for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!owned[r][c] && MASKS[mask](r, c)) out[r][c] ^= 1;
      const format = ((mask << 10) | bch(mask, 0x537, 10)) ^ 0x5412;   // level M is 00, so the five data bits are the mask alone
      for (let i = 0; i < 15; i++) {
        const dark = (format >> i) & 1;
        // first copy: around the top-left finder
        if (i < 6) out[i][8] = dark; else if (i < 8) out[i + 1][8] = dark; else out[8][i === 8 ? 7 : 14 - i] = dark;
        // second copy: split between the other two finders
        if (i < 8) out[8][size - 1 - i] = dark; else out[size - 15 + i][8] = dark;
      }
      return out;
    }
    function penalty(m) {
      let score = 0, dark = 0;
      for (let r = 0; r < size; r++) {
        let runR = 1, runC = 1;
        for (let c = 0; c < size; c++) {
          dark += m[r][c];
          if (c) {
            if (m[r][c] === m[r][c - 1]) { runR++; if (runR === 5) score += 3; else if (runR > 5) score++; } else runR = 1;
            if (m[c][r] === m[c - 1][r]) { runC++; if (runC === 5) score += 3; else if (runC > 5) score++; } else runC = 1;
          }
          if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3;
        }
      }
      return score + Math.floor(Math.abs(dark * 20 / (size * size) - 10)) * 10;
    }
    let best = null, low = Infinity;
    for (let mask = 0; mask < 8; mask++) { const m = build(mask), p = penalty(m); if (p < low) { low = p; best = m; } }
    return { size, version, dark: (r, c) => best[r][c] === 1 };
  }

  const api = { encode };
  if (typeof window !== 'undefined') window.MugarQR = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
