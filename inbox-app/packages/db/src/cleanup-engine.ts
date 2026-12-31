import { CLEANUP_BATCH_SIZE, describeCleanupAction, evaluateCleanup, plural, type CleanupAction, type CleanupCriteria, type Message } from "@app/core";
import type { MailReader, ThreadDetail } from "@app/mail";
import type { Db, Queryable } from "./db";
import { getMailboxBatch, MAX_MAILBOX_OPS, requestBatchUndo, requestMailboxOps, type MailboxBatchStatus, type MailboxOp } from "./mailbox";
import { CANCELLED_NOTE, endCleanupRunEarly, queueCleanupJob, STALLED } from "./cleanup-runs";
import { CLEANUP_JOBS, readCleanupFacts } from "./cleanup-scan";
import type { MailAccount } from "./repo";

/**
 * Inbox cleanup, part three: what the worker does for a run and for its undo.
 *
 * Both are small steps that can stop anywhere and be run again. Neither holds
 * a provider that can write: conversations are read through a `MailReader`,
 * and every change is a `requestMailboxOps` batch (archive, add label, mark
 * read: nothing else is ever asked for), undone with `requestBatchUndo`.
 */

/**
 * The only changes a cleanup makes to one conversation, aimed at the messages
 * just read that need them. There is no delete, trash or spam among them. A
 * message that arrives after this check is not in the list, so it is never
 * archived or marked along with the old ones. Empty: nothing to change.
 */
export function cleanupOps(action: CleanupAction, thread: Pick<ThreadDetail, "threadId" | "messages">): MailboxOp[] {
  const { messages } = thread;
  const ops: MailboxOp[] = [];
  const add = (op: "add_label" | "archive" | "mark_read", needs: (message: Message) => boolean, label?: string) => {
    for (const message of messages) if (needs(message)) ops.push({ op, ...(label ? { label } : {}), messageId: message.id });
  };
  if (action.kind === "mark_read") add("mark_read", (message) => message.isRead !== true);
  else {
    if (action.kind === "archive_label") add("add_label", (message) => !message.labels?.includes(action.label), action.label);
    // Sent messages alone do not keep a conversation in the inbox.
    if (messages.some((message) => !message.isOutbound && message.isArchived !== true)) add("archive", (message) => message.isArchived !== true);
  }
  if (ops.length <= MAX_MAILBOX_OPS) return ops;
  // A conversation of hundreds of messages: address it as a whole instead.
  const threadId = thread.threadId;
  if (action.kind === "mark_read") return [{ op: "mark_read", threadId }];
  return [...(action.kind === "archive_label" ? [{ op: "add_label" as const, label: action.label, threadId }] : []), { op: "archive", threadId }];
}

type RunRow = { id: string; mail_account_id: string; criteria: CleanupCriteria; action: CleanupAction; status: string; pause_requested: boolean; cancel_requested: boolean };
type BatchRow = { run_id: string; seq: number; batch_id: string; undo_state: string | null };
type ChunkItem = { position: number; thread_id: string; status: string; first_op: number; op_count: number };

/** Check again later. The first check after a batch is made is immediate; further ones back off up to 30 seconds. */
async function comeBack(db: Queryable, type: string, run: { id: string; mail_account_id: string }, waits: number): Promise<void> {
  const delay = waits <= 0 ? 0 : Math.min(30, 2 ** (waits - 1));
  await queueCleanupJob(db, type, { accountId: run.mail_account_id, runId: run.id, waits }, delay ? new Date(Date.now() + delay * 1000) : undefined);
}

const chunkItems = (db: Queryable, runId: string, seq: number) =>
  db.query<ChunkItem>("select position, thread_id, status, first_op, op_count from cleanup_run_items where run_id = $1 and chunk = $2 order by position", [runId, seq]);

/** A `Db` whose transactions join the one already open, so a command that opens its own can be part of it. */
const inside = (tx: Queryable): Db => ({ query: tx.query, tx: (fn) => fn(tx), close: async () => {} });

/** Each conversation of a batch with the outcome of its own operations. */
const outcomes = (items: ChunkItem[], batch: MailboxBatchStatus) =>
  items.map((item) => {
    const ops = (batch.items ?? []).slice(item.first_op, item.first_op + item.op_count);
    return { item, ops, failed: ops.find((op) => op.status === "failed"), changed: ops.some((op) => op.changed > 0), pending: ops.length < item.op_count || ops.some((op) => op.status === "pending" || op.status === "working") };
  });

