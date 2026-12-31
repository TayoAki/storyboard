/**
 * A small QR code generator (ISO/IEC 18004): text as bytes, error correction
 * level M, versions 1 to 10 (up to 213 bytes), which is more than an
 * authenticator address needs. Pure; returns the modules, true for dark.
 * packages/core/test/qr.test.ts reads the result back with a decoder of its own.
 */

/** For level M, by version: error correction bytes per block, then [blocks, data bytes per block] groups. */
const BLOCKS: Record<number, { ecc: number; groups: [number, number][] }> = {
  1: { ecc: 10, groups: [[1, 16]] },
  2: { ecc: 16, groups: [[1, 28]] },
  3: { ecc: 26, groups: [[1, 44]] },
  4: { ecc: 18, groups: [[2, 32]] },
  5: { ecc: 24, groups: [[2, 43]] },
  6: { ecc: 16, groups: [[4, 27]] },
  7: { ecc: 18, groups: [[4, 31]] },
  8: { ecc: 22, groups: [[2, 38], [2, 39]] },
  9: { ecc: 22, groups: [[3, 36], [2, 37]] },
  10: { ecc: 26, groups: [[4, 43], [1, 44]] },
};
const ALIGNMENT: Record<number, number[]> = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};
export const QR_MAX_BYTES = 213;

const dataBytes = (version: number) => BLOCKS[version]!.groups.reduce((sum, [count, size]) => sum + count * size, 0);
const lengthBits = (version: number) => (version < 10 ? 8 : 16);

// Arithmetic in GF(256) with the polynomial QR codes use.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, value = 1; i < 255; i++) {
  EXP[i] = value;
  LOG[value] = i;
  value <<= 1;
  if (value & 256) value ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
const multiply = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);

function errorCorrection(data: number[], count: number): number[] {
  let generator = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array<number>(generator.length + 1).fill(0);
    generator.forEach((value, at) => {
      next[at] = next[at]! ^ value;
      next[at + 1] = next[at + 1]! ^ multiply(value, EXP[i]!);
    });
    generator = next;
  }
  const rest = [...data, ...new Array<number>(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i]!;
    if (lead !== 0) generator.forEach((value, at) => { rest[i + at] = rest[i + at]! ^ multiply(value, lead); });
  }
  return rest.slice(data.length);
}

