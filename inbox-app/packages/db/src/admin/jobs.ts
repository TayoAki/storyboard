import type { Db, Queryable } from "../db";
import { adminQuery } from "./columns";
import { logAdmin, notFoundResult, type AdminResult, type Operator } from "./log";

/** The queue, across mailboxes. Kinds, times and fixed words for errors: never a payload or a message. */

export type QueueRow = { type: string; due: number; planned: number; running: number; held: number; dead: number; oldest_seconds: number | null; done_day: number };
/** Per kind of job. "due" should have started; "planned" is for later; "held" belongs to a paused mailbox. */
export const queueByType = (db: Queryable) => adminQuery<QueueRow>(
  db,
  `select j.type, count(*) filter (where j.status = 'queued' and j.run_at <= now())::int as due,
     count(*) filter (where j.status = 'queued' and j.run_at > now() and j.held_run_at is null)::int as planned,
     count(*) filter (where j.status = 'running')::int as running, count(*) filter (where j.status = 'queued' and j.held_run_at is not null)::int as held,
     count(*) filter (where j.status = 'dead')::int as dead,
     extract(epoch from now() - min(j.run_at) filter (where j.status = 'queued' and j.run_at <= now()))::int as oldest_seconds,
     count(*) filter (where j.status = 'done' and j.finished_at > now() - interval '24 hours')::int as done_day
   from jobs j where j.status <> 'done' or j.finished_at > now() - interval '24 hours' group by j.type order by due desc, running desc, j.type`,
);

/** A job that has run this long is slow: the worker's own limit before it hands a silent job to someone else is five minutes. */
export const SLOW_SECONDS = 60;
const SECONDS = "extract(epoch from coalesce(j.finished_at, now()) - j.started_at)::float8";

export type SpeedRow = { type: string; runs: number; half_seconds: number; most_seconds: number; longest_seconds: number };
/** How long the last attempt took, for jobs finished in the last day. Jobs from before times were recorded are left out. */
export const speedByType = (db: Queryable) => adminQuery<SpeedRow>(
  db,
  `select j.type, count(*)::int as runs, percentile_cont(0.5) within group (order by ${SECONDS}) as half_seconds,
     percentile_cont(0.95) within group (order by ${SECONDS}) as most_seconds, max(${SECONDS}) as longest_seconds
   from jobs j where j.status = 'done' and j.finished_at > now() - interval '24 hours' and j.started_at is not null group by j.type order by most_seconds desc, j.type`,
);

export type JobRow = {
  id: string; type: string; status: string; attempts: number; max_attempts: number; run_at: Date; created_at: Date; started_at: Date | null; finished_at: Date | null;
  held_run_at: Date | null; mailbox_id: string | null; error_class: string | null; retry_state: string | null; seconds: number | null;
};
const JOB = `select j.id::text as id, j.type, j.status, j.attempts, j.max_attempts, j.run_at, j.created_at, j.started_at, j.finished_at, j.held_run_at, j.mailbox_id, j.error_class, j.retry_state, ${SECONDS} as seconds from jobs j`;

/** Running for too long now, then the slowest that finished in the last day. */
export async function slowJobs(db: Queryable, limit = 15): Promise<{ running: JobRow[]; finished: JobRow[] }> {
  const [running, finished] = await Promise.all([
    adminQuery<JobRow>(db, `${JOB} where j.status = 'running' and j.started_at < now() - make_interval(secs => $1) order by j.started_at limit $2`, [SLOW_SECONDS, limit]),
    adminQuery<JobRow>(db, `${JOB} where j.status = 'done' and j.finished_at > now() - interval '24 hours' and ${SECONDS} >= $1 order by seconds desc limit $2`, [SLOW_SECONDS, limit]),
  ]);
  return { running, finished };
}

