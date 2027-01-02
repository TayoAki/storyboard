import type { ModelUsage } from "@app/core";
import type { Db, Queryable } from "../db";
import { enqueue } from "../queue";
import { DRIVE_JOBS, type DriveState } from "./store";

/** The worker's side of drive_files: what the AI is asked, what it answered, and what the drive did. */

/** Files in one question to the model. */
export const DRIVE_BATCH = 8;
/** Below this the guess is not worth a question. */
const MIN_ASK = 0.4;

/** Several files within the same moment share one look. */
export async function queueDriveLook(db: Queryable, accountId: string, delaySeconds = 0, now = Date.now()): Promise<void> {
  const slot = Math.max(1, delaySeconds) * 1000;
  const at = (Math.floor(now / slot) + 1) * slot;
  await enqueue(db, { type: DRIVE_JOBS.look, key: `${DRIVE_JOBS.look}:${accountId}:${at}`, payload: { accountId }, runAt: new Date(at) });
}
export type WaitingFile = { id: string; message_id: string; name: string; from_name: string; subject: string };
export const waitingDriveFiles = (db: Queryable, accountId: string, limit = DRIVE_BATCH) =>
  db.query<WaitingFile>("select id, message_id, name, from_name, subject from drive_files where mail_account_id = $1 and state = 'waiting' order by created_at, id limit $2", [accountId, limit]);

/** The folders of the drive in use, with files the person put there or took out. What the AI saved by itself is no example. */
export const folderChoices = (db: Queryable, accountId: string): Promise<{ id: string; path: string; about: string; yes: string[]; no: string[] }[]> => {
  const example = "concat_ws(' | ', f.name, f.from_name, f.subject)";
  return db.query(
    `select d.id, d.path, d.about,
       array(select ${example} from drive_files f where f.folder_id = d.id and f.state = 'saved' and f.source = 'user' order by f.changed_at desc limit 5) as yes,
       array(select ${example} from drive_files f where f.mail_account_id = $1 and d.id = any(f.refused) order by f.changed_at desc limit 5) as no
     from drive_folders d join drive_settings s on s.mail_account_id = d.mail_account_id and d.connection_id is not distinct from s.connection_id
     where d.mail_account_id = $1 and (s.sample or s.connection_id is not null) order by lower(d.path)`, [accountId]);
};

export type DriveVerdict = { id: string; folderId: string | null; confidence: number; reason: string };
/** Keep the answers. Sure enough, and nothing said against it: saved. Less sure: a question. What the person settled meanwhile stays. */
export async function applyDriveAnswers(db: Db, accountId: string, threshold: number, answers: DriveVerdict[], usage?: ModelUsage): Promise<void> {
  await db.tx(async (tx) => {
    if (usage) await tx.query("insert into drive_checks (mail_account_id, model, tokens_in, tokens_out) values ($1, $2, $3, $4)", [accountId, usage.model, usage.tokensIn, usage.tokensOut]);
    const [settings] = await tx.query<{ auto: boolean; ask: boolean; connection_id: string | null }>("select auto, ask, connection_id from drive_settings where mail_account_id = $1 for share", [accountId]);
    await tx.query("update drive_settings set problem = null where mail_account_id = $1 and problem is not null", [accountId]);
    for (const answer of answers) {
      const [folder] = answer.folderId ? await tx.query<{ path: string }>("select path from drive_folders where id = $1 and mail_account_id = $2", [answer.folderId, accountId]) : [];
      const found = folder && answer.confidence >= MIN_ASK;
      const sure = found && settings?.auto && !settings.ask && answer.confidence >= threshold;
      const [row] = await tx.query<{ state: DriveState }>(
        `update drive_files set state = case when $3::text is null then (case when try_out then 'asking' else 'skipped' end) when $7 and not try_out then 'saving' else 'asking' end,
           folder_id = $3::text, folder_path = $4, confidence = $5, reason = $6, connection_id = $8, started_at = null, changed_at = now()
         where id = $1 and mail_account_id = $2 and state = 'waiting' returning state`,
        [answer.id, accountId, found ? answer.folderId : null, found ? folder.path : null, answer.confidence, answer.reason || null, Boolean(sure), settings?.connection_id ?? null]);
      if (row?.state === "saving") await enqueue(tx, { type: DRIVE_JOBS.act, key: `${DRIVE_JOBS.act}:${answer.id}:ai`, payload: { accountId, driveFileId: answer.id }, maxAttempts: 3 });
    }
  });
}
/** The AI cannot look: the person is asked about every file instead, and told why. */
export async function askAboutAll(db: Db, accountId: string, why: string): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query("update drive_settings set problem = $2 where mail_account_id = $1", [accountId, why.slice(0, 400)]);
    await tx.query("update drive_files set state = 'asking', changed_at = now() where mail_account_id = $1 and state = 'waiting'", [accountId]);
  });
}

export type DriveWork = { id: string; state: DriveState; message_id: string; file_id: string; name: string; type: string; started_at: Date | null; remote_id: string | null; folder_id: string | null; folder_path: string | null; folder_remote: string | null; connection_id: string | null; current: boolean; sample: boolean };
export const driveWork = async (db: Queryable, accountId: string, id: string): Promise<DriveWork | null> => (await db.query<DriveWork>(
  `select f.id, f.state, f.message_id, f.file_id, f.name, f.type, f.started_at, f.remote_id, d.id as folder_id, coalesce(d.path, f.folder_path) as folder_path, d.remote_id as folder_remote, f.connection_id,
     f.connection_id is not distinct from s.connection_id as current, s.sample
   from drive_files f join drive_settings s on s.mail_account_id = f.mail_account_id left join drive_folders d on d.id = coalesce(f.move_to, f.folder_id) where f.id = $1 and f.mail_account_id = $2`, [id, accountId]))[0] ?? null;
export const rememberFolder = (db: Queryable, folderId: string, remoteId: string | null) => db.query("update drive_folders set remote_id = $2 where id = $1", [folderId, remoteId]);
/** Claim the one time a file is handed over. False: it was handed over before. */
export const startDriveSave = async (db: Queryable, id: string) => (await db.query("update drive_files set started_at = now() where id = $1 and state = 'saving' and started_at is null returning 1", [id])).length > 0;
export const endDriveWork = (db: Queryable, id: string, from: DriveState, to: { state: DriveState; remoteId?: string; url?: string | null; name?: string; error?: string }) => db.query(
  `update drive_files set state = $3, remote_id = coalesce($4, remote_id), remote_url = coalesce($5, remote_url), name = coalesce($6, name), error = $7, changed_at = now(), move_to = null,
     folder_id = case when $7::text is null then coalesce(move_to, folder_id) else folder_id end,
     folder_path = coalesce((select d.path from drive_folders d where d.id = drive_files.move_to and $7::text is null), folder_path) where id = $1 and state = $2`,
  [id, from, to.state, to.remoteId ?? null, to.url ?? null, to.name ?? null, to.error?.slice(0, 600) ?? null]);
