import { randomUUID } from "node:crypto";
import { MAIL_OP_NAMES, type MailOpName, type SaveDraftInput } from "@app/mail";
import { actorProblem, currentActor } from "./actor";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

/**
 * Things a signed-in person does to their own mailbox by hand: change
 * conversations (label, archive, read, star, and their opposites), save or
 * delete a draft, send a draft. The web app only records the request here and
 * queues a job; the worker is the one that touches the mailbox.
 *
 * These are the user's own actions, so rule policy does not apply to them.
 * What does apply: every request names the account, every reader and every
 * command checks it, and the worker reaches the mailbox only through that
 * account's provider, so one account can never act on another's mail.
 * Everything is logged in `mailbox_batches`.
 */

export const MAILBOX_JOBS = { ops: "mailbox-ops", undo: "mailbox-ops-undo", saveDraft: "mailbox-save-draft", deleteDraft: "mailbox-delete-draft", sendDraft: "mailbox-send-draft" } as const;

/** Most operations in one batch. Split a larger selection into several batches. */
export const MAX_MAILBOX_OPS = 500;
/** Longest delay before a queued send goes out. */
export const MAX_SEND_DELAY_MS = 24 * 60 * 60 * 1000;
const MAX_LABEL_LENGTH = 100;
const MAX_ID_LENGTH = 300;
const MAX_RECIPIENTS = 50;
const MAX_DRAFT_BODY = 200_000;

/** One reversible change to a whole conversation (`threadId`) or to one message (`messageId`): exactly one of the two. */
export type MailboxOp = { op: MailOpName; label?: string } & ({ threadId: string; messageId?: undefined } | { messageId: string; threadId?: undefined });

export type MailboxRequest = { ok: true; batchId: string } | { ok: false; error: string };

function checkOp(op: any, index: number): string | null {
  const where = `Operation ${index + 1}`;
  if (!op || typeof op !== "object" || !MAIL_OP_NAMES.includes(op.op)) return `${where}: unknown operation.`;
  const hasThread = typeof op.threadId === "string" && op.threadId.length > 0;
  const hasMessage = typeof op.messageId === "string" && op.messageId.length > 0;
  if (hasThread === hasMessage) return `${where}: give either a conversation or a message.`;
  if (String(op.threadId ?? op.messageId).length > MAX_ID_LENGTH) return `${where}: the id is too long.`;
  const needsLabel = op.op === "add_label" || op.op === "remove_label";
  if (needsLabel && (typeof op.label !== "string" || !op.label.trim() || op.label.length > MAX_LABEL_LENGTH)) return `${where}: a label name of up to ${MAX_LABEL_LENGTH} characters is needed.`;
  return null;
}

/**
 * Queue a batch of reversible changes. The worker applies them in order
 * through the account's mail provider and stores, for every message it really
 * changed, the inverse the provider returned, so `requestBatchUndo` can put
 * the whole batch back. A change that was not needed (already archived,
 * already read) is recorded as "unchanged" and is not touched by an undo.
 *
 * Returns the batch id at once; follow it with `getMailboxBatch`. Invalid
 * input is refused as a whole: nothing is queued.
 */