export type JobHour = { hour: string; done: number; dead: number };
/** One kind of job: the last 24 hours by hour (UTC), why it failed, and the latest ones. Null when no such job was ever queued. */
export async function jobType(db: Queryable, type: string) {
  const [any] = await adminQuery(db, "select j.id from jobs j where j.type = $1 limit 1", [type]);
  if (!any) return null;
  const [hours, errors, recent] = await Promise.all([
    adminQuery<JobHour>(
      db,
      `select to_char(h.at at time zone 'UTC', 'HH24:00') as hour, count(j.id) filter (where j.status = 'done')::int as done, count(j.id) filter (where j.status = 'dead')::int as dead
       from generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') h(at)
       left join jobs j on j.type = $1 and j.finished_at >= h.at and j.finished_at < h.at + interval '1 hour' group by h.at order by h.at`,
      [type],
    ),
    adminQuery<{ error_class: string; dead: number; trying: number }>(
      db,
      `select j.error_class, count(*) filter (where j.status = 'dead')::int as dead, count(*) filter (where j.status in ('queued', 'running'))::int as trying
       from jobs j where j.type = $1 and j.status <> 'done' and j.error_class is not null group by j.error_class order by dead desc, trying desc`,
      [type],
    ),
    adminQuery<JobRow>(db, `${JOB} where j.type = $1 order by (j.status in ('running', 'dead')) desc, coalesce(j.finished_at, j.created_at) desc limit 25`, [type]),
  ]);
  return { hours, errors, recent };
}

export type DeadFilter = { type?: string; error?: string; mailbox?: string; page?: number };
export const DEAD_PER_PAGE = 50;
export async function deadJobs(db: Queryable, filter: DeadFilter = {}): Promise<{ jobs: JobRow[]; total: number; types: string[]; errors: string[] }> {
  const where = "where j.status = 'dead' and ($1::text is null or j.type = $1) and ($2::text is null or j.error_class = $2) and ($3::text is null or j.mailbox_id = $3)";
  const args = [filter.type || null, filter.error || null, filter.mailbox || null];
  const [jobs, [count], kinds] = await Promise.all([
    adminQuery<JobRow>(db, `${JOB} ${where} order by j.finished_at desc nulls last, j.id desc limit ${DEAD_PER_PAGE} offset $4`, [...args, (Math.max(1, filter.page ?? 1) - 1) * DEAD_PER_PAGE]),
    adminQuery<{ n: number }>(db, `select count(*)::int as n from jobs j ${where}`, args),
    adminQuery<{ type: string; error_class: string | null }>(db, "select distinct j.type, j.error_class from jobs j where j.status = 'dead'"),
  ]);
  return { jobs, total: count?.n ?? 0, types: [...new Set(kinds.map((row) => row.type))].sort(), errors: [...new Set(kinds.flatMap((row) => row.error_class ?? []))].sort() };
}

const isJobId = (id: string) => /^\d{1,18}$/.test(id);
export async function adminJob(db: Queryable, id: string): Promise<JobRow | null> {
  return isJobId(id) ? ((await adminQuery<JobRow>(db, `${JOB} where j.id = $1`, [id]))[0] ?? null) : null;
}

/** Why a dead job may or may not be run again, by `retry_state` (decided by admin_retry_state in migration 350). */
export const RETRY_WORDS: Record<string, string> = {
  safe: "It can be run again. Nothing it already did is done twice.",
  unknown: "An email may already have gone out, and nobody can tell from here. Only the customer can settle it, on their Failures screen.",
  finished: "What it was for has been settled since, so there is nothing left to run.",
  not_offered: "This kind of job sends or posts something by itself, or has not been checked for running twice, so it is not run again from here.",
};

/**
 * Put a dead job back in the queue. The question "could this send an email
 * twice?" is asked in the same statement that changes the job, and only "safe"
 * passes. Pressing twice does nothing more: the job is no longer dead.
 */
export async function retryJobAsOperator(db: Db, by: Operator, id: string, reason: string): Promise<AdminResult> {
  if (!isJobId(id)) return notFoundResult("job");
  return db.tx(async (tx): Promise<AdminResult> => {
    const rows = await tx.query<{ mailbox_id: string | null; type: string }>(
      `update jobs set status = 'queued', attempts = 0, run_at = now(), finished_at = null, locked_at = null
       where id = $1 and status = 'dead' and admin_retry_state(type, payload) = 'safe' returning mailbox_id, type`,
      [id],
    );
    if (rows[0]) {
      await logAdmin(tx, by, { action: "job_retried", targetKind: "job", targetId: id, mailboxId: rows[0].mailbox_id, reason, detail: { type: rows[0].type } });
      return { ok: true };
    }
    const job = await adminJob(tx, id);
    if (!job) return notFoundResult("job");
    if (job.status !== "dead") return { ok: true, already: true };
    return { ok: false, code: "refused", message: RETRY_WORDS[job.retry_state ?? "not_offered"] ?? RETRY_WORDS.not_offered! };
  });
}
