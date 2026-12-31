import type { Db, Queryable } from "./db";
import { getDraftRequest, requestDeleteDraft, requestSaveDraft, type DraftRequestStatus, type MailboxRequest } from "./mailbox";

/**
 * The writing side of the mail client: the composer's settings and its
 * autosaved draft. Sending and the outbox are in compose-send.ts.
 *
 * Nothing here touches a mailbox. Every change is a `request…` command from
 * mailbox.ts, which queues a job for the worker.
 */

export const DEFAULT_UNDO_SECONDS = 10;
export const MAX_UNDO_SECONDS = 30;

/** Lets a command that opens its own transaction run inside one that is already open. */
export const joinTx = (tx: Queryable): Db => ({ query: (text, params) => tx.query(text, params), tx: (fn) => fn(tx), close: async () => {} });

/** Thrown inside a transaction to undo it and hand a plain refusal back to the caller. */
export class Refused extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export type ComposeSettings = { undoSeconds: number };

/** How long "Undo send" stays available after Send is pressed, in seconds. 0 means send at once. */
export async function getComposeSettings(db: Queryable, accountId: string): Promise<ComposeSettings> {
  const [row] = await db.query<{ undo_seconds: number }>("select undo_seconds from compose_settings where mail_account_id = $1", [accountId]);
  return { undoSeconds: row?.undo_seconds ?? DEFAULT_UNDO_SECONDS };
}

export async function saveComposeSettings(db: Queryable, accountId: string, settings: ComposeSettings): Promise<ComposeSettings> {
  const undoSeconds = Math.max(0, Math.min(MAX_UNDO_SECONDS, Math.trunc(settings.undoSeconds)));
  await db.query(
    `insert into compose_settings (mail_account_id, undo_seconds) values ($1, $2)
     on conflict (mail_account_id) do update set undo_seconds = excluded.undo_seconds, updated_at = now()`,
    [accountId, undoSeconds],
  );
  return { undoSeconds };
}

export type ComposerSaveInput = {
  accountId: string;
  /** Names one composer (one email being written). Made up by the page when it opens. */
  composerId: string;
  /** Counts this composer's save requests upward. A request older than the newest one accepted is refused. */
  revision: number;
  /** Set when the composer was opened on a draft that already exists. */
  draftId?: string;
  /** The person asked to try again after the one attempt to create the draft failed. */
  retryCreate?: boolean;
  draft: { threadId?: string; inReplyToMessageId?: string; to: string[]; cc?: string[]; subject: string; body: string; /** Who it goes out as (see `identityFrom`). */ from?: { email: string; name?: string } };
};

export type ComposerSaveResult =
  | { ok: true; batchId: string; creating: boolean }
  /**
   * invalid: the draft is not well formed (the message says why).
   * busy: an earlier save of this draft has not finished; ask again shortly.
   * stale: a newer save from this composer was already accepted.
   * create_failed: the one attempt to create the draft failed. Only `retryCreate` tries again.
   * sending: the draft is queued to send, being sent, or sent. It can no longer be changed.
   */
  | { ok: false; code: "invalid" | "busy" | "stale" | "create_failed" | "sending"; error: string };

type Session = { draft_id: string | null; create_batch_id: string | null; revision: number };

const ID = /^[A-Za-z0-9_-]{8,100}$/;
const active = (status: DraftRequestStatus["status"]) => status === "queued" || status === "working";

/** True while a save of this draft is queued or running, so what is in the mailbox may not be the latest text yet. */
export async function draftSaveInFlight(db: Queryable, accountId: string, draftId: string): Promise<boolean> {
  const rows = await db.query("select 1 from mailbox_batches where mail_account_id = $1 and kind = 'save_draft' and draft_id = $2 and status in ('queued', 'working') limit 1", [accountId, draftId]);
  return rows.length > 0;
}

/** True when a send of this draft is queued, in flight or done: the draft must not change under it. */
export async function draftHasLiveSend(db: Queryable, accountId: string, draftId: string): Promise<boolean> {
  const rows = await db.query("select 1 from mailbox_batches where mail_account_id = $1 and kind = 'send_draft' and draft_id = $2 and status in ('queued', 'sending', 'sent') limit 1", [accountId, draftId]);
  return rows.length > 0;
}

/**
 * Autosave: queue saving what the composer holds now.
 *
 * One composer creates at most one draft. Its row in `compose_sessions` is
 * locked for the whole call, so however many saves arrive at once, only the
 * first may ask for a new draft; the rest are told "busy" until that draft
 * exists, and from then on every save updates it. If creating fails, nothing
 * tries again by itself (the first attempt may have got through), only
 * `retryCreate`, which a person has to press.
 *
 * Saves of one draft never overlap: a save is refused as "busy" while the one
 * before it is still running, so the mailbox always ends with the newest text.
 */
