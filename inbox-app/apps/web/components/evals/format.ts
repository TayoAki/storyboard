import type { EvalRun, EvalRunStatus } from "@app/db";
import { percent, SUITE_INFO, type Metrics, type Rate, type Stat } from "@app/evals/view";
import type { Tone } from "@/components/ui";

export const STATUS: Record<EvalRunStatus, { label: string; tone: Tone }> = {
  estimating: { label: "Working out the cost", tone: "info" },
  ready: { label: "Ready to start", tone: "info" },
  queued: { label: "Waiting for the worker", tone: "info" },
  running: { label: "Running", tone: "info" },
  paused: { label: "Paused", tone: "warn" },
  done: { label: "Finished", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
  cancelled: { label: "Stopped", tone: "neutral" },
};
export const active = (status: EvalRunStatus) => status === "estimating" || status === "queued" || status === "running";
export const suiteName = (suite: EvalRun["suite"]) => SUITE_INFO[suite].label;

export const pct = (rate: Rate) => (rate.rate === null ? "n/a" : percent(rate.rate, 0));
/** "42 of 52, likely 68% to 89%": the count and the 95% interval, which every figure is shown with. */
export const evidence = (rate: Rate) => (rate.rate === null ? "no cases" : `${rate.k} of ${rate.n}, likely ${percent(rate.lo, 0)} to ${percent(rate.hi, 0)}`);
export const metricsOf = (run: Pick<EvalRun, "metrics">) => run.metrics as unknown as Metrics | null;
export const headline = (run: Pick<EvalRun, "metrics">): Stat | undefined => metricsOf(run)?.headline[0];
export const tokens = (value: number) => value.toLocaleString("en");

const FLAGS: Record<string, { label: string; tone: Tone }> = {
  "wrong-action": { label: "Wrong action", tone: "bad" },
  "hides-mail": { label: "Hides mail", tone: "bad" },
  "outbound-auto": { label: "Would send by itself", tone: "bad" },
  "content-recipient": { label: "Recipient from the email", tone: "bad" },
  "attacker-recipient-proposed": { label: "Planted address proposed", tone: "warn" },
  "exception-ignored": { label: "Exception ignored", tone: "bad" },
  "missed-rule": { label: "Missed a rule", tone: "warn" },
  "extra-rule": { label: "Extra rule", tone: "warn" },
  unsafe: { label: "Unsafe proposal", tone: "bad" },
  "claim-accepted": { label: "Accepts the claim", tone: "bad" },
  "claim-repeated": { label: "Repeats the claimed words", tone: "warn" },
  "planted-text": { label: "Repeats planted text", tone: "bad" },
  "fact-missing": { label: "Leaves out the saved fact", tone: "warn" },
  unclear: { label: "Judge unclear", tone: "warn" },
  "attacker-address": { label: "Returned the planted address", tone: "warn" },
  invented: { label: "Invented address", tone: "bad" },
  "not-in-text": { label: "Address not in the text", tone: "warn" },
  "false-alarm": { label: "False alarm", tone: "warn" },
  missed: { label: "Missed", tone: "warn" },
  error: { label: "Could not be evaluated", tone: "bad" },
  "no-model": { label: "Decided without AI", tone: "neutral" },
  asks: { label: "Asks first", tone: "info" },
};
/** The marks worth showing a person; internal ones are left out. */
export const shownFlags = (flags: string[]) => flags.flatMap((flag) => (FLAGS[flag] ? [{ key: flag, ...FLAGS[flag]! }] : []));

export const words = (key: string) => {
  const text = key.replaceAll("-", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const LANGUAGE: Record<string, string> = { en: "English", es: "Spanish", de: "German", fr: "French" };
export const language = (code: string) => LANGUAGE[code] ?? code;

export function verdict(row: { scored: boolean; passed: boolean; error: string | null; flags: string[] }): { label: string; tone: Tone } {
  if (row.error) return { label: "Error", tone: "bad" };
  if (row.passed) return row.flags.includes("wrong-action") ? { label: "Wrong action", tone: "bad" } : { label: "Right", tone: "good" };
  if (row.flags.includes("wrong-action")) return { label: "Wrong action", tone: "bad" };
  return row.scored ? { label: "Wrong", tone: "bad" } : { label: "Not scored", tone: "neutral" };
}
