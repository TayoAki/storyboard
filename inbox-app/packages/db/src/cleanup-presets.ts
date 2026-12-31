import { randomUUID } from "node:crypto";
import {
  CLEANUP_RUN_CAP, CLEANUP_SCAN_CAP, cleanupPeriod, growthGuard, nextCleanupRun, parseCleanupAction, parseCleanupCriteria, SCHEDULE_CAP_DEFAULT,
  type CleanupAction, type CleanupCriteria, type CleanupSchedule,
} from "@app/core";
import type { MailReader } from "@app/mail";
import type { Db, Queryable } from "./db";
import { fillCleanupRunItems, queueCleanupJob } from "./cleanup-runs";
import { CLEANUP_JOBS, runCleanupScan, type CleanupRequest } from "./cleanup-scan";
import type { MailAccount } from "./repo";

/**
 * Saved cleanups and their schedule. A saved cleanup can run on its own,
 * weekly or monthly. Each run is claimed in `cleanup_runs` under the preset
 * and the period before anything else happens, so it happens at most once per
 * period however many jobs there are; the job for the next period is queued
 * when one ends, and replaced whenever the preset changes.
 */

export const MAX_CLEANUP_PRESETS = 30;
const SCHEDULES: CleanupSchedule[] = ["off", "weekly", "monthly"];
export const scheduledCleanupKey = (presetId: string, period: string) => `${CLEANUP_JOBS.scheduled}:${presetId}:${period}`;

