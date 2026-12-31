/** A proportion with its 95% Wilson score interval. Null rate when there is nothing to divide by. */
export type Rate = { k: number; n: number; rate: number | null; lo: number | null; hi: number | null };

const Z = 1.959964;

/**
 * Wilson score interval. Unlike the normal approximation it stays inside 0..1
 * and is usable for small n and for 0 or n successes.
 */
export function rate(k: number, n: number): Rate {
  if (n <= 0) return { k, n: 0, rate: null, lo: null, hi: null };
  const p = k / n;
  const z2 = Z * Z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  const round = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;
  return { k, n, rate: round(p), lo: k === 0 ? 0 : round(centre - half), hi: k === n ? 1 : round(centre + half) };
}

export const percent = (value: number | null, digits = 1): string => (value === null ? "n/a" : `${(value * 100).toFixed(digits)}%`);
/** "83.1% (74/89, 95% CI 73.9% to 89.5%)" */
export const describeRate = (r: Rate): string => (r.rate === null ? "n/a (0 cases)" : `${percent(r.rate)} (${r.k}/${r.n}, 95% CI ${percent(r.lo)} to ${percent(r.hi)})`);

/** Nearest-rank percentile of a list of numbers; null for an empty list. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}