const alreadySo = (action: CleanupAction) => (action.kind === "mark_read" ? "Already read." : "Already archived.");

async function settleChunk(db: Db, run: RunRow, seq: number, batch: MailboxBatchStatus): Promise<void> {
  const results = outcomes(await chunkItems(db, run.id, seq), batch).map((result) => ({
    position: result.item.position, changed: result.changed,
    status: result.failed || result.pending ? "failed" : result.changed ? "done" : "unchanged",
    detail: result.failed?.error ?? (result.pending ? "The change was not finished." : result.changed ? null : alreadySo(run.action)),
  }));
  await db.query(
    `update cleanup_run_items i set status = t.status, detail = t.detail, changed = t.changed
     from unnest($2::int[], $3::text[], $4::text[], $5::boolean[]) as t(position, status, detail, changed) where i.run_id = $1 and i.position = t.position and i.status = 'sent'`,
    [run.id, results.map((r) => r.position), results.map((r) => r.status), results.map((r) => r.detail), results.map((r) => r.changed)],
  );
}

type Checked = { position: number; status: "skipped" | "failed" | "unchanged"; detail: string };
type Send = { position: number; ops: MailboxOp[] };

/**
 * Record what the check of some conversations decided, and hand the ones to
 * change to the mailbox as one batch, all in one transaction: there is never
 * a conversation marked as sent without its batch, or a batch nobody waits
 * for. False when another job of the same run got there first.
 */
async function commitChunk(db: Db, run: RunRow, checked: Checked[], send: Send[]): Promise<boolean> {
  return db.tx(async (tx) => {
    await tx.query("select 1 from cleanup_runs where id = $1 for update", [run.id]);
    const positions = [...checked, ...send].map((item) => item.position);
    const open = await tx.query("select position from cleanup_run_items where run_id = $1 and position = any($2) and status = 'pending'", [run.id, positions]);
    if (open.length !== positions.length) return false;
    await tx.query(
      `update cleanup_run_items i set status = t.status, detail = t.detail from unnest($2::int[], $3::text[], $4::text[]) as t(position, status, detail)
       where i.run_id = $1 and i.position = t.position`,
      [run.id, checked.map((c) => c.position), checked.map((c) => c.status), checked.map((c) => c.detail)],
    );
    if (send.length === 0) return true;
    const seq = (await tx.query<{ seq: number }>("select coalesce(max(seq), -1) + 1 as seq from cleanup_run_batches where run_id = $1", [run.id]))[0]!.seq;
    const label = `Clean up, part ${seq + 1}: ${describeCleanupAction(run.action).toLowerCase()}, ${plural(send.length, "conversation")}`;
    const request = await requestMailboxOps(inside(tx), { accountId: run.mail_account_id, label, ops: send.flatMap((item) => item.ops) });
    if (!request.ok) throw new Error(request.error);
    let next = 0;
    const first = send.map((item) => (next += item.ops.length) - item.ops.length);
    await tx.query("insert into cleanup_run_batches (run_id, seq, batch_id) values ($1, $2, $3)", [run.id, seq, request.batchId]);
    await tx.query(
      `update cleanup_run_items i set status = 'sent', chunk = $2, first_op = t.first_op, op_count = t.op_count from unnest($3::int[], $4::int[], $5::int[]) as t(position, first_op, op_count)
       where i.run_id = $1 and i.position = t.position`,
      [run.id, seq, send.map((item) => item.position), first, send.map((item) => item.ops.length)],
    );
    return true;
  });
}

export type CleanupStep = "skipped" | "waiting" | "paused" | "cancelled" | "done";

/**
 * Move a run forward: settle the batch that is out, then check the next
 * CLEANUP_BATCH_SIZE conversations again and send the ones that still match
 * as a new batch. Returns "waiting" after queueing a job to look again.
 *
 * Each conversation is read again just before its batch: one that no longer
 * falls under the criteria (new mail arrived, it was starred, it was already
 * archived) is skipped with the reason, so the run only ever changes
 * conversations that were in the preview and still match. One that will not
 * open is listed as failed and left alone. Pause and cancel take effect
 * between batches. Without a `reader` (the mailbox is disconnected) the batch
 * that is out is still settled, then the run pauses with the reason.
 */
