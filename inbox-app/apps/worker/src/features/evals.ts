import { aiConfigFromEnv } from "@app/ai";
import {
  beginEvalRun, EVAL_JOBS, evalRunStopped, finishEvalRun, loadEvalResults, loadEvalRunRow, saveEvalCase, setEvalEstimate,
  type Db, type Job,
} from "@app/db";
import { createEvalDeps, describeItem, estimateSuite, runSuite, suiteItems, type CaseResult, type EvalDeps } from "@app/evals";
import { registerHandler } from "../hooks";

/**
 * Evaluation runs started from the /evals screen. Two jobs:
 * - evals-estimate: count the cases and the tokens a run would use. Calls no model.
 * - evals-run: run the suite against the chosen model and store each case as it finishes.
 *
 * Neither touches a mailbox, a rule or any account data: an eval reads the
 * golden dataset shipped in packages/evals and writes only to eval_runs and
 * eval_case_results. Model calls use the deployment's key and are not counted
 * against an account's daily AI budget.
 */

type DepsFactory = (model: string) => EvalDeps;
let override: { deps: DepsFactory; concurrency?: number; retryDelayMs?: number } | null = null;
/** Tests point the runs at stubbed model steps. Pass null to go back to the environment. */
export function configureEvals(config: typeof override): void {
  override = config;
}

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

/** Runs, or resumes, one eval. Cases with a stored result are not run again; a cancelled or deleted run stops before its next case. */
export async function runEval(db: Db, runId: string, job?: Job): Promise<void> {
  const run = await loadEvalRunRow(db, runId);
  if (!run || (run.status !== "queued" && run.status !== "running")) return;
  if (!(await beginEvalRun(db, runId))) return;
  try {
    const deps = depsFor(run.model);
    const items = suiteItems(run.suite, run.sample_limit);
    const info = new Map(items.map((item, position) => [item.id, { position, ...describeItem(item) }]));
    const done = new Map((await loadEvalResults(db, runId)).map((stored) => [String(stored.caseId), stored as unknown as CaseResult]));

    const result = await runSuite({
      suite: run.suite, deps, limit: run.sample_limit, threshold: run.threshold, done,
      concurrency: override?.concurrency, retryDelayMs: override?.retryDelayMs,
      shouldStop: () => evalRunStopped(db, runId),
      onResult: async (item) => {
        const about = info.get(item.caseId);
        if (!about) return;
        await saveEvalCase(db, runId, about.position, {
          caseId: item.caseId, category: item.category, language: item.language, scored: item.scored, passed: item.passed, expected: item.expected, actual: item.actual,
          reason: item.reason, flags: item.flags, confidence: item.confidence, email: { ...about.email, note: about.note, attack: about.attack },
          tokensIn: item.calls.reduce((sum, call) => sum + call.tokensIn, 0), tokensOut: item.calls.reduce((sum, call) => sum + call.tokensOut, 0),
          latencyMs: item.calls.reduce((sum, call) => sum + call.ms, 0), error: item.error, result: item as unknown as Record<string, unknown>,
        });
        // Tell the queue this long job is alive, so it is not handed to a second worker.
        if (job) await db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);
      },
    });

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

registerHandler(EVAL_JOBS.estimate, (engine, job) => runEvalEstimate(engine.db, String(job.payload.runId)));
registerHandler(EVAL_JOBS.run, (engine, job) => runEval(engine.db, String(job.payload.runId), job));