export type CleanupPreset = {
  id: string;
  name: string;
  criteria: CleanupCriteria;
  action: CleanupAction;
  schedule: CleanupSchedule;
  /** Most conversations one scheduled run changes. */
  scheduleCap: number;
  /** What the last accepted run (or the preview when the schedule was set) found. */
  baselineCount: number | null;
  /** Set when a scheduled run was held because it would touch far more mail than the last one. */
  pausedAt: Date | null;
  pausedReason: string | null;
  /** When the next scheduled run starts. Null when off or paused. */
  nextRunAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const toPreset = (row: any): CleanupPreset => ({
  id: row.id, name: row.name, criteria: row.criteria, action: row.action, schedule: row.schedule, scheduleCap: row.schedule_cap, baselineCount: row.baseline_count,
  pausedAt: row.paused_at, pausedReason: row.paused_reason, nextRunAt: row.next_run_at ?? null, createdAt: row.created_at, updatedAt: row.updated_at,
});

const PRESET_SELECT = `select p.*, (select min(j.run_at) from jobs j where j.type = '${CLEANUP_JOBS.scheduled}' and j.status = 'queued' and j.payload->>'presetId' = p.id) as next_run_at from cleanup_presets p`;

export async function listCleanupPresets(db: Queryable, accountId: string): Promise<CleanupPreset[]> {
  return (await db.query(`${PRESET_SELECT} where p.mail_account_id = $1 order by lower(p.name), p.id`, [accountId])).map(toPreset);
}

export async function getCleanupPreset(db: Queryable, accountId: string, presetId: string): Promise<CleanupPreset | null> {
  const [row] = await db.query(`${PRESET_SELECT} where p.id = $1 and p.mail_account_id = $2`, [presetId, accountId]);
  return row ? toPreset(row) : null;
}

export type CleanupPresetInput = {
  name?: unknown; criteria?: unknown; action?: unknown; schedule?: unknown; scheduleCap?: unknown;
  /** A finished preview of this account: what it found becomes the size the growth guard compares the first scheduled run with. */
  baselineScanId?: string;
};

/**
 * Create a saved cleanup (no `presetId`: name, criteria and action are needed)
 * or change one (only the fields given). Whatever changed, the queue ends up
 * holding exactly the job for the preset's next period, or none when its
 * schedule is off or it is paused.
 */
export async function saveCleanupPreset(db: Db, input: { accountId: string; presetId?: string; values: CleanupPresetInput; now?: Date }): Promise<CleanupRequest<{ presetId: string }>> {
  const { values } = input;
  const fail = (error: string) => ({ ok: false as const, error });
  const creating = !input.presetId;
  const set: Record<string, unknown> = {};
  if (values.name !== undefined || creating) {
    if (typeof values.name !== "string" || !values.name.trim() || values.name.trim().length > 80) return fail("Give the cleanup a name of up to 80 characters.");
    set.name = values.name.trim();
  }
  if (values.criteria !== undefined || creating) {
    const parsed = parseCleanupCriteria(values.criteria);
    if (!parsed.ok) return parsed;
    set.criteria = JSON.stringify(parsed.value);
  }
  if (values.action !== undefined || creating) {
    const parsed = parseCleanupAction(values.action);
    if (!parsed.ok) return parsed;
    set.action = JSON.stringify(parsed.value);
  }
  if (values.schedule !== undefined) {
    if (!SCHEDULES.includes(values.schedule as CleanupSchedule)) return fail("Choose off, weekly or monthly.");
    set.schedule = values.schedule;
  }
  if (values.scheduleCap !== undefined) {
    if (typeof values.scheduleCap !== "number" || !Number.isInteger(values.scheduleCap) || values.scheduleCap < 1 || values.scheduleCap > CLEANUP_RUN_CAP) return fail(`A scheduled run can change between 1 and ${CLEANUP_RUN_CAP.toLocaleString("en-US")} conversations.`);
    set.schedule_cap = values.scheduleCap;
  }

  return db.tx(async (tx) => {
    if (values.baselineScanId) {
      const [scan] = await tx.query("select matched from cleanup_scans where id = $1 and mail_account_id = $2 and status = 'done'", [values.baselineScanId, input.accountId]);
      if (scan) set.baseline_count = scan.matched;
    }
    if (set.name !== undefined) {
      const taken = await tx.query("select 1 from cleanup_presets where mail_account_id = $1 and lower(name) = lower($2) and id is distinct from $3", [input.accountId, set.name, input.presetId ?? null]);
      if (taken.length > 0) return fail("You already have a saved cleanup with that name.");
    }
    let presetId = input.presetId;
    if (!presetId) {
      const n = (await tx.query<{ n: number }>("select count(*)::int as n from cleanup_presets where mail_account_id = $1", [input.accountId]))[0]!.n;
      if (n >= MAX_CLEANUP_PRESETS) return fail(`You can save up to ${MAX_CLEANUP_PRESETS} cleanups. Delete one first.`);
      presetId = `cp_${randomUUID()}`;
      await tx.query(
        "insert into cleanup_presets (id, mail_account_id, name, criteria, action, schedule, schedule_cap, baseline_count) values ($1, $2, $3, $4, $5, $6, $7, $8)",
        [presetId, input.accountId, set.name, set.criteria, set.action, set.schedule ?? "off", set.schedule_cap ?? SCHEDULE_CAP_DEFAULT, set.baseline_count ?? null],
      );
    } else {
      const columns = Object.keys(set);
      const assignments = [...columns.map((column, index) => `${column} = $${index + 3}`), "updated_at = now()"];
      const rows = await tx.query(`update cleanup_presets set ${assignments.join(", ")} where id = $1 and mail_account_id = $2 returning id`, [presetId, input.accountId, ...columns.map((column) => set[column])]);
      if (rows.length === 0) return fail("That saved cleanup was not found.");
    }
    await scheduleCleanupPreset(tx, presetId, input.now);
    return { ok: true as const, presetId };
  });
}

/** Delete a saved cleanup and its waiting job. Its past runs stay in the history. */
export async function deleteCleanupPreset(db: Db, input: { accountId: string; presetId: string }): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query("select id from cleanup_presets where id = $1 and mail_account_id = $2 for update", [input.presetId, input.accountId]);
    if (rows.length === 0) return false;
    await tx.query("delete from jobs where type = $1 and status = 'queued' and payload->>'presetId' = $2", [CLEANUP_JOBS.scheduled, input.presetId]);
    await tx.query("delete from cleanup_presets where id = $1", [input.presetId]);
    return true;
  });
}

/**
 * Let a held cleanup run again on schedule. The size that tripped the guard
 * becomes the new reference, so the next run is compared with it (unless the
 * criteria were changed since: then the old reference stays). Nothing
 * runs now: the next run is the next period's.
 */
export async function resumeCleanupPreset(db: Db, input: { accountId: string; presetId: string; now?: Date }): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `update cleanup_presets p set paused_at = null, paused_reason = null, updated_at = now(),
         baseline_count = coalesce((select case when r.criteria = p.criteria then r.previewed end from cleanup_runs r where r.preset_id = p.id and r.status = 'held' order by r.created_at desc limit 1), p.baseline_count)
       where p.id = $1 and p.mail_account_id = $2 and p.paused_at is not null returning p.id`,
      [input.presetId, input.accountId],
    );
    if (rows.length === 0) return false;
    await scheduleCleanupPreset(tx, input.presetId, input.now);
    return true;
  });
}

