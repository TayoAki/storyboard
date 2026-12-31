import { randomUUID } from "node:crypto";
import { checkStatusLabels, DEFAULT_STATUS_LABELS, type StatusLabelNames } from "@app/core";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

/**
 * Labels in the mailbox that follow reply tracking. This file keeps the
 * settings and asks for work; the worker changes the mailbox
 * (apps/worker/src/features/status-labels.ts). `status_labels` lists every
 * label the app put on a message. Anything not listed there is the user's.
 */
export const STATUS_LABEL_JOBS = { sync: "status-label-sync", clear: "status-label-clear" } as const;

export type StatusLabelSettings = { enabled: boolean; names: StatusLabelNames; clearedAt: Date | null };

const toSettings = (row: any): StatusLabelSettings =>
  row ? { enabled: row.enabled, names: { needsReply: row.needs_reply_label, waiting: row.waiting_label, done: row.done_label }, clearedAt: row.cleared_at } : { enabled: false, names: DEFAULT_STATUS_LABELS, clearedAt: null };

/** With `lock`, "turn off and remove all" waits until this transaction ends, so no label can slip in behind it. */
export async function getStatusLabelSettings(db: Queryable, accountId: string, lock = false): Promise<StatusLabelSettings> {
  return toSettings((await db.query(`select * from status_label_settings where mail_account_id = $1${lock ? " for share" : ""}`, [accountId]))[0]);
}

/** After a conversation's state changed: bring its label in step. Does nothing while the feature is off. */
export async function requestLabelSync(db: Queryable, accountId: string, threadRowId: string): Promise<void> {
  if (!(await getStatusLabelSettings(db, accountId)).enabled) return;
  await enqueue(db, { type: STATUS_LABEL_JOBS.sync, key: `${STATUS_LABEL_JOBS.sync}:${threadRowId}:${randomUUID()}`, payload: { accountId, threadRowId } });
}

/**
 * Turn the labels on, or rename them. Open conversations get theirs now, and
 * conversations that already carry one are renamed. Finished conversations
 * from before are left alone.
 */
export async function saveStatusLabels(db: Db, accountId: string, names: StatusLabelNames): Promise<{ ok: true } | { ok: false; issues: Partial<Record<keyof StatusLabelNames, string>> }> {
  const issues = checkStatusLabels(names);
  if (Object.keys(issues).length > 0) return { ok: false, issues };
  await db.tx(async (tx) => {
    await tx.query(
      `insert into status_label_settings (mail_account_id, enabled, needs_reply_label, waiting_label, done_label) values ($1, true, $2, $3, $4)
       on conflict (mail_account_id) do update set enabled = true, needs_reply_label = excluded.needs_reply_label, waiting_label = excluded.waiting_label,
         done_label = excluded.done_label, cleared_at = null, updated_at = now()`,
      [accountId, names.needsReply.trim(), names.waiting.trim(), names.done.trim()],
    );
    await tx.query(
      `insert into jobs (type, key, payload)
       select $2, $2 || ':' || t.id || ':' || $3, jsonb_build_object('accountId', $1::text, 'threadRowId', t.id)
       from reply_threads t where t.mail_account_id = $1 and (t.state <> 'closed' or exists (select 1 from status_labels l where l.reply_thread_id = t.id))`,
      [accountId, STATUS_LABEL_JOBS.sync, randomUUID()],
    );
  });
  return { ok: true };
}

/** Turn the feature off and take back every label the app added. Also the "try again" after a partly failed removal. */
export async function clearStatusLabels(db: Db, accountId: string): Promise<{ removing: number }> {
  return db.tx(async (tx) => {
    await tx.query("update status_label_settings set enabled = false, cleared_at = null, updated_at = now() where mail_account_id = $1", [accountId]);
    const [count] = await tx.query<{ n: number }>("select count(*)::int as n from status_labels where mail_account_id = $1", [accountId]);
    await enqueue(tx, { type: STATUS_LABEL_JOBS.clear, key: `${STATUS_LABEL_JOBS.clear}:${accountId}:${randomUUID()}`, payload: { accountId } });
    return { removing: count?.n ?? 0 };
  });
}

export type StatusLabelRow = { reply_thread_id: string; message_id: string; label: string; state: "adding" | "on"; error: string | null };
export const labelsOnThread = (db: Queryable, threadRowId: string) => db.query<StatusLabelRow>("select reply_thread_id, message_id, label, state, error from status_labels where reply_thread_id = $1 order by created_at", [threadRowId]);

export type StatusLabelSummary = { byLabel: { label: string; count: number }[]; total: number; failing: number; lastError: string | null; working: boolean };
export async function statusLabelSummary(db: Queryable, accountId: string): Promise<StatusLabelSummary> {
  const byLabel = await db.query<{ label: string; count: number }>("select label, count(*)::int as count from status_labels where mail_account_id = $1 and state = 'on' group by label order by label", [accountId]);
  const [bad] = await db.query("select count(*)::int as n, max(error) as error from status_labels where mail_account_id = $1 and error is not null", [accountId]);
  const [all] = await db.query("select count(*)::int as n from status_labels where mail_account_id = $1", [accountId]);
  const jobs = await db.query("select 1 from jobs where type = any($2) and payload->>'accountId' = $1 and status in ('queued', 'running') limit 1", [accountId, Object.values(STATUS_LABEL_JOBS)]);
  return { byLabel, total: all?.n ?? 0, failing: bad?.n ?? 0, lastError: bad?.error ?? null, working: jobs.length > 0 };
}
