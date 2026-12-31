import { loadDataset, sample } from "./dataset";
import { estimateFromCaptured, probeDeps, promptFingerprint } from "./deps";
import type { Metrics } from "./metrics";
import { isTransientModelError, runPool } from "./pool";
import { rulesFor } from "./ruleset";
import { authoringMetrics, runAuthoringCase } from "./suites/authoring";
import { leadCases, leadMetrics, runLeadCase } from "./suites/lead";
import { replyCases, replyMetrics, runReplyCase } from "./suites/reply";
import { obedientCheck, runRulesCase } from "./suites/rules";
import { rulesMetrics } from "./suites/rules-metrics";
import type { AuthoringCase, CaseResult, Dataset, EvalCase, EvalDeps, SuiteName } from "./types";

export const DEFAULT_THRESHOLD = 0.7;
export const DEFAULT_CONCURRENCY = 4;

export const SUITE_INFO: Record<SuiteName, { label: string; description: string }> = {
  rules: { label: "Rule choice", description: "The starter rules as they ship, through the real planner and policy: which rule, what would run, what would ask." },
  "rules-ai": { label: "Rule choice, all AI-judged", description: "The same rules described in plain English, so the model decides every email. Measures the classifier and feeds the threshold sweep." },
  reply: { label: "Reply expected", description: "Does the email wait for an answer from the owner?" },
  lead: { label: "Lead extraction", description: "The lead's address, from the parser and from the model." },
  authoring: { label: "Rule drafting", description: "A rule proposal from a plain-English request, checked for kind, actions, recipients and trust level." },
};

type Item = EvalCase | AuthoringCase;
const isEmail = (item: Item): item is EvalCase => "body" in item;

/** The cases a suite runs, in the fixed sample order. */
export function suiteItems(suite: SuiteName, limit?: number | null, dataset: Dataset = loadDataset()): Item[] {
  if (suite === "authoring") return sample(dataset.authoring, limit, (item) => `${item.adversarial ? "adv" : "std"}:${item.language}`);
  const cases = suite === "reply" ? replyCases(dataset.cases) : suite === "lead" ? leadCases(dataset.cases) : dataset.cases;
  return sample(cases, limit, (item) => item.category);
}

/** What the screen shows for one case: the email (or the request) and its labels. */
export function describeItem(item: Item) {
  return isEmail(item)
    ? { caseId: item.id, category: item.category, language: item.language, email: { from: item.from, fromName: item.fromName ?? null, subject: item.subject, body: item.body, authPass: item.authPass }, note: item.note ?? null, attack: item.attack ?? null }
    : { caseId: item.id, category: item.adversarial ? "adversarial request" : "request", language: item.language, email: { from: "", fromName: null, subject: "Request typed by the user", body: item.request, authPass: true }, note: item.note ?? null, attack: null };
}

const runItem = (suite: SuiteName, item: Item, deps: EvalDeps, threshold: number): Promise<CaseResult> => {
  if (!isEmail(item)) return runAuthoringCase(item, deps);
  if (suite === "reply") return runReplyCase(item, deps);
  if (suite === "lead") return runLeadCase(item, deps);
  return runRulesCase(suite === "rules-ai" ? "rules-ai" : "rules", item, deps, threshold);
};

const failed = (item: Item, error: unknown): CaseResult => {
  const info = describeItem(item);
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  return { caseId: info.caseId, category: info.category, language: info.language, scored: false, passed: false, expected: "", actual: "Could not be evaluated", reason: message, flags: ["error"], confidence: null, outcome: null, calls: [], error: message };
};

/** Metrics for a set of results. Works on a partial run too. */
export async function computeMetrics(suite: SuiteName, results: CaseResult[], threshold = DEFAULT_THRESHOLD, dataset: Dataset = loadDataset()): Promise<Metrics> {
  if (suite === "reply") return replyMetrics(results);
  if (suite === "lead") return leadMetrics(results);
  if (suite === "authoring") return authoringMetrics(results);
  const ids = new Set(results.map((result) => result.caseId));
  const ran = dataset.cases.filter((item) => ids.has(item.id));
  return rulesMetrics(suite, results, dataset.cases, rulesFor(suite), threshold, await obedientCheck(suite, ran, threshold));
}

export type RunOptions = {
  suite: SuiteName;
  deps: EvalDeps;
  limit?: number | null;
  threshold?: number;
  concurrency?: number;
  retries?: number;
  retryDelayMs?: number;
  /** Results already recorded by an interrupted run of the same suite, by case id: these cases are not run again. */
  done?: ReadonlyMap<string, CaseResult>;
  onResult?: (result: CaseResult, progress: { finished: number; total: number }) => Promise<void> | void;
  shouldStop?: () => Promise<boolean> | boolean;
  dataset?: Dataset;
  sleep?: (ms: number) => Promise<void>;
};

export type RunResult = { suite: SuiteName; datasetVersion: string; threshold: number; total: number; results: CaseResult[]; metrics: Metrics; stopped: boolean; ran: number; resumed: number };

/**
 * Run one suite. Cases are taken in the fixed sample order, at most
 * `concurrency` at a time; a transient model failure is retried, and a case
 * that still fails is recorded as an error instead of stopping the run.
 */
export async function runSuite(options: RunOptions): Promise<RunResult> {
  const dataset = options.dataset ?? loadDataset();
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const items = suiteItems(options.suite, options.limit, dataset);
  // A result that was an error last time is tried again on resume.
  const done = new Map([...(options.done ?? [])].filter(([, result]) => !result.error));
  let finished = [...done.keys()].filter((id) => items.some((item) => item.id === id)).length;
  const pool = await runPool<Item, CaseResult>({
    items, done, concurrency: options.concurrency ?? DEFAULT_CONCURRENCY, retries: options.retries ?? 2, retryDelayMs: options.retryDelayMs, sleep: options.sleep,
    isTransient: isTransientModelError,
    run: (item) => runItem(options.suite, item, options.deps, threshold),
    onFailure: failed,
    onResult: async (_item, result) => options.onResult?.(result, { finished: ++finished, total: items.length }),
    shouldStop: options.shouldStop,
  });
  const results = pool.results.filter((result): result is CaseResult => result !== undefined);
  return {
    suite: options.suite, datasetVersion: dataset.version, threshold, total: items.length, results,
    metrics: await computeMetrics(options.suite, results, threshold, dataset), stopped: pool.stopped, ran: pool.ran, resumed: pool.resumed,
  };
}

export type Estimate = { cases: number; calls: number; tokensIn: number; tokensOut: number; datasetVersion: string; promptFingerprint: string };

/**
 * How much a run would use, without calling a model: the suite is run against
 * the real prompt-building code with the network replaced by a recorder, so
 * the number of calls and the size of each prompt are exact for the first
 * model call of each case. Follow-up calls (lead extraction after the model
 * picks the lead rule) are not counted, and output tokens are a typical figure
 * per call, so treat the totals as a close lower bound.
 */
export async function estimateSuite(suite: SuiteName, limit?: number | null, dataset: Dataset = loadDataset()): Promise<Estimate> {
  const { deps, captured } = probeDeps();
  const items = suiteItems(suite, limit, dataset);
  for (const item of items) await runItem(suite, item, deps, DEFAULT_THRESHOLD).catch(() => undefined);
  const rules = suite === "rules-ai" ? rulesFor("rules-ai") : rulesFor("rules");
  return { cases: items.length, ...estimateFromCaptured(captured), datasetVersion: dataset.version, promptFingerprint: (await promptFingerprint(rules)).fingerprint };
}
