const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const whole = new Intl.NumberFormat("en");

/** "2026-06-09" → "9 Jun". */
export function shortDay(day: string): string {
  const [, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]}`;
}

export const count = (value: number) => whole.format(value);

/** A share as a percentage, or a dash when there is nothing to divide by. */
export function percent(part: number, total: number): string {
  if (total <= 0) return "–";
  const value = (part / total) * 100;
  return `${value > 0 && value < 1 ? "<1" : Math.round(value)}%`;
}

export const ratePercent = (rate: number | null) => (rate === null ? "–" : percent(rate, 1));

/** US dollars with enough digits to show very small amounts. */
export function dollars(value: number): string {
  if (value === 0) return "$0.00";
  const digits = value >= 1 ? 2 : value >= 0.01 ? 3 : 5;
  return `$${value.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
}

export function duration(from: Date, to = new Date()): string {
  const seconds = Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));
  if (seconds < 60) return `${seconds} seconds`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} minutes`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)} hours`;
  return `${(seconds / 86400).toFixed(1)} days`;
}