export async function saveComposerDraft(db: Db, input: ComposerSaveInput): Promise<ComposerSaveResult> {
  if (typeof input.composerId !== "string" || !ID.test(input.composerId)) return { ok: false, code: "invalid", error: "This editor is not set up properly. Reload the page." };
  if (!Number.isInteger(input.revision) || input.revision < 1) return { ok: false, code: "invalid", error: "This editor is not set up properly. Reload the page." };
  const { accountId, composerId } = input;
  return db.tx(async (tx) => {
    const added = await tx.query("insert into compose_sessions (mail_account_id, composer_id) values ($1, $2) on conflict do nothing returning 1", [accountId, composerId]);
    if (added.length > 0) await tx.query("delete from compose_sessions where mail_account_id = $1 and updated_at < now() - interval '30 days'", [accountId]);
    const [session] = await tx.query<Session>("select draft_id, create_batch_id, revision from compose_sessions where mail_account_id = $1 and composer_id = $2 for update", [accountId, composerId]);
    if (!session) return { ok: false, code: "invalid", error: "This editor is not set up properly. Reload the page." };
    if (input.revision <= session.revision) return { ok: false, code: "stale", error: "A newer version of this draft was already saved." };

    let draftId = session.draft_id;
    let createBatch = session.create_batch_id;
    if (!draftId && createBatch) {
      const create = await getDraftRequest(tx, accountId, createBatch);
      if (create && active(create.status)) return { ok: false, code: "busy", error: "The draft is still being created." };
      if (create?.status === "done" && create.draftId) draftId = create.draftId;
      else if (!input.retryCreate) return { ok: false, code: "create_failed", error: create?.error ?? "The draft could not be created." };
      else createBatch = null;
    }
    if (!draftId && !createBatch && input.draftId) draftId = input.draftId;

    if (draftId) {
      if (await draftHasLiveSend(tx, accountId, draftId)) return { ok: false, code: "sending", error: "This email is being sent, so it can no longer be changed. Cancel the send first." };
      if (await draftSaveInFlight(tx, accountId, draftId)) return { ok: false, code: "busy", error: "The last save has not finished yet." };
    }
    const { to, cc, subject, body, from, threadId, inReplyToMessageId } = input.draft;
    const request: MailboxRequest = await requestSaveDraft(joinTx(tx), {
      accountId,
      draft: draftId ? { draftId, to, cc, subject, body, from } : { threadId, inReplyToMessageId, to, cc, subject, body, from },
    });
    if (!request.ok) return { ok: false, code: "invalid", error: request.error };
    await tx.query(
      `update compose_sessions set revision = $3, draft_id = $4, last_batch_id = $5, create_batch_id = $6, updated_at = now()
       where mail_account_id = $1 and composer_id = $2`,
      [accountId, composerId, input.revision, draftId, request.batchId, draftId ? createBatch : request.batchId],
    );
    return { ok: true, batchId: request.batchId, creating: !draftId };
  });
}

/**
 * Where a save (or a delete) stands. Null when it is not this account's.
 * When a composer's first save has finished, its session learns the draft id here.
 */
export async function getComposerSave(db: Queryable, accountId: string, batchId: string): Promise<DraftRequestStatus | null> {
  const status = await getDraftRequest(db, accountId, batchId);
  if (status?.kind === "save_draft" && status.status === "done" && status.draftId) {
    await db.query("update compose_sessions set draft_id = $3 where mail_account_id = $1 and create_batch_id = $2 and draft_id is null", [accountId, batchId, status.draftId]);
  }
  return status;
}

/**
 * Discard: queue deleting the draft and forget the composers that were
 * writing it. Refused while the draft is about to be sent. Cannot be undone.
 */
export async function discardComposerDraft(db: Db, input: { accountId: string; draftId: string }): Promise<MailboxRequest> {
  return db.tx(async (tx) => {
    const request = await requestDeleteDraft(joinTx(tx), input);
    if (request.ok) await tx.query("delete from compose_sessions where mail_account_id = $1 and draft_id = $2", [input.accountId, input.draftId]);
    return request;
  });
}

/** The draft a composer is bound to, or null when it has none yet (or does not exist). */
export async function composerDraftId(db: Queryable, accountId: string, composerId: string): Promise<string | null> {
  const [row] = await db.query<{ draft_id: string | null }>("select draft_id from compose_sessions where mail_account_id = $1 and composer_id = $2", [accountId, composerId]);
  return row?.draft_id ?? null;
}
