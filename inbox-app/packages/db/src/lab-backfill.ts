import { reprocessJobKey, REPROCESSABLE, requestReprocess } from "./commands";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import type { LabRun } from "./lab";

/**
 * Backfill: apply the rules for real to emails a dry run looked at. It only
 * queues the normal `process-message` job, so outbound actions still follow
 * policy and each email ends up with one decision.
 *
 * Two kinds of email qualify: one the app has never seen (queued under the
 * same key as live mail), and one it has seen but did nothing with, because
 * no rule matched at the time or it was skipped. The second kind is queued as
 * a reprocess request named after the run, so a rule written later can be
 * applied to old mail. An email that already has an action is never touched.
 */

export type LabBackfillState = {
  /** Why "Apply" is not offered, in plain words. Null when it is. */
  blocked: string | null;
  /** Matched emails nothing has been done with yet (never seen, or seen with no rule matching): what "Apply" would queue now. */
  eligible: number;
  /** Of those, how many had an action that would wait for approval. */
  eligibleNeedingApproval: number;
  /** Of those, how many had an outbound action that would run without asking (the rule allows automatic sending). */
  eligibleSendingAlone: number;
  /** Model tokens the dry run used on those emails: about what applying will use. */
  eligibleTokens: number;
  /** Emails queued by an earlier "Apply" on this run. */
  requested: number;
  done: number;
  failed: number;
};

const jobKey = (accountId: string, messageId: string) => `msg:${accountId}:${messageId}`;

/** A matched result whose email has no decision, or only one that may be replaced (see REPROCESSABLE). */
const ELIGIBLE = `r.run_id = $1 and r.matched and r.error is null and r.message_id is not null and r.backfill_at is null
  and not exists (select 1 from decisions d where d.mail_account_id = $2 and d.message_id = r.message_id and not (${REPROCESSABLE}))`;

async function blockedReason(db: Queryable, accountId: string, run: LabRun): Promise<string | null> {
  if (run.kind !== "recent") return "Only runs against recent mail can be applied.";
  if (run.status !== "done") return "The run has not finished yet.";
  if (run.ruleScope === "one") {
    if (!run.ruleId) return `The rule “${run.ruleName ?? "tested"}” was deleted, so there is nothing to apply.`;
    const rule = (await db.query<{ enabled: boolean }>("select enabled from rules where id = $1 and mail_account_id = $2", [run.ruleId, accountId]))[0];
    if (!rule) return "The rule was deleted, so there is nothing to apply.";
    if (!rule.enabled) return `The rule “${run.ruleName}” is turned off. Turn it on in Rules first; applying uses the rules that are on.`;
  }
  return null;
}

export async function labBackfillState(db: Queryable, accountId: string, run: LabRun): Promise<LabBackfillState> {
  const blocked = await blockedReason(db, accountId, run);
  const eligible = (await db.query(`select count(*)::int as n, count(*) filter (where r.n_ask > 0)::int as ask,
       count(*) filter (where exists (select 1 from jsonb_array_elements(r.actions) a where a->>'tier' = '2' and a->>'verdict' = 'apply'))::int as sending, coalesce(sum(r.tokens_in + r.tokens_out), 0)::int as tokens from lab_results r where ${ELIGIBLE}`, [run.id, accountId]))[0];
  const progress = (
    await db.query(
      `select count(*)::int as requested,
         count(*) filter (where case when r.backfill_job_key is null then d.id is not null else j.status = 'done' end)::int as done,
         count(*) filter (where j.status = 'dead' and (r.backfill_job_key is not null or d.id is null))::int as failed
       from lab_results r
       left join decisions d on d.mail_account_id = $2 and d.message_id = r.message_id
       left join jobs j on j.key = coalesce(r.backfill_job_key, 'msg:' || $2 || ':' || r.message_id)
       where r.run_id = $1 and r.backfill_at is not null`,
      [run.id, accountId],
    )
  )[0];
  return { blocked, eligible: eligible.n, eligibleNeedingApproval: eligible.ask, eligibleSendingAlone: eligible.sending, eligibleTokens: eligible.tokens, requested: progress.requested, done: progress.done, failed: progress.failed };
}

/**
 * Queue real processing for the run's matched emails that nothing has been
 * done with yet. Safe to call twice: a queued email is marked, the job key is
 * unique per email (and per run for a reprocess), and the pipeline keeps one
 * decision per email and refuses to replace one that has actions.
 */
export async function requestLabBackfill(db: Db, accountId: string, run: LabRun): Promise<{ ok: true; queued: number } | { ok: false; error: string }> {
  const blocked = await blockedReason(db, accountId, run);
  if (blocked) return { ok: false, error: blocked };
  return db.tx(async (tx) => {
    const rows = await tx.query<{ id: string; message_id: string }>(`select r.id, r.message_id from lab_results r where ${ELIGIBLE} order by r.position for update of r`, [run.id, accountId]);
    for (const row of rows) {
      const seen = (await tx.query("select 1 from decisions where mail_account_id = $1 and message_id = $2", [accountId, row.message_id])).length > 0;
      if (seen) {
        // Seen before with nothing done: ask for it to be processed again. One request per run and email.
        await requestReprocess(tx, { accountId, messageId: row.message_id, requestId: run.id });
        await tx.query("update lab_results set backfill_at = now(), backfill_job_key = $2 where id = $1", [row.id, reprocessJobKey(accountId, row.message_id, run.id)]);
        continue;
      }
      const key = jobKey(accountId, row.message_id);
      const created = await enqueue(tx, { type: "process-message", key, payload: { accountId, messageId: row.message_id } });
      // A finished or dead job for an email that still has no decision: run that same job again.
      if (!created) await tx.query("update jobs set status = 'queued', attempts = 0, run_at = now(), finished_at = null, last_error = null where key = $1 and status in ('done', 'dead')", [key]);
      await tx.query("update lab_results set backfill_at = now() where id = $1", [row.id]);
    }
    if (rows.length > 0) await tx.query("update lab_runs set backfill_requested_at = now() where id = $1", [run.id]);
    return { ok: true as const, queued: rows.length };
  });
}
