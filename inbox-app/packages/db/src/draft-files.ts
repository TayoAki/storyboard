import { randomUUID } from "node:crypto";
import { ATTACHMENT_LIMITS, cleanFileName, cleanMediaType, fileProblem, formatBytes, type MessageAttachment } from "@app/core";
import type { DraftFilesInput, OutgoingFile } from "@app/mail";
import { draftHasLiveSend, draftSaveInFlight } from "./compose";
import type { Db, Queryable } from "./db";
import type { MailboxRequest } from "./mailbox";
import { enqueue } from "./queue";

/**
 * Files on their way to a draft.
 *
 * The browser uploads a file here first; the worker then puts it on the draft
 * in the mailbox, and the copy here is deleted in the same transaction that
 * marks the request done. What a draft carries is therefore always read from
 * the mailbox, and sending sends the draft as it is there, once.
 *
 * Why files sit in PostgreSQL for now: they are small, live for minutes, are
 * capped per mailbox, and this way they share the account checks, the export,
 * "delete my data" and the backups with everything else, with no second
 * service to run. What should replace it in production is object storage (S3
 * or similar) with short-lived signed uploads, a lifecycle rule for expiry
 * and a malware scan; only this file and file-library.ts would change.
 */
export const DRAFT_FILES_JOB = "draft-files";
export const UPLOAD_LIMITS = { hours: 24, perMailbox: 40 * 1024 * 1024 } as const;

export type UploadInfo = { id: string; name: string; type: string; size: number; expiresAt: Date };
export type UploadResult = { ok: true; upload: UploadInfo } | { ok: false; error: string };
const COMPOSER = /^[A-Za-z0-9_-]{8,100}$/;

/** Hold a file the user picked. It is removed once it is on the draft, or after a day. */
export async function saveUpload(db: Db, input: { accountId: string; composerId: string; name: unknown; type: unknown; content: Buffer }): Promise<UploadResult> {
  if (!COMPOSER.test(input.composerId)) return { ok: false, error: "This editor is not set up properly. Reload the page." };
  const file = { name: cleanFileName(input.name), type: cleanMediaType(input.type), size: input.content.length };
  const problem = fileProblem(file);
  if (problem) return { ok: false, error: problem };
  return db.tx(async (tx) => {
    // One upload of a mailbox at a time, so the cap cannot be passed by sending many at once.
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`compose-uploads:${input.accountId}`]);
    await forgetExpiredUploads(tx);
    const [held] = await tx.query<{ all: number; here: number; n: number }>(
      `select coalesce(sum(size), 0)::int as all, coalesce(sum(size) filter (where composer_id = $2), 0)::int as here, count(*) filter (where composer_id = $2)::int as n
       from compose_uploads where mail_account_id = $1`,
      [input.accountId, input.composerId],
    );
    if (held!.n >= ATTACHMENT_LIMITS.filesPerEmail) return { ok: false as const, error: `An email can carry up to ${ATTACHMENT_LIMITS.filesPerEmail} files.` };
    if (held!.here + file.size > ATTACHMENT_LIMITS.email) return { ok: false as const, error: `The files of one email can be up to ${formatBytes(ATTACHMENT_LIMITS.email)} together.` };
    if (held!.all + file.size > UPLOAD_LIMITS.perMailbox) return { ok: false as const, error: "Too many files are waiting to be attached. Save or discard your other drafts first." };
    const id = `upl_${randomUUID()}`;
    const [row] = await tx.query(
      `insert into compose_uploads (id, mail_account_id, composer_id, name, type, size, content, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(hours => $8)) returning expires_at`,
      [id, input.accountId, input.composerId, file.name, file.type, file.size, input.content.toString("base64"), UPLOAD_LIMITS.hours],
    );
    return { ok: true as const, upload: { id, ...file, expiresAt: row.expires_at } };
  });
}

