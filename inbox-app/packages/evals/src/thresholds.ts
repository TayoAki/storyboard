/** The settings the sweep tries: 0.50, 0.55, ... 0.95. */
export const THRESHOLDS: number[] = Array.from({ length: 10 }, (_, index) => Math.round((0.5 + index * 0.05) * 100) / 100);