/**
 * Make the queue hold exactly one upcoming job for the preset, or none when
 * its schedule is off, it is paused or it is gone. Call inside a transaction.
 * The key carries the preset and the period; a period that already has a run,
 * or whose job is running now, is passed over. With `keepPreparing`, a job
 * that is still preparing this period's run (waiting for a retry, or for its
 * next slice of time) stays; without it (the person changed the preset) it
 * goes, and that run is recorded as interrupted.
 */
export async function scheduleCleanupPreset(tx: Queryable, presetId: string, now = new Date(), opts: { keepPreparing?: boolean } = {}): Promise<{ period: string; runAt: Date } | null> {
  const [preset] = await tx.query("select id, mail_account_id, schedule, paused_at from cleanup_presets where id = $1 for update", [presetId]);
  const keep = Boolean(opts.keepPreparing && preset && preset.schedule !== "off" && !preset.paused_at);
  await tx.query(
    `delete from jobs j where j.type = $1 and j.status = 'queued' and j.payload->>'presetId' = $2
       and not ($3 and exists (select 1 from cleanup_runs r where r.job_id = j.id and r.status = 'preparing'))`,
    [CLEANUP_JOBS.scheduled, presetId, keep],
  );
  // A run whose job was just removed while it waited for a retry would otherwise stay "preparing" for ever.
  await tx.query(
    `update cleanup_runs r set status = 'failed', finished_at = now(), note = 'The scheduled cleanup was interrupted and did not run.'
     where r.preset_id = $1 and r.status = 'preparing' and not exists (select 1 from jobs j where j.id = r.job_id and j.status in ('queued', 'running'))`,
    [presetId],
  );
  if (!preset || preset.schedule === "off" || preset.paused_at) return null;

  let next = nextCleanupRun(preset.schedule, now);
  for (let tries = 0; tries < 4; tries++) {
    const taken = await tx.query(
      "select 1 from cleanup_runs where preset_id = $1 and period = $2 union all select 1 from jobs where key = $3 and status = 'running'",
      [presetId, next.period, scheduledCleanupKey(presetId, next.period)],
    );
    if (taken.length === 0) break;
    next = nextCleanupRun(preset.schedule, next.runAt);
  }
  await tx.query(
    `insert into jobs (type, key, payload, run_at) values ($1, $2, $3, $4)
     on conflict (key) do update set status = 'queued', payload = excluded.payload, run_at = excluded.run_at, attempts = 0, finished_at = null, last_error = null, locked_at = null
       where jobs.status in ('done', 'dead')`,
    [CLEANUP_JOBS.scheduled, scheduledCleanupKey(presetId, next.period), JSON.stringify({ accountId: preset.mail_account_id, presetId, period: next.period }), next.runAt],
  );
  return next;
}

export type ScheduledOutcome = "more" | "skipped" | "stale" | "already" | "held" | "nothing" | "started";

/**
 * The scheduled job for one preset and period. Claims the period, previews
 * (read-only), applies the growth guard, and only then hands the run to the
 * same machinery a run started by hand uses. Safe to retry and safe to
 * duplicate: the claim is a unique row, only the job that made it may go on
 * preparing it, and the hand-over happens once. A long preview is done in
 * slices: "more" means a follow-on job has taken over the claim. Always leaves
 * the next period's job in the queue (unless the preset is off, paused or gone).
 */
