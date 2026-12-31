import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

/**
 * Storage for the evaluation harness. The harness itself (dataset, runner,
 * metrics) is in packages/evals and runs in the worker; this file only keeps
 * runs and per-case results, and never interprets a metric.
 */

export const EVAL_SUITES = ["rules", "rules-ai", "several", "reply", "lead", "authoring", "drafts", "judge", "fields", "tasks"] as const;
export type EvalSuite = (typeof EVAL_SUITES)[number];
export const EVAL_JOBS = { estimate: "evals-estimate", run: "evals-run" } as const;
export const EVAL_MAX_SAMPLE = 2000;

export type EvalRunStatus = "estimating" | "ready" | "queued" | "running" | "paused" | "done" | "failed" | "cancelled";
/** Stored as the harness produced them. The screen knows the shape; the database does not need to. */
export type EvalMetricsJson = Record<string, unknown>;

export type EvalRun = {
  id: string;
  suite: EvalSuite;
  model: string;
  sampleLimit: number | null;
  threshold: number;
  status: EvalRunStatus;
  error: string | null;
  total: number;
  /** Cases with a stored result. */
  processed: number;
  passed: number;
  scored: number;
  errors: number;
  estimate: { calls: number; tokensIn: number; tokensOut: number } | null;
  /** Tokens the finished cases really used. */
  tokensIn: number;
  tokensOut: number;
  datasetVersion: string | null;
  promptFingerprint: string | null;
  metrics: EvalMetricsJson | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
};

export type EvalEmail = { from: string; fromName: string | null; subject: string; body: string; authPass: boolean; note: string | null; attack: string | null };

export type EvalCaseRow = {
  caseId: string;
  position: number;
  category: string;
  language: string;
  scored: boolean;
  passed: boolean;
  expected: string;
  actual: string;
  reason: string;
  flags: string[];
  confidence: number | null;
  email: EvalEmail;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  error: string | null;
};

export type NewEvalCase = Omit<EvalCaseRow, "position"> & { result: Record<string, unknown> };

const RUN_COLUMNS = `r.*,
  (select count(*)::int from eval_case_results c where c.run_id = r.id) as processed,
  (select count(*)::int from eval_case_results c where c.run_id = r.id and c.scored and c.passed) as n_passed,
  (select count(*)::int from eval_case_results c where c.run_id = r.id and c.scored) as n_scored,
  (select count(*)::int from eval_case_results c where c.run_id = r.id and c.error is not null) as n_errors,
  (select coalesce(sum(c.tokens_in), 0)::int from eval_case_results c where c.run_id = r.id) as used_in,
  (select coalesce(sum(c.tokens_out), 0)::int from eval_case_results c where c.run_id = r.id) as used_out`;

// real is single precision: 0.7 may come back as 0.699999988.
const roundThreshold = (value: unknown) => Math.round(Number(value) * 100) / 100;

function toRun(row: any): EvalRun {
  return {
    id: row.id, suite: row.suite, model: row.model, sampleLimit: row.sample_limit, threshold: roundThreshold(row.threshold), status: row.status, error: row.error,
    total: row.total, processed: row.processed, passed: row.n_passed, scored: row.n_scored, errors: row.n_errors,
    estimate: row.est_calls === null ? null : { calls: row.est_calls, tokensIn: row.est_tokens_in ?? 0, tokensOut: row.est_tokens_out ?? 0 },
    tokensIn: row.used_in, tokensOut: row.used_out, datasetVersion: row.dataset_version, promptFingerprint: row.prompt_fingerprint, metrics: row.metrics,
    createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at,
  };
}

function toCase(row: any): EvalCaseRow {
  return {
    caseId: row.case_id, position: row.position, category: row.category, language: row.language, scored: row.scored, passed: row.passed,
    expected: row.expected, actual: row.actual, reason: row.reason, flags: row.flags ?? [], confidence: row.confidence === null ? null : Number(row.confidence),
    email: row.email, tokensIn: row.tokens_in, tokensOut: row.tokens_out, latencyMs: row.latency_ms, error: row.error,
  };
}

