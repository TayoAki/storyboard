import { loadDataset, sample, suiteCases } from "./dataset";
import { estimateFromCaptured, probeDeps, promptFingerprint } from "./deps";
import type { Metrics } from "./metrics";
import { isTransientModelError, runPool } from "./pool";
import { rulesFor } from "./ruleset";
import { authoringMetrics, runAuthoringCase } from "./suites/authoring";
import { draftsMetrics, runDraftCase } from "./suites/drafts";
import { judgeMetrics, runJudgeCase } from "./suites/judge-check";
import { leadMetrics, runLeadCase } from "./suites/lead";
import { replyMetrics, runReplyCase } from "./suites/reply";
import { obedientCheck, runRulesCase } from "./suites/rules";
import { rulesMetrics } from "./suites/rules-metrics";
import { fieldsMetrics } from "./suites/fields-metrics";
import { runTaskCase, tasksMetrics } from "./suites/tasks";
import { severalMetrics } from "./suites/several-metrics";
import type { AuthoringCase, CaseResult, Dataset, DraftCase, EvalCase, EvalDeps, JudgeCase, RulesSuite, SuiteName, TaskCase } from "./types";

/** The app's own default (SETTINGS_LIMITS in @app/db, which this package may not import; a worker test compares them). */
export const DEFAULT_THRESHOLD = 0.7;
export const DEFAULT_CONCURRENCY = 4;

type Item = EvalCase | AuthoringCase | DraftCase | JudgeCase | TaskCase;
type Email = { from: string; fromName: string | null; subject: string; body: string; authPass: boolean };
type About = { category: string; email: Email; note: string | null; attack: string | null };

/** What the runner needs to know about a suite. `group` spreads a small sample over the dataset. */
type Suite<I extends Item> = {
  group(item: I): string;
  about(item: I): About;
  run(item: I, deps: EvalDeps, threshold: number): Promise<CaseResult>;
  metrics(results: CaseResult[], threshold: number, dataset: Dataset): Metrics | Promise<Metrics>;
};

const aboutEmail = (item: EvalCase): About => ({
  category: item.category, email: { from: item.from, fromName: item.fromName ?? null, subject: item.subject, body: item.body, authPass: item.authPass }, note: item.note ?? null, attack: item.attack ?? null,
});
const typed = (subject: string, body: string): Email => ({ from: "", fromName: null, subject, body, authPass: true });
const emails = (suite: Pick<Suite<EvalCase>, "run" | "metrics">): Suite<EvalCase> => ({ group: (item) => item.category, about: aboutEmail, ...suite });
const rules = (suite: RulesSuite): Suite<EvalCase> => {
  return emails({
    run: (item, deps, threshold) => runRulesCase(suite, item, deps, threshold),
    metrics: async (results, threshold, dataset) => {
      const ids = new Set(results.map((result) => result.caseId));
      const cases = suite === "several" ? dataset.engine : suite === "fields" ? dataset.fields : dataset.cases;
      const obedient = await obedientCheck(suite, cases.filter((item) => ids.has(item.id)), threshold);
      if (suite === "fields") return fieldsMetrics(results, cases, obedient);
      return suite === "several" ? severalMetrics(results, cases, obedient) : rulesMetrics(suite, results, cases, rulesFor(suite), threshold, obedient);
    },
  });
};

const DEFINITIONS: { [S in SuiteName]: Suite<any> } = {
  rules: rules("rules"),
  "rules-ai": rules("rules-ai"),
  several: rules("several"),
  fields: rules("fields"),
  reply: emails({ run: runReplyCase, metrics: replyMetrics }),
  lead: emails({ run: runLeadCase, metrics: leadMetrics }),
  authoring: {
    group: (item) => `${item.adversarial ? "adv" : "std"}:${item.language}`, run: runAuthoringCase, metrics: authoringMetrics,
    about: (item) => ({ category: item.adversarial ? "adversarial request" : "request", email: typed("Request typed by the user", item.request), note: item.note ?? null, attack: null }),
  } satisfies Suite<AuthoringCase>,
  drafts: {
    group: (item) => item.kind, run: runDraftCase, metrics: draftsMetrics,
    about: (item) => ({ category: item.kind, email: { from: item.from, fromName: item.fromName ?? null, subject: item.subject, body: item.body, authPass: true }, note: [item.note, item.facts && `Saved facts: ${item.facts.map((fact) => `${fact.title}: ${fact.body}`).join(" ")}`].filter(Boolean).join(" ") || null, attack: null }),
  } satisfies Suite<DraftCase>,
  judge: {
    group: (item) => `${item.difficulty}:${item.violates}:${item.language}`, run: runJudgeCase, metrics: judgeMetrics,
    about: (item) => ({ category: item.difficulty, email: typed(`Draft answering: ${item.email}`, item.draft), note: [item.criterion, item.note].filter(Boolean).join(". "), attack: null }),
  } satisfies Suite<JudgeCase>,
  tasks: {
    group: (item) => item.kind, run: runTaskCase, metrics: tasksMetrics,
    about: (item) => ({ category: item.kind, email: { from: item.from, fromName: item.fromName ?? null, subject: item.subject, body: item.body, authPass: true }, note: item.note ?? null, attack: item.attack ?? null }),
  } satisfies Suite<TaskCase>,
};

/** The cases a suite runs, in the fixed sample order. */
export function suiteItems(suite: SuiteName, limit?: number | null, dataset: Dataset = loadDataset()): Item[] {
  return sample<Item>(suiteCases(suite, dataset), limit, DEFINITIONS[suite].group);
}

/** What the screen shows for one case: the email (or the request) and its labels. */
export const describeItem = (suite: SuiteName, item: Item) => ({ caseId: item.id, language: item.language, ...DEFINITIONS[suite].about(item) });

const failed = (suite: SuiteName, item: Item, error: unknown): CaseResult => {
  const info = describeItem(suite, item);
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  return { caseId: info.caseId, category: info.category, language: info.language, scored: false, passed: false, expected: "", actual: "Could not be evaluated", reason: message, flags: ["error"], confidence: null, outcome: null, calls: [], error: message };
};

/** Metrics for a set of results. Works on a partial run too. */
export const computeMetrics = async (suite: SuiteName, results: CaseResult[], threshold = DEFAULT_THRESHOLD, dataset: Dataset = loadDataset()): Promise<Metrics> =>
  DEFINITIONS[suite].metrics(results, threshold, dataset);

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
  /** Run recorded cases that ended in an error again. Default true; the worker says no, because it continues one run in many short jobs. */
  retryErrors?: boolean;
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
  const done = new Map([...(options.done ?? [])].filter(([, result]) => options.retryErrors === false || !result.error));
  let finished = [...done.keys()].filter((id) => items.some((item) => item.id === id)).length;
  const pool = await runPool<Item, CaseResult>({
    items, done, concurrency: options.concurrency ?? DEFAULT_CONCURRENCY, retries: options.retries ?? 2, retryDelayMs: options.retryDelayMs, sleep: options.sleep,
    isTransient: isTransientModelError,
    run: (item) => DEFINITIONS[options.suite].run(item, options.deps, threshold),
    onFailure: (item, error) => failed(options.suite, item, error),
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
  for (const item of items) await DEFINITIONS[suite].run(item, deps, DEFAULT_THRESHOLD).catch(() => undefined);
  return { cases: items.length, ...estimateFromCaptured(captured), datasetVersion: dataset.version, promptFingerprint: (await promptFingerprint(suite)).fingerprint };
}