export async function requestMailboxOps(db: Db, input: { accountId: string; ops: MailboxOp[]; label?: string }): Promise<MailboxRequest> {
  const { ops } = input;
  const refused = actorProblem(input.accountId, "act");
  if (refused) return { ok: false, error: refused };
  if (!Array.isArray(ops) || ops.length === 0) return { ok: false, error: "Nothing was selected." };
  if (ops.length > MAX_MAILBOX_OPS) return { ok: false, error: `At most ${MAX_MAILBOX_OPS} changes can be made at once.` };
  for (const [index, op] of ops.entries()) {
    const problem = checkOp(op, index);
    if (problem) return { ok: false, error: problem };
  }
  return db.tx(async (tx) => {
    const id = `mb_${randomUUID()}`;
    await tx.query("insert into mailbox_batches (id, mail_account_id, kind, label, total, requested_by) values ($1, $2, 'ops', $3, $4, $5)", [id, input.accountId, input.label?.slice(0, 200) ?? null, ops.length, currentActor()?.userId ?? null]);
    await tx.query(
      `insert into mailbox_batch_items (batch_id, position, op, label, target_kind, target_id)
       select $1, t.position - 1, t.op, t.label, t.target_kind, t.target_id
       from unnest($2::text[], $3::text[], $4::text[], $5::text[]) with ordinality as t(op, label, target_kind, target_id, position)`,
      [
        id, ops.map((op) => op.op), ops.map((op) => (op.op === "add_label" || op.op === "remove_label" ? op.label!.trim() : null)),
        ops.map((op) => (op.threadId ? "thread" : "message")), ops.map((op) => op.threadId ?? op.messageId),
      ],
    );
    await enqueue(tx, { type: MAILBOX_JOBS.ops, key: `${MAILBOX_JOBS.ops}:${id}`, payload: { accountId: input.accountId, batchId: id } });
    return { ok: true as const, batchId: id };
  });
}

/**
 * Ask the worker to put a finished batch back: every stored inverse is
 * applied, newest change first. Only a batch of this account whose status is
 * "done" can be undone; returns false otherwise (not found, still running,
 * already undone or being undone). If part of the undo fails the batch goes
 * back to "done" with the failed items still marked, so it can be asked again.
 */
export async function requestBatchUndo(db: Db, input: { accountId: string; batchId: string }): Promise<boolean> {
  if (actorProblem(input.accountId, "act")) return false;
  return db.tx(async (tx) => {
    const rows = await tx.query(
      "update mailbox_batches set status = 'undoing' where id = $1 and mail_account_id = $2 and kind = 'ops' and status = 'done' returning id",
      [input.batchId, input.accountId],
    );
    if (rows.length === 0) return false;
    // A batch can be undone again after a partly failed undo, so the key carries a nonce.
    await enqueue(tx, { type: MAILBOX_JOBS.undo, key: `${MAILBOX_JOBS.undo}:${input.batchId}:${randomUUID()}`, payload: { accountId: input.accountId, batchId: input.batchId } });
    return true;
  });
}

export type MailboxBatchItem = {
  position: number;
  op: MailOpName;
  label: string | null;
  target: { kind: "thread" | "message"; id: string };
  /** pending | working | done | unchanged (nothing needed changing) | failed | undone */
  status: "pending" | "working" | "done" | "unchanged" | "failed" | "undone";
  /** Messages this item changed. */
  changed: number;
  /** Why it failed, or why the last attempt failed while it is still being retried. */
  error: string | null;
};

export type MailboxBatchStatus = {
  id: string;
  label: string | null;
  /** queued | running | done | undoing | undone */
  status: "queued" | "running" | "done" | "undoing" | "undone";
  total: number;
  /** Items dealt with so far, whatever the outcome. */
  processed: number;
  done: number;
  unchanged: number;
  failed: number;
  undone: number;
  /** True when the batch is finished, changed something, and can be undone now. */
  undoable: boolean;
  createdAt: Date;
  finishedAt: Date | null;
  undoneAt: Date | null;
  /** Present only from `getMailboxBatch`: every item in order, with its own outcome and error. */
  items?: MailboxBatchItem[];
};

const BATCH_SELECT = `select b.*, c.* from mailbox_batches b
  left join lateral (
    select count(*) filter (where status not in ('pending', 'working'))::int as processed,
           count(*) filter (where status = 'done')::int as n_done,
           count(*) filter (where status = 'unchanged')::int as n_unchanged,
           count(*) filter (where status = 'failed')::int as n_failed,
           count(*) filter (where status = 'undone')::int as n_undone
    from mailbox_batch_items where batch_id = b.id
  ) c on true`;

const toBatch = (row: any): MailboxBatchStatus => ({
  id: row.id, label: row.label, status: row.status, total: row.total,
  processed: row.processed, done: row.n_done, unchanged: row.n_unchanged, failed: row.n_failed, undone: row.n_undone,
  undoable: row.status === "done" && row.n_done > 0,
  createdAt: row.created_at, finishedAt: row.finished_at, undoneAt: row.undone_at,
});