/** Forget an upload that is not wanted after all. False when it is not this mailbox's, or gone already. */
export async function removeUpload(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from compose_uploads where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

export async function forgetExpiredUploads(db: Queryable): Promise<void> {
  // One that a running request still needs is left for the next round.
  await db.query(
    `delete from compose_uploads u where u.expires_at < now() and not exists (
       select 1 from draft_file_requests r join mailbox_batches b on b.id = r.batch_id where r.mail_account_id = u.mail_account_id and u.id = any(r.upload_ids) and b.status in ('queued', 'working'))`,
  );
}

export type DraftFilesRequest = {
  accountId: string; draftId: string;
  /** The files already on the draft that stay. Everything else on it is taken off. "all": nothing is taken off. */
  keep: DraftFilesInput["keep"];
  /** Uploads (`saveUpload`) and library files to add. */
  uploadIds?: string[]; fileIds?: string[];
};
export type DraftFilesRefusal = { ok: false; code: "invalid" | "busy" | "sending"; error: string };

/**
 * Queue a change to the files on a draft. It is recorded as a save of that
 * draft, so until it is finished the draft can neither be sent nor saved
 * again: a send always goes out with exactly the files last asked for.
 */
export async function requestDraftFiles(tx: Queryable, input: DraftFilesRequest): Promise<MailboxRequest | DraftFilesRefusal> {
  const { accountId, draftId, keep } = input;
  const uploadIds = [...new Set(input.uploadIds ?? [])];
  const fileIds = [...new Set(input.fileIds ?? [])];
  await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`draft-files:${accountId}:${draftId}`]);
  if (await draftHasLiveSend(tx, accountId, draftId)) return { ok: false, code: "sending", error: "This email is being sent, so its files can no longer be changed." };
  if (await draftSaveInFlight(tx, accountId, draftId)) return { ok: false, code: "busy", error: "The draft is still being saved. Try again in a moment." };
  const found = await tx.query<{ id: string; size: number }>(
    `select id, size from compose_uploads where mail_account_id = $1 and id = any($2) and expires_at > now()
     union all select id, size from library_files where mail_account_id = $1 and id = any($3)`,
    [accountId, uploadIds, fileIds],
  );
  if (found.length !== uploadIds.length + fileIds.length) return { ok: false, code: "invalid", error: "One of the files is no longer here. Add it again." };
  const staying = keep === "all" ? [] : keep;
  if (staying.length + found.length > ATTACHMENT_LIMITS.filesPerEmail) return { ok: false, code: "invalid", error: `An email can carry up to ${ATTACHMENT_LIMITS.filesPerEmail} files.` };
  const size = [...staying, ...found].reduce((sum, file) => sum + file.size, 0);
  if (found.length > 0 && size > ATTACHMENT_LIMITS.email) return { ok: false, code: "invalid", error: `The files of one email can be up to ${formatBytes(ATTACHMENT_LIMITS.email)} together.` };

  const id = `mb_${randomUUID()}`;
  await tx.query("insert into mailbox_batches (id, mail_account_id, kind, draft_id) values ($1, $2, 'save_draft', $3)", [id, accountId, draftId]);
  await tx.query("insert into draft_file_requests (batch_id, mail_account_id, keep, upload_ids, file_ids) values ($1, $2, $3, $4, $5)", [id, accountId, keep === "all" ? null : JSON.stringify(keep), uploadIds, fileIds]);
  await enqueue(tx, { type: DRAFT_FILES_JOB, key: `${DRAFT_FILES_JOB}:${id}`, payload: { accountId, batchId: id } });
  return { ok: true, batchId: id };
}

export type DraftFilesWork = { batchId: string; accountId: string; draftId: string; files: DraftFilesInput; /** Names of files that are gone since. */ missing: number };

/** For the worker: what one request asks for, with the content. Null when it is finished already. */
export async function loadDraftFiles(db: Queryable, batchId: string): Promise<DraftFilesWork | null> {
  const [row] = await db.query(
    `update mailbox_batches b set status = 'working' from draft_file_requests r where b.id = $1 and r.batch_id = b.id and b.status in ('queued', 'working')
     returning b.mail_account_id, b.draft_id, r.keep, r.upload_ids, r.file_ids`,
    [batchId],
  );
  if (!row) return null;
  const rows = await db.query(
    `select id, name, type, content, array_position($2::text[], id) as place from compose_uploads where mail_account_id = $1 and id = any($2)
     union all select id, name, type, content, 1000 + array_position($3::text[], id) from library_files where mail_account_id = $1 and id = any($3) order by place`,
    [row.mail_account_id, row.upload_ids, row.file_ids],
  );
  const add: OutgoingFile[] = rows.map((file) => ({ id: file.id, name: file.name, type: file.type, content: Buffer.from(file.content, "base64") }));
  const keep = row.keep === null ? ("all" as const) : (row.keep as Pick<MessageAttachment, "id" | "name" | "size">[]);
  return { batchId, accountId: row.mail_account_id, draftId: row.draft_id, files: { keep, add }, missing: row.upload_ids.length + row.file_ids.length - add.length };
}

/** End a request. On success the uploads are deleted in the same step: the mailbox has them now. */
export async function finishDraftFiles(db: Db, batchId: string, error: string | null): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query("update mailbox_batches set status = $2, error = $3, result = $4, finished_at = now() where id = $1 and status = 'working'", [batchId, error ? "failed" : "done", error, error ? null : JSON.stringify({ created: false })]);
    if (!error) await tx.query("delete from compose_uploads u using draft_file_requests r where r.batch_id = $1 and u.mail_account_id = r.mail_account_id and u.id = any(r.upload_ids)", [batchId]);
  });
}