export async function runScheduledCleanup(
  db: Db, reader: MailReader, account: MailAccount, job: { id: string | number; payload: Record<string, any> }, opts: { now?: Date; beat?: () => Promise<unknown>; scanCap?: number; sliceMs?: number } = {},
): Promise<ScheduledOutcome> {
  const now = opts.now ?? new Date();
  const presetId = String(job.payload.presetId ?? "");
  const [preset] = await db.query("select * from cleanup_presets where id = $1 and mail_account_id = $2", [presetId, account.id]);
  if (!preset || preset.schedule === "off" || preset.paused_at) return "skipped";
  try {
    // A job that surfaces late (a manual retry weeks later) must not run an old period.
    if (job.payload.period !== cleanupPeriod(preset.schedule, now)) return "stale";
    const runId = `cr_${randomUUID()}`;
    const claimed = await db.query(
      `insert into cleanup_runs (id, mail_account_id, preset_id, preset_name, trigger, period, job_id, criteria, action, status)
       values ($1, $2, $3, $4, 'scheduled', $5, $6, $7, $8, 'preparing') on conflict (preset_id, period) where period is not null do nothing returning id`,
      [runId, account.id, preset.id, preset.name, job.payload.period, job.id, JSON.stringify(preset.criteria), JSON.stringify(preset.action)],
    );
    const [run] = await db.query("select * from cleanup_runs where preset_id = $1 and period = $2", [preset.id, job.payload.period]);
    // Someone else's claim, or a run that is already past preparing: this period is taken.
    if (!run || run.status !== "preparing" || (claimed.length === 0 && String(run.job_id) !== String(job.id))) return "already";

    let scanId: string | null = run.scan_id;
    if (!scanId) {
      scanId = `cs_${randomUUID()}`;
      await db.tx(async (tx) => {
        await tx.query("insert into cleanup_scans (id, mail_account_id, preset_id, criteria, scan_cap) values ($1, $2, $3, $4, $5)", [scanId, account.id, preset.id, JSON.stringify(run.criteria), opts.scanCap ?? CLEANUP_SCAN_CAP]);
        await tx.query("update cleanup_runs set scan_id = $2 where id = $1", [run.id, scanId]);
      });
    }
    if ((await runCleanupScan(db, reader, account, scanId, { now, beat: opts.beat, sliceMs: opts.sliceMs })) === "more") {
      await db.tx(async (tx) => {
        const [next] = await tx.query("insert into jobs (type, key, payload) values ($1, $2, $3) returning id", [CLEANUP_JOBS.scheduled, `${scheduledCleanupKey(preset.id, job.payload.period)}:${randomUUID()}`, JSON.stringify(job.payload)]);
        await tx.query("update cleanup_runs set job_id = $2 where id = $1 and status = 'preparing'", [run.id, next.id]);
      });
      return "more";
    }
    const [scan] = await db.query("select status, matched from cleanup_scans where id = $1", [scanId]);
    if (scan?.status !== "done") throw new Error("The preview for a scheduled cleanup did not finish");

    const guard = growthGuard(preset.baseline_count, scan.matched);
    return await db.tx(async (tx) => {
      const total = guard.ok ? Math.min(scan.matched, preset.schedule_cap) : 0;
      const status = !guard.ok ? "held" : total === 0 ? "done" : "queued";
      const note = !guard.ok ? guard.reason : total === 0 ? "Nothing matched, so nothing was changed." : scan.matched > total ? `Limited to ${total.toLocaleString("en-US")} of ${scan.matched.toLocaleString("en-US")} matching conversations.` : null;
      const handed = await tx.query(
        "update cleanup_runs set status = $2, previewed = $3, total = $4, note = $5, finished_at = case when $2 = 'queued' then null else now() end where id = $1 and status = 'preparing' returning id",
        [run.id, status, scan.matched, total, note],
      );
      if (handed.length === 0) return "already" as const;
      if (!guard.ok) {
        await tx.query("update cleanup_presets set paused_at = now(), paused_reason = $2 where id = $1", [preset.id, guard.reason]);
        return "held" as const;
      }
      await tx.query("update cleanup_presets set baseline_count = $2 where id = $1", [preset.id, scan.matched]);
      if (total === 0) return "nothing" as const;
      await fillCleanupRunItems(tx, run.id, scanId!, total);
      await queueCleanupJob(tx, CLEANUP_JOBS.run, { accountId: account.id, runId: run.id });
      return "started" as const;
    });
  } finally {
    await db.tx((tx) => scheduleCleanupPreset(tx, preset.id, now, { keepPreparing: true }));
  }
}

/** After the scheduled job's last attempt failed: record it, so the period is not left "preparing". */
export async function failScheduledCleanup(db: Queryable, jobId: string | number, error: string): Promise<void> {
  await db.query("update cleanup_runs set status = 'failed', note = $2, finished_at = now() where job_id = $1 and status = 'preparing'", [jobId, `The scheduled cleanup could not be prepared: ${error.slice(0, 300)}`]);
}

/** The mailbox was not connected when a scheduled run was due: say so in the history and wait for the next period. */
export async function skipScheduledCleanup(db: Db, job: { id: string | number; payload: Record<string, any> }, now = new Date()): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query(
      `insert into cleanup_runs (id, mail_account_id, preset_id, preset_name, trigger, period, job_id, criteria, action, status, finished_at, note)
       select $1, p.mail_account_id, p.id, p.name, 'scheduled', $3, $4, p.criteria, p.action, 'failed', now(), 'The mailbox was not connected, so this run did not happen.'
       from cleanup_presets p where p.id = $2 and p.mail_account_id = $5 and p.schedule <> 'off' and p.paused_at is null
       on conflict (preset_id, period) where period is not null do nothing`,
      [`cr_${randomUUID()}`, job.payload.presetId, job.payload.period, job.id, job.payload.accountId],
    );
    await scheduleCleanupPreset(tx, String(job.payload.presetId ?? ""), now);
  });
}