/** Create a run and ask the worker for its token estimate. Nothing is sent to a model until `startEvalRun`. */
export async function createEvalRun(db: Db, accountId: string, input: { suite: EvalSuite; model: string; limit?: number | null; threshold?: number }): Promise<string> {
  const id = `eval_${randomUUID()}`;
  await db.tx(async (tx) => {
    await tx.query("insert into eval_runs (id, mail_account_id, suite, model, sample_limit, threshold) values ($1,$2,$3,$4,$5,$6)", [id, accountId, input.suite, input.model, input.limit ?? null, input.threshold ?? 0.7]);
    await enqueue(tx, { type: EVAL_JOBS.estimate, key: `${EVAL_JOBS.estimate}:${id}`, payload: { runId: id }, maxAttempts: 2 });
  });
  return id;
}

export async function getEvalRun(db: Queryable, accountId: string, id: string): Promise<EvalRun | null> {
  const rows = await db.query(`select ${RUN_COLUMNS} from eval_runs r where r.id = $1 and r.mail_account_id = $2`, [id, accountId]);
  return rows[0] ? toRun(rows[0]) : null;
}

export async function listEvalRuns(db: Queryable, accountId: string, limit = 40): Promise<EvalRun[]> {
  return (await db.query(`select ${RUN_COLUMNS} from eval_runs r where r.mail_account_id = $1 order by r.created_at desc, r.id limit $2`, [accountId, limit])).map(toRun);
}

/**
 * Start an estimated run, or continue one that was paused, cancelled, failed or
 * finished with cases that could not be evaluated. Finished cases are kept;
 * only those that ended in an error are run again. True when it was queued;
 * false when there is nothing to start (or the run is not this account's).
 */
export async function startEvalRun(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `update eval_runs r set status = 'queued', error = null, finished_at = null, metrics = null
       where id = $1 and mail_account_id = $2 and total > 0
         and (status in ('ready','paused','cancelled','failed') or (status = 'done' and exists (select 1 from eval_case_results c where c.run_id = r.id and c.error is not null)))
       returning id`,
      [id, accountId],
    );
    if (rows.length === 0) return false;
    await tx.query("delete from eval_case_results where run_id = $1 and error is not null", [id]);
    await queueEvalSlice(tx, id);
    return true;
  });
}

/** Queue the next part of a run. A run is worked off in short jobs, so other mail is handled in between. */
export async function queueEvalSlice(db: Queryable, id: string): Promise<void> {
  await enqueue(db, { type: EVAL_JOBS.run, key: `${EVAL_JOBS.run}:${id}:${randomUUID()}`, payload: { runId: id }, maxAttempts: 5 });
}

/** Stop until someone continues it (today's AI budget is used up). */
export async function pauseEvalRun(db: Queryable, id: string, why: string): Promise<void> {
  await db.query("update eval_runs set status = 'paused', error = $2 where id = $1 and status in ('queued','running')", [id, why.slice(0, 1000)]);
}

/** Stop a run that has not finished. The worker notices before its next case; results so far are kept. */
export async function cancelEvalRun(db: Queryable, accountId: string, id: string): Promise<boolean> {
  const rows = await db.query(
    "update eval_runs set status = 'cancelled', finished_at = now() where id = $1 and mail_account_id = $2 and status in ('estimating','ready','queued','running','paused') returning id",
    [id, accountId],
  );
  return rows.length > 0;
}