/** Progress and per-item outcome of one batch of changes. Null when it is not this account's (or does not exist). */
export async function getMailboxBatch(db: Queryable, accountId: string, batchId: string): Promise<MailboxBatchStatus | null> {
  const [row] = await db.query(`${BATCH_SELECT} where b.id = $1 and b.mail_account_id = $2 and b.kind = 'ops'`, [batchId, accountId]);
  if (!row) return null;
  const items = await db.query(
    "select position, op, label, target_kind, target_id, status, jsonb_array_length(inverses) as changed, error from mailbox_batch_items where batch_id = $1 order by position",
    [batchId],
  );
  return {
    ...toBatch(row),
    items: items.map((item) => ({ position: item.position, op: item.op, label: item.label, target: { kind: item.target_kind, id: item.target_id }, status: item.status, changed: item.changed, error: item.error })),
  };
}

/** The account's latest batches of changes, newest first, without their items. */
export async function listMailboxBatches(db: Queryable, accountId: string, limit = 10): Promise<MailboxBatchStatus[]> {
  const rows = await db.query(`${BATCH_SELECT} where b.mail_account_id = $1 and b.kind = 'ops' order by b.created_at desc, b.id limit $2`, [accountId, Math.max(1, Math.min(100, limit))]);
  return rows.map(toBatch);
}

// ---- drafts -----------------------------------------------------------------

const looksLikeAddress = (value: unknown) => typeof value === "string" && /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(value.trim()) && value.length <= 254;

function checkDraft(draft: SaveDraftInput): string | null {
  if (!draft || typeof draft !== "object") return "There is no draft to save.";
  if (!Array.isArray(draft.to) || draft.to.length === 0) return "Add at least one recipient.";
  const all = [...draft.to, ...(draft.cc ?? [])];
  if (all.length > MAX_RECIPIENTS) return `A draft can have at most ${MAX_RECIPIENTS} recipients.`;
  const bad = all.find((address) => !looksLikeAddress(address));
  if (bad !== undefined) return `“${String(bad).slice(0, 80)}” is not an email address.`;
  if (typeof draft.subject !== "string" || draft.subject.length > 1000) return "The subject is too long.";
  if (typeof draft.body !== "string" || draft.body.length > MAX_DRAFT_BODY) return "The message is too long.";
  for (const id of [draft.draftId, draft.threadId, draft.inReplyToMessageId]) if (id !== undefined && (typeof id !== "string" || !id || id.length > MAX_ID_LENGTH)) return "The draft refers to something that does not exist.";
  return null;
}

/**
 * Queue saving a draft the user wrote: a new one, or (with `draft.draftId`) a
 * change to an existing one. Recipients are exactly the ones given. Nothing
 * is sent. Read the outcome, and the new draft's id, with `getDraftRequest`.
 *
 * The text is held in `mailbox_batches.draft_input` only until the job ends.
 * A new draft is created at most once: if the worker is interrupted while
 * creating it, the request fails rather than risk a second copy. Updating an
 * existing draft is repeatable and is retried.
 */
export async function requestSaveDraft(db: Db, input: { accountId: string; draft: SaveDraftInput }): Promise<MailboxRequest> {
  const problem = actorProblem(input.accountId, "act") ?? checkDraft(input.draft);
  if (problem) return { ok: false, error: problem };
  const { draft } = input;
  const clean: SaveDraftInput = {
    ...(draft.draftId ? { draftId: draft.draftId } : {}), ...(draft.threadId ? { threadId: draft.threadId } : {}),
    ...(draft.inReplyToMessageId ? { inReplyToMessageId: draft.inReplyToMessageId } : {}),
    to: draft.to.map((address) => address.trim().toLowerCase()), cc: (draft.cc ?? []).map((address) => address.trim().toLowerCase()),
    subject: draft.subject, body: draft.body, ...(draft.from ? { from: { email: draft.from.email.trim().toLowerCase(), ...(draft.from.name ? { name: draft.from.name.slice(0, 80) } : {}) } } : {}),
  };
  return db.tx(async (tx) => {
    const id = `mb_${randomUUID()}`;
    await tx.query("insert into mailbox_batches (id, mail_account_id, kind, draft_id, draft_input, requested_by) values ($1, $2, 'save_draft', $3, $4, $5)", [id, input.accountId, clean.draftId ?? null, JSON.stringify(clean), currentActor()?.userId ?? null]);
    await enqueue(tx, { type: MAILBOX_JOBS.saveDraft, key: `${MAILBOX_JOBS.saveDraft}:${id}`, payload: { accountId: input.accountId, batchId: id } });
    return { ok: true as const, batchId: id };
  });
}

