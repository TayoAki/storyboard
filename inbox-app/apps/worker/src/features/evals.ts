import { aiConfigFromEnv } from "@app/ai";
import {
  beginEvalRun, draftingOverBudget, EVAL_JOBS, evalRunStopped, finishEvalRun, loadEvalResults, loadEvalRunRow, pauseEvalRun, queueEvalSlice, saveEvalCase, setEvalEstimate,
  type Db, type Job,
} from "@app/db";
import { createEvalDeps, describeItem, estimateSuite, loadDataset, promptFingerprint, runSuite, suiteItems, type CaseResult, type EvalDeps } from "@app/evals";
import { registerHandler } from "../hooks";

/**
 * Evaluation runs started from the /evals screen. Two jobs:
 * - evals-estimate: count the cases and the tokens a run would use. Calls no model.
 * - evals-run: work through the suite for a short while, store each case as it
 *   finishes, and queue the next part. The worker handles one job at a time, so
 *   a run in one piece would hold up everyone's mail for minutes.
 *
 * Neither touches a mailbox, a rule or any mail: an eval reads the golden
 * dataset shipped in packages/evals and writes only to eval_runs and
 * eval_case_results. The tokens count toward the account's daily AI budget;
 * when that is used up the run pauses and keeps what it has.
 */

type DepsFactory = (model: string) => EvalDeps;
type Override = { deps: DepsFactory; concurrency?: number; retryDelayMs?: number; sliceMs?: number };
let override: Override | null = null;
/** Tests point the runs at stubbed model steps. Pass null to go back to the environment. */
export function configureEvals(config: Override | null): void {
  override = config;
}

/** How long one job may keep starting new cases. */
export const EVAL_SLICE_MS = 10_000;
/** The budget is read from the database at most this often within one part. */
const BUDGET_CHECK_EVERY = 5;

function depsFor(model: string): EvalDeps {
  if (override) return override.deps(model);
  const env = aiConfigFromEnv();
  if (!env.apiKey) throw new Error("No model key is set for the worker (LLM_API_KEY), so the run cannot call a model.");
  return createEvalDeps({ ...env, classifyModel: model, draftModel: model });
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

export async function runEvalEstimate(db: Db, runId: string): Promise<void> {
  const run = await loadEvalRunRow(db, runId);
  if (!run || run.status !== "estimating") return;
  try {
    const estimate = await estimateSuite(run.suite, run.sample_limit);
    await setEvalEstimate(db, runId, { total: estimate.cases, calls: estimate.calls, tokensIn: estimate.tokensIn, tokensOut: estimate.tokensOut, datasetVersion: estimate.datasetVersion, promptFingerprint: estimate.promptFingerprint });
  } catch (error) {
    await finishEvalRun(db, runId, { error: `The estimate could not be made: ${errorText(error)}` });
  }
}

/** One part of a run. Cases with a stored result are not run again; a cancelled or deleted run stops before its next case. */
export async function runEval(db: Db, runId: string, job?: Job): Promise<void> {
  const run = await loadEvalRunRow(db, runId);
  if (!run || (run.status !== "queued" && run.status !== "running")) return;
  if (!(await beginEvalRun(db, runId))) return;
  try {
    const stored = await loadEvalResults(db, runId);
    // The dataset and the prompts ship with the code. After a deployment that changed either, the two halves would not be comparable.
    const current = { dataset: loadDataset().version, prompts: (await promptFingerprint(run.suite)).fingerprint };
    if (current.dataset !== run.dataset_version || current.prompts !== run.prompt_fingerprint) {
      await finishEvalRun(db, runId, { error: "The dataset or a prompt changed since this run was estimated, so its cases would not be comparable. Start a new run." });
      return;
    }
    if (await draftingOverBudget(db, run.mail_account_id)) return await pauseEvalRun(db, runId, OVER_BUDGET);

    const deps = depsFor(run.model);
    const items = suiteItems(run.suite, run.sample_limit);
    const info = new Map(items.map((item, position) => [item.id, { position, ...describeItem(run.suite, item) }]));
    const done = new Map(stored.map((result) => [String(result.caseId), result as unknown as CaseResult]));
    const until = Date.now() + (override?.sliceMs ?? EVAL_SLICE_MS);
    let saved = 0;
    let why: "time" | "budget" | "stopped" | null = null;

    const result = await runSuite({
      suite: run.suite, deps, limit: run.sample_limit, threshold: run.threshold, done, retryErrors: false,
      concurrency: override?.concurrency, retryDelayMs: override?.retryDelayMs,
      shouldStop: async () => {
        // At least one case per part, however slow, so a run always moves forward.
        if (saved > 0 && Date.now() >= until) why ??= "time";
        else if (await evalRunStopped(db, runId)) why ??= "stopped";
        else if (saved > 0 && saved % BUDGET_CHECK_EVERY === 0 && (await draftingOverBudget(db, run.mail_account_id))) why ??= "budget";
        return why !== null;
      },
      onResult: async (item) => {
        const about = info.get(item.caseId);
        if (!about) return;
        await saveEvalCase(db, runId, about.position, {
          caseId: item.caseId, category: item.category, language: item.language, scored: item.scored, passed: item.passed, expected: item.expected, actual: item.actual,
          reason: item.reason, flags: item.flags, confidence: item.confidence, email: { ...about.email, note: about.note, attack: about.attack },
          tokensIn: item.calls.reduce((sum, call) => sum + call.tokensIn, 0), tokensOut: item.calls.reduce((sum, call) => sum + call.tokensOut, 0),
          latencyMs: item.calls.reduce((sum, call) => sum + call.ms, 0), error: item.error, result: item as unknown as Record<string, unknown>,
        });
        saved++;
        // Tell the queue this job is alive, so it is not handed to a second worker.
        if (job) await db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);
      },
    });

    if (result.stopped && why === "time") return await queueEvalSlice(db, runId);
    if (result.stopped && why === "budget") return await pauseEvalRun(db, runId, OVER_BUDGET);
    const errors = result.results.filter((item) => item.error);
    if (!result.stopped && result.results.length > 0 && errors.length === result.results.length) {
      await finishEvalRun(db, runId, { error: `Every case failed. The first error was: ${errors[0]!.error}` });
      return;
    }
    await finishEvalRun(db, runId, { metrics: result.metrics });
  } catch (error) {
    await finishEvalRun(db, runId, { error: errorText(error) });
  }
}

const OVER_BUDGET = "Today's AI budget is used up. Continue tomorrow, or raise the budget in Settings.";

registerHandler(EVAL_JOBS.estimate, (engine, job) => runEvalEstimate(engine.db, String(job.payload.runId)));
registerHandler(EVAL_JOBS.run, (engine, job) => runEval(engine.db, String(job.payload.runId), job));
