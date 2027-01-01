import { describePlan } from "@/components/scheduled/text";
import type { LabAction, LabBackfillState, LabResult, LabRuleTotal, LabRun } from "@app/db";
import type { Tone } from "@/components/ui";

/** The same shapes as the database layer, after a trip through JSON (dates are ISO strings). */
type Wire<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K] };

export type RunSummary = Wire<LabRun>;
export type ResultRow = Wire<LabResult>;
export type RunDetail = { run: RunSummary; results: ResultRow[]; ruleTotals: LabRuleTotal[]; backfill: LabBackfillState };
export type RuleOption = { id: string; name: string; enabled: boolean };

export type Outcome = "error" | "no_match" | "ask" | "run" | "skip";

export function outcomeOf(result: ResultRow): Outcome {
  if (result.error) return "error";
  if (!result.matched) return "no_match";
  if (result.actions.some((action) => action.verdict === "ask")) return "ask";
  if (result.actions.some((action) => action.verdict === "apply")) return "run";
  return "skip";
}

export const OUTCOME: Record<Outcome, { label: string; tone: Tone }> = {
  error: { label: "Could not check", tone: "bad" },
  no_match: { label: "No rule matched", tone: "neutral" },
  ask: { label: "Would ask first", tone: "warn" },
  run: { label: "Would run", tone: "good" },
  skip: { label: "Would skip", tone: "neutral" },
};

export const VERDICT: Record<string, { label: string; tone: Tone }> = {
  apply: { label: "Would run", tone: "good" },
  ask: { label: "Would ask first", tone: "warn" },
  skip: { label: "Would skip", tone: "neutral" },
};

/** The badge for one action: a delayed one says so, and a dropped one is not a mere "skip". */
export function verdictOf(action: LabAction): { label: string; tone: Tone } {
  if (action.dropped) return { label: "Left out", tone: "neutral" };
  if (action.verdict === "apply" && action.delayMinutes) return { label: "Would run later", tone: "info" };
  return VERDICT[action.verdict] ?? VERDICT.ask!;
}

/** "Would run in 2 days unless you reply", or null for an action without a delay. */
export function whenOf(action: LabAction): string | null {
  if (!action.delayMinutes || action.verdict === "skip") return null;
  return action.verdict === "ask" ? `Once approved, it ${describePlan(action.delayMinutes, action.cancelIf ?? [], "would run")}` : describePlan(action.delayMinutes, action.cancelIf ?? [], "Would run");
}

/** The names of every rule that matched. */
export const rulesOf = (result: ResultRow): string[] => (result.matches.length ? result.matches.map((match) => match.ruleName) : result.ruleName ? [result.ruleName] : []);

export const RUN_STATUS: Record<string, { label: string; tone: Tone }> = {
  queued: { label: "Waiting", tone: "neutral" },
  running: { label: "Running", tone: "info" },
  done: { label: "Finished", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
};

export const HOW: Record<string, string> = { static: "Fixed condition", pattern: "Learned pattern", model: "AI", thread: "Same conversation" };

export const number = (value: number) => new Intl.NumberFormat("en").format(value);
export const plural = (count: number, one: string, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`;

export function rulesLabel(run: RunSummary): string {
  if (run.ruleScope === "all") return "All rules that are on";
  return `Only “${run.ruleName ?? "a deleted rule"}”${run.ruleWasOff ? " (was off)" : ""}`;
}

export function whatLabel(run: RunSummary): string {
  if (run.kind === "custom") return `One email: ${run.customEmail?.subject || "(no subject)"}`;
  if (run.messageId) return "One email from your mailbox";
  return `Last ${run.messageLimit ?? run.total} emails`;
}

export const inProgress = (run: RunSummary) => run.status === "queued" || run.status === "running";

/** True when a run has sat in the queue long enough that the worker is probably not running. */
export const stuckInQueue = (run: RunSummary) => run.status === "queued" && Date.now() - new Date(run.createdAt).getTime() > 8000;
export const WORKER_HINT = "Dry runs are done by the worker. It does not seem to be picking this one up: check that it is running (pnpm dev:worker).";