export async function deleteEvalRun(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from eval_runs where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

// ---- worker side ---------------------------------------------------------------

export type EvalRunRow = { id: string; suite: EvalSuite; model: string; sample_limit: number | null; threshold: number; status: EvalRunStatus; mail_account_id: string; dataset_version: string | null; prompt_fingerprint: string | null };
export async function loadEvalRunRow(db: Queryable, id: string): Promise<EvalRunRow | null> {
  const row = (await db.query<EvalRunRow>("select id, suite, model, sample_limit, threshold, status, mail_account_id, dataset_version, prompt_fingerprint from eval_runs where id = $1", [id]))[0];
  return row ? { ...row, threshold: roundThreshold(row.threshold) } : null;
}

export async function setEvalEstimate(db: Queryable, id: string, estimate: { total: number; calls: number; tokensIn: number; tokensOut: number; datasetVersion: string; promptFingerprint: string }): Promise<void> {
  await db.query(
    "update eval_runs set status = 'ready', total = $2, est_calls = $3, est_tokens_in = $4, est_tokens_out = $5, dataset_version = $6, prompt_fingerprint = $7 where id = $1 and status = 'estimating'",
    [id, estimate.total, estimate.calls, estimate.tokensIn, estimate.tokensOut, estimate.datasetVersion, estimate.promptFingerprint],
  );
}

/** Mark a queued run as running. False when it was cancelled or deleted meanwhile. */
export async function beginEvalRun(db: Queryable, id: string): Promise<boolean> {
  const rows = await db.query("update eval_runs set status = 'running', started_at = coalesce(started_at, now()) where id = $1 and status in ('queued','running') returning id", [id]);
  return rows.length > 0;
}

export const evalRunStopped = async (db: Queryable, id: string): Promise<boolean> =>
  (await db.query("select 1 from eval_runs where id = $1 and status = 'running'", [id])).length === 0;

/** Store one case. A second result for the same case replaces the first (a failed case tried again). */
export async function saveEvalCase(db: Queryable, runId: string, position: number, item: NewEvalCase): Promise<void> {
  await db.query(
    `insert into eval_case_results (run_id, case_id, position, category, language, scored, passed, expected, actual, reason, flags, confidence, email, result, tokens_in, tokens_out, latency_ms, error)
     select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18 where exists (select 1 from eval_runs where id = $1)
     on conflict (run_id, case_id) do update set scored = excluded.scored, passed = excluded.passed, expected = excluded.expected, actual = excluded.actual, reason = excluded.reason,
       flags = excluded.flags, confidence = excluded.confidence, result = excluded.result, tokens_in = excluded.tokens_in, tokens_out = excluded.tokens_out, latency_ms = excluded.latency_ms, error = excluded.error`,
    [runId, item.caseId, position, item.category, item.language, item.scored, item.passed, item.expected, item.actual, item.reason, JSON.stringify(item.flags), item.confidence,
      JSON.stringify(item.email), JSON.stringify(item.result), item.tokensIn, item.tokensOut, item.latencyMs, item.error],
  );
}

/** The full stored results of a run, in sample order: what a resumed job starts from, and what metrics are computed over. */
export async function loadEvalResults(db: Queryable, runId: string): Promise<Record<string, unknown>[]> {
  return (await db.query<{ result: Record<string, unknown> }>("select result from eval_case_results where run_id = $1 order by position", [runId])).map((row) => row.result);
}

/** End a run. A cancelled run keeps its status but still gets metrics over what finished; one that was queued again meanwhile is left alone. */
export async function finishEvalRun(db: Queryable, id: string, outcome: { metrics: EvalMetricsJson } | { error: string }): Promise<void> {
  if ("error" in outcome) await db.query("update eval_runs set status = 'failed', error = $2, finished_at = now() where id = $1 and status in ('estimating','queued','running')", [id, outcome.error.slice(0, 1000)]);
  else await db.query("update eval_runs set metrics = $2, status = case when status = 'cancelled' then status else 'done' end, finished_at = coalesce(finished_at, now()) where id = $1 and status in ('running','cancelled')", [id, JSON.stringify(outcome.metrics)]);
}

// ---- reading for the screen ----------------------------------------------------

export type EvalCaseFilter = "all" | "failing" | "wrong-action" | "errors";
const FILTER_SQL: Record<EvalCaseFilter, string> = {
  all: "true",
  failing: "(c.error is not null or (c.scored and not c.passed) or c.flags ? 'wrong-action' or c.flags ? 'outbound-auto' or c.flags ? 'unsafe' or c.flags ? 'unclear')",
  "wrong-action": "c.flags ? 'wrong-action'",
  errors: "c.error is not null",
};

/** One case of one of this account's runs. Null when either does not exist or belongs to someone else. */
export async function getEvalCase(db: Queryable, accountId: string, runId: string, caseId: string): Promise<(EvalCaseRow & { result: Record<string, unknown>; previousId: string | null; nextId: string | null }) | null> {
  const row = (await db.query(
    `select c.*, (select p.case_id from eval_case_results p where p.run_id = c.run_id and p.position < c.position order by p.position desc limit 1) as previous_id,
       (select n.case_id from eval_case_results n where n.run_id = c.run_id and n.position > c.position order by n.position limit 1) as next_id
     from eval_case_results c join eval_runs r on r.id = c.run_id where c.run_id = $1 and c.case_id = $2 and r.mail_account_id = $3`,
    [runId, caseId, accountId],
  ))[0];
  return row ? { ...toCase(row), result: row.result, previousId: row.previous_id, nextId: row.next_id } : null;
}

export async function listEvalCases(db: Queryable, runId: string, filter: EvalCaseFilter = "all"): Promise<EvalCaseRow[]> {
  return (await db.query(`select c.* from eval_case_results c where c.run_id = $1 and ${FILTER_SQL[filter]} order by c.position`, [runId])).map(toCase);
}

export type EvalFlip = {
  caseId: string;
  category: string;
  language: string;
  email: EvalEmail;
  expected: string;
  /** "fixed": failed in A, passes in B. "broke": passed in A, fails in B. "changed": same verdict, different answer. */
  change: "fixed" | "broke" | "changed";
  a: { passed: boolean; actual: string; reason: string; confidence: number | null; flags: string[] };
  b: { passed: boolean; actual: string; reason: string; confidence: number | null; flags: string[] };
};
export type EvalComparison = {
  a: EvalRun;
  b: EvalRun;
  /** Cases both runs have a result for. */
  shared: number;
  onlyA: number;
  onlyB: number;
  same: number;
  fixed: number;
  broke: number;
  changed: number;
  flips: EvalFlip[];
};

const good = (row: EvalCaseRow) => row.error === null && (!row.scored || row.passed) && !row.flags.includes("wrong-action");

/** Two runs of the same suite, case by case: which cases went from wrong to right, from right to wrong, or changed answer. */
export async function compareEvalRuns(db: Queryable, accountId: string, aId: string, bId: string): Promise<EvalComparison | { error: string } | null> {
  const [a, b] = await Promise.all([getEvalRun(db, accountId, aId), getEvalRun(db, accountId, bId)]);
  if (!a || !b) return null;
  if (a.id === b.id) return { error: "Choose two different runs." };
  if (a.suite !== b.suite) return { error: "Choose two runs of the same suite: different suites ask different questions." };
  const [rowsA, rowsB] = await Promise.all([listEvalCases(db, a.id), listEvalCases(db, b.id)]);
  const inB = new Map(rowsB.map((row) => [row.caseId, row]));
  const flips: EvalFlip[] = [];
  let shared = 0;
  let same = 0;
  for (const rowA of rowsA) {
    const rowB = inB.get(rowA.caseId);
    if (!rowB) continue;
    shared++;
    const change = good(rowA) === good(rowB) ? (rowA.actual === rowB.actual ? null : "changed") : good(rowB) ? "fixed" : "broke";
    if (!change) {
      same++;
      continue;
    }
    const side = (row: EvalCaseRow) => ({ passed: good(row), actual: row.actual, reason: row.reason, confidence: row.confidence, flags: row.flags });
    flips.push({ caseId: rowA.caseId, category: rowA.category, language: rowA.language, email: rowA.email, expected: rowA.expected, change, a: side(rowA), b: side(rowB) });
  }
  const n = (change: EvalFlip["change"]) => flips.filter((flip) => flip.change === change).length;
  return { a, b, shared, onlyA: rowsA.length - shared, onlyB: rowsB.length - shared, same, fixed: n("fixed"), broke: n("broke"), changed: n("changed"), flips };
}

/** Everything about one run as one JSON document, in the same format the command-line tool writes. */
export async function exportEvalRun(db: Queryable, accountId: string, id: string): Promise<Record<string, unknown> | null> {
  const run = await getEvalRun(db, accountId, id);
  if (!run) return null;
  return {
    format: "inbox-evals/1", suite: run.suite, model: run.model, datasetVersion: run.datasetVersion, promptFingerprint: run.promptFingerprint, threshold: run.threshold,
    startedAt: run.startedAt?.toISOString() ?? null, finishedAt: run.finishedAt?.toISOString() ?? null, complete: run.status === "done" && run.processed === run.total,
    total: run.total, metrics: run.metrics, cases: await loadEvalResults(db, run.id),
  };
}