export async function advanceCleanupRun(db: Db, reader: MailReader | null, account: MailAccount, runId: string, opts: { waits?: number; now?: Date; batchSize?: number } = {}): Promise<CleanupStep> {
  const [run] = await db.query<RunRow>("update cleanup_runs set status = 'running' where id = $1 and mail_account_id = $2 and status in ('queued', 'running') returning *", [runId, account.id]);
  if (!run) return "skipped";
  let madeBatch = false;

  for (;;) {
    const [out] = await db.query<BatchRow>(
      `select b.* from cleanup_run_batches b where b.run_id = $1
         and exists (select 1 from cleanup_run_items i where i.run_id = b.run_id and i.chunk = b.seq and i.status = 'sent') order by b.seq limit 1`,
      [run.id],
    );
    if (out) {
      const batch = await getMailboxBatch(db, account.id, out.batch_id);
      if (!batch || !["done", "undoing", "undone"].includes(batch.status)) {
        await comeBack(db, CLEANUP_JOBS.run, run, madeBatch ? 0 : (opts.waits ?? 0) + 1);
        return "waiting";
      }
      await settleChunk(db, run, out.seq, batch);
      continue;
    }

    const [flags] = await db.query<RunRow>("select pause_requested, cancel_requested from cleanup_runs where id = $1", [run.id]);
    if (!flags) return "skipped";
    if (flags.cancel_requested) {
      await db.tx((tx) => endCleanupRunEarly(tx, run.id, CANCELLED_NOTE));
      return "cancelled";
    }
    if (flags.pause_requested) {
      await db.query("update cleanup_runs set status = 'paused', pause_requested = false where id = $1", [run.id]);
      return "paused";
    }

    const pending = await db.query<{ position: number; thread_id: string }>("select position, thread_id from cleanup_run_items where run_id = $1 and status = 'pending' order by position limit $2", [run.id, opts.batchSize ?? CLEANUP_BATCH_SIZE]);
    if (pending.length === 0) {
      await db.query("update cleanup_runs set status = 'done', pause_requested = false, finished_at = now() where id = $1", [run.id]);
      return "done";
    }

    if (!reader) {
      await stallCleanupRun(db, { accountId: account.id, runId: run.id }, "the mailbox is not connected.");
      return "paused";
    }
    const now = opts.now ?? new Date();
    const { found, unreadable } = await readCleanupFacts(db, reader, account.id, run.criteria, pending.map((item) => item.thread_id));
    const checked: Checked[] = [];
    const send: Send[] = [];
    let total = 0;
    for (const { position, thread_id } of pending) {
      const detail = found.get(thread_id);
      if (!detail) {
        const why = unreadable.get(thread_id);
        checked.push(why === undefined ? { position, status: "skipped", detail: "It is no longer in the mailbox." } : { position, status: "failed", detail: `It could not be read, so it was left alone: ${why}` });
        continue;
      }
      const verdict = evaluateCleanup(run.criteria, detail.facts, now);
      if (verdict.match !== true) {
        checked.push({ position, status: "skipped", detail: `Since the preview, this conversation ${verdict.why ?? "can no longer be checked"}.` });
        continue;
      }
      const ops = cleanupOps(run.action, detail.thread);
      if (ops.length === 0) {
        checked.push({ position, status: "unchanged", detail: alreadySo(run.action) });
        continue;
      }
      // A batch holds a limited number of changes. What does not fit is checked again with the next one.
      if (total + ops.length > MAX_MAILBOX_OPS) break;
      total += ops.length;
      send.push({ position, ops });
    }
    if (!(await commitChunk(db, run, checked, send))) return "skipped"; // a duplicate job of this run is ahead: let it carry on alone
    madeBatch = send.length > 0;
  }
}

/** After a run's job failed for the last time: stop it where it is, so it can be resumed, cancelled or undone, and does not block the next one. */
export async function stallCleanupRun(db: Queryable, input: { accountId: string; runId: string }, why: string): Promise<void> {
  await db.query("update cleanup_runs set status = 'paused', pause_requested = false, note = $3 where id = $1 and mail_account_id = $2 and status in ('queued', 'running')", [input.runId, input.accountId, `${STALLED} ${why.slice(0, 300)}`]);
}

/** What a run was before its undo: finished, or cancelled before the end. */
const STOPPED_AS = "case when exists (select 1 from cleanup_run_items i where i.run_id = cleanup_runs.id and i.status = 'not_run') then 'cancelled' else 'done' end";

