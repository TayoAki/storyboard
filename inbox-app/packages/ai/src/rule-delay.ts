import { describeDelay, MAX_DELAY_MINUTES, UNIT_MINUTES, type CancelCondition, type RuleAction } from "@app/core";

/** "3 days", "an hour", "2 weeks", or a plain number of minutes. Null when it cannot be read. */
export function parseDelay(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?|an?|one)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)?$/i.exec(value.trim());
  if (!match) return null;
  const amount = /^\d/.test(match[1]!) ? Number(match[1]) : 1;
  const unit = (match[2] ?? "m")[0]!.toLowerCase();
  return Math.round(amount * (unit === "w" ? 7 * UNIT_MINUTES.days : unit === "d" ? UNIT_MINUTES.days : unit === "h" ? UNIT_MINUTES.hours : 1));
}

/** The delay of one suggested action. What cannot be read is reported, never guessed. */
export function timingOf(action: { delay?: string; unless?: string[] }, what: string, unsure: string[]): Pick<RuleAction, "delayMinutes" | "cancelIf"> {
  if (!action.delay) return {};
  const minutes = parseDelay(action.delay);
  if (minutes === null) unsure.push(`I could not read the wait “${action.delay.slice(0, 40)}” for “${what}”, so it would happen at once. Set the wait yourself.`);
  if (!minutes) return {};
  if (minutes > MAX_DELAY_MINUTES) unsure.push(`The longest wait is ${describeDelay(MAX_DELAY_MINUTES)}, so I used that for “${what}”.`);
  const cancelIf = (["replied", "starred", "read"] as const satisfies readonly CancelCondition[]).filter((reason) => action.unless?.some((item) => item.toLowerCase() === reason));
  return { delayMinutes: Math.min(minutes, MAX_DELAY_MINUTES), ...(cancelIf.length ? { cancelIf } : {}) };
}
