import { describe, expect, it } from "vitest";
import { QR_MAX_BYTES, qrModules, qrSvgPath } from "../src/qr";

/**
 * Reads a code back the way a scanner does, sharing nothing with the
 * generator: format bits, version, unmasking, the zigzag, de-interleaving,
 * and the error correction, whose syndromes must all be zero.
 */
const ECC_M: Record<number, { ecc: number; sizes: number[] }> = {
  1: { ecc: 10, sizes: [16] }, 2: { ecc: 16, sizes: [28] }, 3: { ecc: 26, sizes: [44] }, 4: { ecc: 18, sizes: [32, 32] }, 5: { ecc: 24, sizes: [43, 43] },
  6: { ecc: 16, sizes: [27, 27, 27, 27] }, 7: { ecc: 18, sizes: [31, 31, 31, 31] }, 8: { ecc: 22, sizes: [38, 38, 39, 39] }, 9: { ecc: 22, sizes: [36, 36, 36, 37, 37] }, 10: { ecc: 26, sizes: [43, 43, 43, 43, 44] },
};
const CENTRES: Record<number, number[]> = { 1: [], 2: [18], 3: [22], 4: [26], 5: [30], 6: [34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

const times = (a: number, b: number): number => {
  let product = 0;
  for (let i = 0; i < 8; i++) {
    if ((b >> i) & 1) product ^= a << i;
  }
  for (let bit = 15; bit >= 8; bit--) if ((product >> bit) & 1) product ^= 0x11d << (bit - 8);
  return product;
};

function decode(m: boolean[][]): { text: string; version: number; mask: number } {
  const n = m.length;
  const version = (n - 17) / 4;
  const at = (x: number, y: number) => (m[y]![x] ? 1 : 0);
  // The two copies of the format must agree; the first five bits (unmasked) are level and mask.
  const first = [0, 1, 2, 3, 4, 5, 7, 8].map((x) => at(x, 8)).concat([7, 5, 4, 3, 2, 1, 0].map((y) => at(8, y)));
  const second = [1, 2, 3, 4, 5, 6, 7].map((k) => at(8, n - k)).concat([8, 7, 6, 5, 4, 3, 2, 1].map((k) => at(n - k, 8)));
  expect(second).toEqual(first);
  const plain = first.map((bit, i) => bit ^ [1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0][i]!);
  expect(plain.slice(0, 2)).toEqual([0, 0]); // level M
  const mask = plain[2]! * 4 + plain[3]! * 2 + plain[4]!;
  const flip = [
    (i: number, j: number) => (i + j) % 2, (i: number) => i % 2, (_i: number, j: number) => j % 3, (i: number, j: number) => (i + j) % 3,
    (i: number, j: number) => ((i >> 1) + Math.floor(j / 3)) % 2, (i: number, j: number) => ((i * j) % 2) + ((i * j) % 3),
    (i: number, j: number) => (((i * j) % 2) + ((i * j) % 3)) % 2, (i: number, j: number) => (((i + j) % 2) + ((i * j) % 3)) % 2,
  ][mask]!;
  const reserved = (x: number, y: number): boolean => {
    if (x === 6 || y === 6) return true;
    if ((x < 9 && y < 9) || (x < 9 && y > n - 9) || (x > n - 9 && y < 9)) return true;
    if (version >= 7 && ((x < 6 && y > n - 12) || (y < 6 && x > n - 12))) return true;
    const centres = CENTRES[version]!;
    const all = version >= 7 ? centres.flatMap((a) => centres.map((b) => [a, b])).filter(([a, b]) => !(a === 6 && (b === 6 || b === n - 7)) && !(b === 6 && a === n - 7)) : centres.map((c) => [c, c]);
    return all.some(([a, b]) => Math.abs(x - a!) <= 2 && Math.abs(y - b!) <= 2);
  };
  const bits: number[] = [];
  let up = true;
  for (let x = n - 1; x > 0; x -= 2) {
    if (x === 6) x--;
    for (let k = 0; k < n; k++) {
      const y = up ? n - 1 - k : k;
      for (const c of [x, x - 1]) if (!reserved(c, y)) bits.push(at(c, y) ^ (flip(y, c) === 0 ? 1 : 0));
    }
    up = !up;
  }
  const words = Array.from({ length: bits.length >> 3 }, (_, i) => Number.parseInt(bits.slice(i * 8, i * 8 + 8).join(""), 2));
  const { ecc, sizes } = ECC_M[version]!;
  const blocks: number[][] = sizes.map(() => []);
  let next = 0;
  for (let i = 0; i < Math.max(...sizes); i++) sizes.forEach((size, b) => { if (i < size) blocks[b]!.push(words[next++]!); });
  const data = blocks.map((block) => [...block]);
  for (let i = 0; i < ecc; i++) blocks.forEach((block) => block.push(words[next++]!));
  expect(words.length).toBe(next);
  for (const block of blocks) {
    let root = 1;
    for (let i = 0; i < ecc; i++) {
      expect(block.reduce((sum, word) => times(sum, root) ^ word, 0)).toBe(0);
      root = times(root, 2);
    }
  }
  const stream = data.flat().map((word) => word.toString(2).padStart(8, "0")).join("");
  expect(stream.slice(0, 4)).toBe("0100");
  const lengthBits = version < 10 ? 8 : 16;
  const length = Number.parseInt(stream.slice(4, 4 + lengthBits), 2);
  const start = 4 + lengthBits;
  return { text: new TextDecoder().decode(Uint8Array.from({ length }, (_, i) => Number.parseInt(stream.slice(start + i * 8, start + i * 8 + 8), 2))), version, mask };
}

describe("QR codes", () => {
  it("read back as the text that went in, at every length and version used", () => {
    const versions = new Set<number>();
    for (let length = 1; length <= QR_MAX_BYTES; length += 3) {
      const text = Array.from({ length }, (_, i) => String.fromCharCode(33 + ((i * 37 + length * 11) % 90))).join("");
      const read = decode(qrModules(text));
      expect(read.text).toBe(text);
      versions.add(read.version);
    }
    expect([...versions].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("carry an authenticator address, accents and all", () => {
    for (const text of ["otpauth://totp/Inbox%20app:dana%40acme.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Inbox%20app&algorithm=SHA1&digits=6&period=30", "Zoë & 東京", ""]) expect(decode(qrModules(text)).text).toBe(text);
  });

  it("refuse a text that does not fit, and draw inside a light border", () => {
    expect(decode(qrModules("x".repeat(QR_MAX_BYTES))).version).toBe(10);
    expect(() => qrModules("x".repeat(QR_MAX_BYTES + 1))).toThrow(/Too long/);
    const { path, size } = qrSvgPath("hello");
    expect(size).toBe(29);
    const drawn = new Set<string>();
    for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) for (let i = 0; i < Number(width); i++) drawn.add(`${Number(x) + i - 4},${Number(y) - 4}`);
    qrModules("hello").forEach((row, y) => row.forEach((dark, x) => expect(drawn.has(`${x},${y}`)).toBe(dark)));
  });
});
