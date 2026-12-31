import type { Db, Queryable } from "./db";

export type Job = {
  id: string;
  type: string;
  key: string;
  payload: Record<string, any>;
  attempts: number;
  max_attempts: number;
};

/**
 * Enqueue a job. The key makes it idempotent: enqueueing the same key twice
 * creates one job. Pass a transaction to enqueue atomically with other writes.
 */
export async function enqueue(
  db: Queryable,
  job: { type: string; key: string; payload?: Record<string, unknown>; maxAttempts?: number; /** Do not start before this time. Default: now. */ runAt?: Date },
): Promise<boolean> {
  const rows = await db.query(
    `insert into jobs (type, key, payload, max_attempts, run_at) values ($1, $2, $3, $4, coalesce($5, now()))
     on conflict (key) do nothing returning id`,
    [job.type, job.key, JSON.stringify(job.payload ?? {}), job.maxAttempts ?? 5, job.runAt ?? null],
  );
  return rows.length > 0;
}

/** Claim one ready job. Safe with several workers: a job is handed to one of them. */
export async function claim(db: Queryable): Promise<Job | null> {
  const rows = await db.query<Job>(
    `update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
     where id = (
       select id from jobs where status = 'queued' and run_at <= now()
       order by run_at, id for update skip locked limit 1
     )
     returning id, type, key, payload, attempts, max_attempts`,
  );
  return rows[0] ?? null;
}

export async function complete(db: Queryable, id: string): Promise<void> {
  await db.query("update jobs set status = 'done', finished_at = now(), locked_at = null where id = $1", [id]);
}

/** Retry with backoff, or dead-letter after the last attempt. Returns the new status. */
export async function fail(db: Queryable, job: Job, error: unknown, backoffSeconds = backoff(job.attempts)): Promise<"queued" | "dead"> {
  const message = error instanceof Error ? error.message : String(error);
  const dead = job.attempts >= job.max_attempts;
  await db.query(
    `update jobs set status = $2, last_error = $3, locked_at = null,
       run_at = now() + ($4 || ' seconds')::interval,
       finished_at = case when $2 = 'dead' then now() else null end
     where id = $1`,
    [job.id, dead ? "dead" : "queued", message.slice(0, 2000), String(dead ? 0 : backoffSeconds)],
  );
  return dead ? "dead" : "queued";
}

/** Return jobs to the queue whose worker died while holding them. */
export async function requeueStale(db: Queryable, olderThanSeconds = 300): Promise<number> {
  const rows = await db.query(
    `update jobs set status = 'queued', locked_at = null
     where status = 'running' and locked_at < now() - ($1 || ' seconds')::interval returning id`,
    [String(olderThanSeconds)],
  );
  return rows.length;
}

/** Put a dead job back in the queue (the retry button in the activity screen). */
export async function retryDead(db: Queryable, id: string): Promise<void> {
  await db.query("update jobs set status = 'queued', attempts = 0, run_at = now(), finished_at = null where id = $1 and status = 'dead'", [id]);
}

export function backoff(attempt: number): number {
  return Math.min(900, 5 * 4 ** (attempt - 1)); // 5s, 20s, 80s, 320s, 900s
}

export type Handlers = Record<string, (job: Job) => Promise<void>>;

/** Process one job if any is ready. Returns false when the queue is empty. */
export async function runOne(db: Db, handlers: Handlers, opts: { backoffSeconds?: number } = {}): Promise<boolean> {
  const job = await claim(db);
  if (!job) return false;
  try {
    const handler = handlers[job.type];
    if (!handler) throw new Error(`No handler for job type ${job.type}`);
    await handler(job);
    await complete(db, job.id);
  } catch (error) {
    await fail(db, job, error, opts.backoffSeconds);
  }
  return true;
}

/** Drain the queue (used by tests and by the worker loop). */
export async function runUntilEmpty(db: Db, handlers: Handlers, opts: { backoffSeconds?: number; limit?: number } = {}): Promise<number> {
  let count = 0;
  while (count < (opts.limit ?? 1000) && (await runOne(db, handlers, opts))) count++;
  return count;
}