/** Mode, length, data and padding, split into blocks, with error correction, interleaved. */
function codewords(bytes: Uint8Array, version: number): number[] {
  const capacity = dataBytes(version);
  const bits: number[] = [];
  const put = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(0b0100, 4);
  put(bytes.length, lengthBits(version));
  for (const byte of bytes) put(byte, 8);
  put(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(Number.parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  const { ecc, groups } = BLOCKS[version]!;
  const blocks: { data: number[]; ecc: number[] }[] = [];
  let at = 0;
  for (const [count, size] of groups) {
    for (let i = 0; i < count; i++, at += size) {
      const block = data.slice(at, at + size);
      blocks.push({ data: block, ecc: errorCorrection(block, ecc) });
    }
  }
  const out: number[] = [];
  const longest = Math.max(...blocks.map((block) => block.data.length));
  for (let i = 0; i < longest; i++) for (const block of blocks) if (i < block.data.length) out.push(block.data[i]!);
  for (let i = 0; i < ecc; i++) for (const block of blocks) out.push(block.ecc[i]!);
  return out;
}

/** The remainder of `value` shifted up, by a generator polynomial: how format and version bits are protected. */
function remainder(value: number, generator: number, degree: number): number {
  let rest = value << degree;
  for (let bit = 31 - Math.clz32(rest); rest !== 0 && bit >= degree; bit = 31 - Math.clz32(rest)) rest ^= generator << (bit - degree);
  return rest;
}

type Grid = { dark: boolean[][]; fixed: boolean[][]; size: number };

function framework(version: number): Grid {
  const size = 17 + 4 * version;
  const make = () => Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const grid: Grid = { dark: make(), fixed: make(), size };
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    grid.dark[y]![x] = dark;
    grid.fixed[y]![x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
    }
  }
  const centres = ALIGNMENT[version]!;
  const last = centres.length - 1;
  centres.forEach((cy, row) => centres.forEach((cx, column) => {
    if ((row === 0 && column === 0) || (row === 0 && column === last) || (row === last && column === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  writeFormat(grid, 0);
  if (version >= 7) {
    const bits = (version << 12) | remainder(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const near = Math.floor(i / 3);
      const far = size - 11 + (i % 3);
      set(far, near, dark);
      set(near, far, dark);
    }
  }
  return grid;
}

/** Error correction level M is 00, so the five format bits are the mask alone. Written twice, as the standard asks. */
function writeFormat(grid: Grid, mask: number): void {
  const { size } = grid;
  const bits = ((mask << 10) | remainder(mask, 0x537, 10)) ^ 0x5412;
  const set = (x: number, y: number, i: number) => {
    grid.dark[y]![x] = ((bits >>> i) & 1) === 1;
    grid.fixed[y]![x] = true;
  };
  for (let i = 0; i <= 5; i++) set(8, i, i);
  set(8, 7, 6);
  set(8, 8, 7);
  set(7, 8, 8);
  for (let i = 9; i < 15; i++) set(14 - i, 8, i);
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, i);
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, i);
  grid.dark[size - 8]![8] = true; // always dark
  grid.fixed[size - 8]![8] = true;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Data runs in two-module columns from the bottom right, up and down in turn, skipping the timing column. */
function place(grid: Grid, words: number[]): void {
  const { size } = grid;
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (grid.fixed[y]![x]) continue;
        grid.dark[y]![x] = bit < words.length * 8 && ((words[bit >>> 3]! >>> (7 - (bit & 7))) & 1) === 1;
        bit++;
      }
    }
  }
}

/** The standard's four penalties: long runs, solid squares, patterns like a finder, and an uneven share of dark modules. */
function penalty(dark: boolean[][]): number {
  const size = dark.length;
  let score = 0;
  const line = (cell: (i: number) => boolean) => {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && cell(i) === cell(i - 1)) run++;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    for (let i = 0; i + 7 <= size; i++) {
      if (![1, 0, 1, 1, 1, 0, 1].every((want, k) => cell(i + k) === (want === 1))) continue;
      const light = (from: number) => Array.from({ length: 4 }, (_, k) => from + k).every((k) => k < 0 || k >= size || !cell(k));
      if (light(i - 4) || light(i + 7)) score += 40;
    }
  };
  let count = 0;
  for (let i = 0; i < size; i++) {
    line((k) => dark[i]![k]!);
    line((k) => dark[k]![i]!);
    for (let k = 0; k < size; k++) {
      if (dark[i]![k]) count++;
      if (i > 0 && k > 0 && dark[i]![k] === dark[i - 1]![k] && dark[i]![k] === dark[i]![k - 1] && dark[i]![k] === dark[i - 1]![k - 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((count * 100) / (size * size) - 50) / 5) * 10;
}

/** The modules of a QR code for `text`, row by row, true for dark, without the light border. Throws when it is too long. */
export function qrModules(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = Object.keys(BLOCKS).map(Number).find((v) => 4 + lengthBits(v) + bytes.length * 8 <= dataBytes(v) * 8);
  if (!version) throw new Error(`Too long for a QR code here: ${bytes.length} bytes, at most ${QR_MAX_BYTES}`);
  const words = codewords(bytes, version);
  let best: { dark: boolean[][]; score: number } | null = null;
  for (let mask = 0; mask < MASKS.length; mask++) {
    const grid = framework(version);
    place(grid, words);
    for (let y = 0; y < grid.size; y++) for (let x = 0; x < grid.size; x++) if (!grid.fixed[y]![x] && MASKS[mask]!(x, y)) grid.dark[y]![x] = !grid.dark[y]![x];
    writeFormat(grid, mask);
    const score = penalty(grid.dark);
    if (!best || score < best.score) best = { dark: grid.dark, score };
  }
  return best!.dark;
}

/** The dark modules as one SVG path, with the four-module light border the standard asks for around it. */
export function qrSvgPath(text: string): { path: string; size: number } {
  const modules = qrModules(text);
  let path = "";
  modules.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let width = 1;
      while (row[x + width]) width++;
      path += `M${x + 4} ${y + 4}h${width}v1h-${width}z`;
      x += width;
    }
  });
  return { path, size: modules.length + 8 };
}
