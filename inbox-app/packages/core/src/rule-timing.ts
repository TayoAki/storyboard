import type { CancelCondition } from "./types";

export type DelayUnit = "minutes" | "hours" | "days";
export const UNIT_MINUTES: Record<DelayUnit, number> = { minutes: 1, hours: 60, days: 1440 };

/** The largest unit that divides the delay evenly: 2880 is 2 days, 90 stays 90 minutes. */
export function splitDelay(minutes: number): { amount: number; unit: DelayUnit } {
  if (minutes > 0 && minutes % UNIT_MINUTES.days === 0) return { amount: minutes / UNIT_MINUTES.days, unit: "days" };
  if (minutes > 0 && minutes % UNIT_MINUTES.hours === 0) return { amount: minutes / UNIT_MINUTES.hours, unit: "hours" };
  return { amount: minutes, unit: "minutes" };
}

/** "3 days", "1 hour". */
export function describeDelay(minutes: number): string {
  const { amount, unit } = splitDelay(minutes);
  return `${amount} ${amount === 1 ? unit.slice(0, -1) : unit}`;
}

const CANCEL_WORDS: Record<CancelCondition, string> = { replied: "replied to it", starred: "starred it", read: "read it" };

/** " after 3 days, unless you replied to it or starred it by then". Empty when the action runs at once. */
export function describeTiming(action: { delayMinutes?: number; cancelIf?: readonly string[] }): string {
  if (!action.delayMinutes) return "";
  const reasons = (["replied", "starred", "read"] as const).filter((reason) => action.cancelIf?.includes(reason)).map((reason) => CANCEL_WORDS[reason]);
  const list = reasons.length > 1 ? `${reasons.slice(0, -1).join(", ")} or ${reasons.at(-1)}` : reasons.join("");
  return ` after ${describeDelay(action.delayMinutes)}${list ? `, unless you ${list} by then` : ""}`;
}
