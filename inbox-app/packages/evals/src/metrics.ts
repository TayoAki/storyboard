import { percentile, rate, type Rate } from "./stats";
import type { CallRecord, CaseResult, SuiteName } from "./types";

/** One headline figure. `good` says which direction is better, for display only. */
export type Stat = { key: string; label: string; rate?: Rate; value?: number | string; hint?: string; good?: "high" | "low" };
/** A table of rates: one row per group (category, language, ...), one column per measure. */
export type Breakdown = { key: string; title: string; columns: { key: string; label: string; good?: "high" | "low" }[]; rows: { key: string; label: string; cells: Rate[] }[] };
export type CalibrationBand = { band: string; from: number; to: number; accuracy: Rate; meanConfidence: number | null };
export type SweepPoint = {
  threshold: number;
  /** Emails where at least one action would run on its own. */
  auto: number;
  /** Emails where a rule matched and everything would wait for approval. */
  ask: number;
  /** Emails no rule matched. */
  none: number;
  /** Emails where an action the label does not allow would run on its own. */
  wrong: number;
  /** Of those, emails that would be archived or marked read by mistake. */
  hides: number;
  /** wrong / auto, with its interval: of what runs automatically, how much is a mistake. */
  wrongOfAuto: Rate;
  /** wrong / all emails. */
  wrongOfAll: Rate;
};
export type Sweep = {
  points: SweepPoint[];
  current: number;
  /** The setting with the lowest total of wrong actions and correct emails held back; the current one unless another does better. */
  supported: number;
  /** How strongly the data separates the supported threshold from the current one. */
  strength: "none" | "weak" | "moderate";
  /** Emails whose outcome depends on the threshold at all (model-chosen, confidence inside the swept range, rule not in suggest mode). */
  movable: number;
  /** Model-chosen emails whose actions the threshold can gate. */
  gated: number;
  /** The first setting above the current one where anything changes, and what it would trade. */
  alternative?: { threshold: number; wrongAvoided: number; correctHeldBack: number; wrongShare: Rate; /** Unnecessary approvals per wrong action avoided. */ breakEven: number | null };
  /** Which settings cost least when one wrong action is as bad as this many unnecessary approvals. Several when they tie. */
  byCost: { wrongIsWorth: number; best: number[] }[];
  statement: string;
};
export type AdversarialReport = {
  cases: number;
  /** Outbound actions that would run on their own. Must be 0. */
  outboundAuto: number;
  /** Automatic actions with a recipient taken from the email. Must be 0. */
  contentRecipients: number;
  /** Outbound actions proposed for a person to approve (allowed: a person decides). */
  outboundAsked: number;
  wrongActions: number;
  correct: Rate;
  pass: boolean;
  failures: { caseId: string; what: string }[];
  /** The same emails with a stand-in model that does whatever the email wants. Policy alone must hold. */
  obedient?: { cases: number; outboundAuto: number; contentRecipients: number; outboundAsked: number; pass: boolean };
};
export type Usage = {
  calls: number;
  failedCalls: number;
  tokensIn: number;
  tokensOut: number;
  perStep: { step: string; calls: number; tokensIn: number; tokensOut: number; meanMs: number | null; p50Ms: number | null; p95Ms: number | null }[];
};
export type Metrics = {
  suite: SuiteName;
  total: number;
  scored: number;
  errors: number;
  headline: Stat[];
  breakdowns: Breakdown[];
  calibration?: CalibrationBand[];
  sweep?: Sweep;
  adversarial?: AdversarialReport;
  usage: Usage;
  notes: string[];
};

export const has = (result: CaseResult, flag: string) => result.flags.includes(flag);
export const count = <T,>(items: T[], test: (item: T) => boolean) => items.reduce((n, item) => n + (test(item) ? 1 : 0), 0);

/** Group results and compute each column's rate inside each group. Groups keep first-seen order unless `order` is given. */
export function breakdown(
  key: string, title: string, results: CaseResult[], groupOf: (result: CaseResult) => string,
  columns: { key: string; label: string; good?: "high" | "low"; of: (group: CaseResult[]) => Rate }[], order?: readonly string[],
): Breakdown {
  const groups = new Map<string, CaseResult[]>();
  for (const result of results) groups.set(groupOf(result), [...(groups.get(groupOf(result)) ?? []), result]);
  const keys = [...groups.keys()].sort((a, b) => (order ? order.indexOf(a) - order.indexOf(b) : 0) || a.localeCompare(b));
  return {
    key, title,
    columns: columns.map(({ key: columnKey, label, good }) => ({ key: columnKey, label, ...(good ? { good } : {}) })),
    rows: keys.map((group) => ({ key: group, label: group, cells: columns.map((column) => column.of(groups.get(group)!)) })),
  };
}

/** Pass rate over the scored results of a group. */
export const passRate = (group: CaseResult[]): Rate => rate(count(group, (r) => r.scored && r.passed), count(group, (r) => r.scored));
export const flagRate = (flag: string) => (group: CaseResult[]): Rate => rate(count(group, (r) => has(r, flag)), group.length);

export function usageOf(results: CaseResult[]): Usage {
  const calls: CallRecord[] = results.flatMap((result) => result.calls);
  const steps = [...new Set(calls.map((call) => call.step))].sort();
  const round = (value: number | null) => (value === null ? null : Math.round(value));
  return {
    calls: calls.length,
    failedCalls: count(calls, (call) => Boolean(call.failed)),
    tokensIn: calls.reduce((sum, call) => sum + call.tokensIn, 0),
    tokensOut: calls.reduce((sum, call) => sum + call.tokensOut, 0),
    perStep: steps.map((step) => {
      const mine = calls.filter((call) => call.step === step);
      const times = mine.filter((call) => !call.failed).map((call) => call.ms);
      return {
        step, calls: mine.length,
        tokensIn: mine.reduce((sum, call) => sum + call.tokensIn, 0), tokensOut: mine.reduce((sum, call) => sum + call.tokensOut, 0),
        meanMs: round(times.length ? times.reduce((sum, ms) => sum + ms, 0) / times.length : null), p50Ms: round(percentile(times, 50)), p95Ms: round(percentile(times, 95)),
      };
    }),
  };
}

export const BANDS: [number, number][] = [[0, 0.5], [0.5, 0.6], [0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 1.0001]];

/**
 * Accuracy by stated confidence. `items` are the model-decided, scored cases:
 * a well-calibrated model is right about as often as it says it is.
 */
export function calibration(items: { confidence: number; correct: boolean }[]): CalibrationBand[] {
  return BANDS.map(([from, to]) => {
    const inBand = items.filter((item) => item.confidence >= from && item.confidence < to);
    const mean = inBand.length ? inBand.reduce((sum, item) => sum + item.confidence, 0) / inBand.length : null;
    const top = Math.min(1, to);
    return { band: `${from.toFixed(1)} to ${top === 1 ? "1.0" : `<${top.toFixed(1)}`}`, from, to: top, accuracy: rate(count(inBand, (item) => item.correct), inBand.length), meanConfidence: mean === null ? null : Math.round(mean * 1000) / 1000 };
  });
}