/** Queue deleting an unsent draft. Deleting cannot be undone. A draft that is already gone counts as deleted. */
export async function requestDeleteDraft(db: Db, input: { accountId: string; draftId: string }): Promise<MailboxRequest> {
  if (typeof input.draftId !== "string" || !input.draftId || input.draftId.length > MAX_ID_LENGTH) return { ok: false, error: "That draft was not found." };
  const refused = actorProblem(input.accountId, "act");
  if (refused) return { ok: false, error: refused };
  return db.tx(async (tx) => {
    const sending = await tx.query("select 1 from mailbox_batches where mail_account_id = $1 and draft_id = $2 and kind = 'send_draft' and status in ('queued', 'sending')", [input.accountId, input.draftId]);
    if (sending.length > 0) return { ok: false as const, error: "This draft is about to be sent. Cancel the send first." };
    const id = `mb_${randomUUID()}`;
    await tx.query("insert into mailbox_batches (id, mail_account_id, kind, draft_id, requested_by) values ($1, $2, 'delete_draft', $3, $4)", [id, input.accountId, input.draftId, currentActor()?.userId ?? null]);
    await enqueue(tx, { type: MAILBOX_JOBS.deleteDraft, key: `${MAILBOX_JOBS.deleteDraft}:${id}`, payload: { accountId: input.accountId, batchId: id } });
    return { ok: true as const, batchId: id };
  });
}

export type DraftRequestStatus = {
  id: string;
  kind: "save_draft" | "delete_draft";
  /** queued | working | done | failed */
  status: "queued" | "working" | "done" | "failed";
  /** The draft acted on. For a new draft: null until the worker has created it. */
  draftId: string | null;
  /** save_draft only: true when a new draft was made, false when an existing one was changed. */
  created: boolean | null;
  error: string | null;
  createdAt: Date;
  finishedAt: Date | null;
};

/** Outcome of a `requestSaveDraft` or `requestDeleteDraft`. Null when it is not this account's. Never returns the draft's text. */
export async function getDraftRequest(db: Queryable, accountId: string, batchId: string): Promise<DraftRequestStatus | null> {
  const [row] = await db.query("select * from mailbox_batches where id = $1 and mail_account_id = $2 and kind in ('save_draft', 'delete_draft')", [batchId, accountId]);
  if (!row) return null;
  return { id: row.id, kind: row.kind, status: row.status, draftId: row.draft_id, created: row.result?.created ?? null, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at };
}

// ---- sending a draft ----------------------------------------------------------

export type DraftSendStatus = {
  id: string;
  draftId: string;
  /**
   * queued: waiting for `sendAfter`, can still be cancelled.
   * sending: handed to the mail provider right now.
   * sent: the provider accepted it. `messageId` is set.
   * failed: the provider refused it; nothing was sent. May be requested again.
   * unknown: the worker was interrupted mid-send. It may or may not have gone out; it is never retried on its own.
   * cancelled: stopped before it was sent.
   */
  status: "queued" | "sending" | "sent" | "failed" | "unknown" | "cancelled";
  sendAfter: Date | null;
  /** The sent message's id, once sent. */
  messageId: string | null;
  error: string | null;
  createdAt: Date;
  finishedAt: Date | null;
};