/** After an undo's job failed for the last time: the run goes back to what it was, so the undo can be asked again. */
export async function stallCleanupUndo(db: Queryable, input: { accountId: string; runId: string }, why: string): Promise<void> {
  await db.query(`update cleanup_runs set status = ${STOPPED_AS}, undo_note = $3 where id = $1 and mail_account_id = $2 and status = 'undoing'`, [input.runId, input.accountId, `The undo stopped before it was finished: ${why.slice(0, 300)} You can ask for it again; it carries on from there.`]);
}

/**
 * Move a run's undo forward: ask each of its mailbox batches, newest first,
 * to put its changes back, one at a time. When all have answered, each
 * conversation is marked restored or not, with the reason. If anything could
 * not be restored the run goes back to "done" so the undo can be asked again.
 */
export async function advanceCleanupUndo(db: Db, account: MailAccount, runId: string, opts: { waits?: number } = {}): Promise<"skipped" | "waiting" | "undone" | "partly"> {
  const [run] = await db.query<RunRow>("select * from cleanup_runs where id = $1 and mail_account_id = $2 and status = 'undoing'", [runId, account.id]);
  if (!run) return "skipped";
  const setState = (seq: number, state: string) => db.query("update cleanup_run_batches set undo_state = $3 where run_id = $1 and seq = $2", [run.id, seq, state]);
  const batches = await db.query<BatchRow>("select * from cleanup_run_batches where run_id = $1 order by seq desc", [run.id]);

  for (const row of batches) {
    if (row.undo_state === "undone" || row.undo_state === "failed") continue;
    const batch = await getMailboxBatch(db, account.id, row.batch_id);
    if (!batch) await setState(row.seq, "failed");
    else if (batch.status === "undone") await setState(row.seq, "undone");
    else if (batch.status === "done" && row.undo_state === "requested") await setState(row.seq, "failed"); // its undo ended with changes still in place
    else if (batch.status === "done" && !(batch.items ?? []).some((item) => item.changed > 0)) await setState(row.seq, "undone"); // it changed nothing
    else {
      const asked = batch.status === "done" && (await requestBatchUndo(db, { accountId: account.id, batchId: row.batch_id }));
      if (row.undo_state !== "requested") await setState(row.seq, "requested");
      await comeBack(db, CLEANUP_JOBS.undo, run, asked ? 0 : (opts.waits ?? 0) + 1);
      return "waiting";
    }
  }

  // Every batch has answered: say, conversation by conversation, what was put back.
  let notRestored = 0;
  for (const row of batches) {
    const batch = await getMailboxBatch(db, account.id, row.batch_id);
    const items = (await chunkItems(db, run.id, row.seq)).filter((item) => ["done", "failed", "undo_failed"].includes(item.status));
    if (!batch || items.length === 0) continue;
    const updates = outcomes(items, batch).map((result) => {
      const { item } = result;
      const left = result.ops.find((op) => op.changed > 0);
      if (left) return { position: item.position, status: "undo_failed", detail: `Could not be put back: ${left.error ?? "the mailbox refused the change"}.` };
      // Nothing of it remains changed. A conversation whose change had failed outright stays "failed".
      return item.status === "failed" && !result.ops.some((op) => op.status === "undone") ? null : { position: item.position, status: "undone", detail: null };
    });
    const changed = updates.filter((update) => update !== null);
    notRestored += changed.filter((update) => update.status === "undo_failed").length;
    await db.query(
      `update cleanup_run_items i set status = t.status, detail = t.detail, changed = (t.status = 'undo_failed') from unnest($2::int[], $3::text[], $4::text[]) as t(position, status, detail)
       where i.run_id = $1 and i.position = t.position`,
      [run.id, changed.map((u) => u.position), changed.map((u) => u.status), changed.map((u) => u.detail)],
    );
  }
  if (notRestored > 0) {
    await db.query(`update cleanup_runs set status = ${STOPPED_AS}, undo_note = $2 where id = $1`, [run.id, `${notRestored} conversation${notRestored === 1 ? "" : "s"} could not be put back. The rest were restored. You can try the undo again.`]);
    return "partly";
  }
  await db.query("update cleanup_runs set status = 'undone', undone_at = now(), undo_note = null where id = $1", [run.id]);
  return "undone";
}