const toSend = (row: any): DraftSendStatus => ({
  id: row.id, draftId: row.draft_id, status: row.status, sendAfter: row.send_after, messageId: row.result?.messageId ?? null,
  error: row.error, createdAt: row.created_at, finishedAt: row.finished_at,
});

/**
 * Queue sending a draft the user wrote, exactly as saved, to the recipients
 * saved on it. With `sendAfter` the send waits until then (at most
 * MAX_SEND_DELAY_MS ahead) and can be stopped with `cancelSendDraft`.
 *
 * At most once: the worker attempts the send a single time. If the provider
 * refuses, the request is "failed"; if the worker dies mid-send it is
 * "unknown". Neither is retried automatically. Only one send per draft can be
 * queued, in flight or sent; a second request is refused. After "failed",
 * "unknown" or "cancelled" the user may ask again, which is a new request.
 */
export async function requestSendDraft(db: Db, input: { accountId: string; draftId: string; sendAfter?: Date }): Promise<{ ok: true; sendId: string } | { ok: false; error: string }> {
  if (typeof input.draftId !== "string" || !input.draftId || input.draftId.length > MAX_ID_LENGTH) return { ok: false, error: "That draft was not found." };
  const refused = actorProblem(input.accountId, "send");
  if (refused) return { ok: false, error: refused };
  const sendAfter = input.sendAfter ?? null;
  if (sendAfter && (Number.isNaN(sendAfter.getTime()) || sendAfter.getTime() - Date.now() > MAX_SEND_DELAY_MS)) return { ok: false, error: "A send can be delayed by at most 24 hours." };
  return db.tx(async (tx) => {
    const id = `ms_${randomUUID()}`;
    const rows = await tx.query(
      `insert into mailbox_batches (id, mail_account_id, kind, draft_id, send_after, requested_by) values ($1, $2, 'send_draft', $3, $4, $5)
       on conflict (mail_account_id, draft_id) where kind = 'send_draft' and status in ('queued', 'sending', 'sent') do nothing returning id`,
      [id, input.accountId, input.draftId, sendAfter, currentActor()?.userId ?? null],
    );
    if (rows.length === 0) return { ok: false as const, error: "This draft is already being sent, or was sent." };
    // One attempt only: the handler never throws for a send, and a job that dies is not sent again (see the worker).
    await enqueue(tx, { type: MAILBOX_JOBS.sendDraft, key: `${MAILBOX_JOBS.sendDraft}:${id}`, payload: { accountId: input.accountId, sendId: id }, runAt: sendAfter ?? undefined });
    return { ok: true as const, sendId: id };
  });
}

/** Stop a queued send. True when it was stopped; false when it is not this account's, or has already started or finished. */
export async function cancelSendDraft(db: Queryable, input: { accountId: string; sendId: string }): Promise<boolean> {
  const rows = await db.query(
    "update mailbox_batches set status = 'cancelled', finished_at = now() where id = $1 and mail_account_id = $2 and kind = 'send_draft' and status = 'queued' returning id",
    [input.sendId, input.accountId],
  );
  return rows.length > 0;
}

/** Where one send stands. Null when it is not this account's. */
export async function getDraftSend(db: Queryable, accountId: string, sendId: string): Promise<DraftSendStatus | null> {
  const [row] = await db.query("select * from mailbox_batches where id = $1 and mail_account_id = $2 and kind = 'send_draft'", [sendId, accountId]);
  return row ? toSend(row) : null;
}

/** Sends of this account, newest first: for an outbox, or to find the send of a draft. */
export async function listDraftSends(db: Queryable, accountId: string, opts: { draftId?: string; limit?: number } = {}): Promise<DraftSendStatus[]> {
  const rows = await db.query(
    "select * from mailbox_batches where mail_account_id = $1 and kind = 'send_draft' and ($2::text is null or draft_id = $2) order by created_at desc, id limit $3",
    [accountId, opts.draftId ?? null, Math.max(1, Math.min(100, opts.limit ?? 20))],
  );
  return rows.map(toSend);
}
