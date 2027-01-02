import { randomUUID } from "node:crypto";
import { cleanFileName, cleanFolderPath, DRIVE_APPS, DRIVE_LIMITS, isDriveApp, notifyText, type DriveApp } from "@app/core";
import type { Db, Queryable } from "../db";
import { enqueue } from "../queue";

/**
 * Attachments saved in the person's own drive: what they chose, and what
 * became of each file. Nothing here talks to a drive: the worker does
 * (apps/worker/src/features/drive.ts), for a job that is queued here.
 */
export const DRIVE_JOBS = { look: "drive-look", act: "drive-act", scan: "drive-scan", browse: "drive-browse" } as const;
export type DriveResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const no = (error: string) => ({ ok: false as const, error });
const SAMPLE = "sample";

export type DriveSettings = { /** Where files go. Null: nothing chosen, or it was disconnected. */ drive: { /** The connection, or "sample". */ id: string; app: DriveApp | "sample"; name: string; status: string; error: string | null } | null; auto: boolean; ask: boolean; instructions: string; problem: string | null };
export async function getDriveSettings(db: Queryable, accountId: string): Promise<DriveSettings> {
  const [row] = await db.query(
    `select s.sample, s.auto, s.ask, s.instructions, s.problem, c.id, c.app, c.name, c.status, c.error from drive_settings s left join tool_connections c on c.id = s.connection_id where s.mail_account_id = $1`, [accountId]);
  const drive = row?.sample ? { id: SAMPLE, app: "sample" as const, name: "Sample drive", status: "ready", error: null }
    : row && isDriveApp(row.app) ? { id: row.id as string, app: row.app, name: row.name as string, status: row.status as string, error: row.error as string | null } : null;
  return { drive, auto: row?.auto ?? false, ask: row?.ask ?? false, instructions: row?.instructions ?? "", problem: row?.problem ?? null };
}
export type DriveChoice = { id: string; app: DriveApp; name: string; appName: string };
/** The drives this mailbox is connected to. */
export const listDrives = async (db: Queryable, accountId: string): Promise<DriveChoice[]> =>
  (await db.query<{ id: string; app: DriveApp; name: string }>("select id, app, name from tool_connections where mail_account_id = $1 and app = any($2) and not sample order by created_at", [accountId, Object.keys(DRIVE_APPS)]))
    .map((row) => ({ ...row, appName: DRIVE_APPS[row.app] }));

export type DriveChange = { drive?: string; auto?: boolean; ask?: boolean; instructions?: string };
export async function saveDriveSettings(db: Db, accountId: string, change: DriveChange): Promise<DriveResult> {
  return db.tx(async (tx) => {
    const [account] = await tx.query<{ provider: string }>("select provider from mail_accounts where id = $1 for update", [accountId]);
    if (change.drive === SAMPLE && account?.provider !== "sandbox") return no("The sample drive is only for a sample mailbox.");
    if (change.drive && change.drive !== SAMPLE && !(await listDrives(tx, accountId)).some((drive) => drive.id === change.drive)) return no("That drive was not found. Connect it first.");
    await tx.query("insert into drive_settings (mail_account_id) values ($1) on conflict do nothing", [accountId]);
    if (change.drive) await tx.query("update drive_settings set connection_id = $2, sample = $3, problem = null where mail_account_id = $1", [accountId, change.drive === SAMPLE ? null : change.drive, change.drive === SAMPLE]);
    await tx.query(
      `update drive_settings set auto = coalesce($2, auto), ask = coalesce($3, ask), instructions = coalesce($4, instructions), problem = case when $2 then null else problem end, updated_at = now() where mail_account_id = $1`,
      [accountId, change.auto ?? null, change.ask ?? null, change.instructions === undefined ? null : change.instructions.trim().slice(0, DRIVE_LIMITS.instructions)]);
    const now = await getDriveSettings(tx, accountId);
    if (change.auto && !now.drive) throw new Refused("Choose a drive first.");
    if (change.auto && !(await listFolders(tx, accountId)).length) throw new Refused("Add a folder first.");
    return { ok: true as const };
  }).catch((error) => { if (error instanceof Refused) return no(error.message); throw error; });
}
class Refused extends Error {}

// ---- folders ----

export type DriveFolder = { id: string; path: string; about: string; files: number };
/** True where a row belongs to the drive that is chosen now. */
const HERE = (row: string) => `exists (select 1 from drive_settings s where s.mail_account_id = $1 and ${row}.connection_id is not distinct from s.connection_id and (s.sample or s.connection_id is not null))`;
export const listFolders = (db: Queryable, accountId: string): Promise<DriveFolder[]> => db.query<DriveFolder>(
  `select f.id, f.path, f.about, (select count(*)::int from drive_files d where d.folder_id = f.id and d.state = 'saved') as files from drive_folders f where f.mail_account_id = $1 and ${HERE("f")} order by lower(f.path)`, [accountId]);

/** `remoteId`: picked in the drive. Without one it is found by its path, or made, when the first file goes there. */
export async function addFolder(db: Db, accountId: string, input: { path: string; about?: string; remoteId?: string | null }): Promise<DriveResult<{ id: string }>> {
  const path = cleanFolderPath(input.path);
  if (!path) return no(`Write a folder such as “Invoices” or “Finance/Invoices”, at most ${DRIVE_LIMITS.depth} deep.`);
  return db.tx(async (tx) => {
    const [settings] = await tx.query<{ connection_id: string | null; sample: boolean }>("select connection_id, sample from drive_settings where mail_account_id = $1 for update", [accountId]);
    if (!settings || (!settings.sample && !settings.connection_id)) return no("Choose a drive first.");
    const own = await listFolders(tx, accountId);
    if (own.some((folder) => folder.path.toLowerCase() === path.toLowerCase())) return no("That folder is in the list already.");
    if (own.length >= DRIVE_LIMITS.folders) return no(`You can use up to ${DRIVE_LIMITS.folders} folders.`);
    const id = `dfo_${randomUUID()}`;
    await tx.query("insert into drive_folders (id, mail_account_id, connection_id, path, about, remote_id) values ($1, $2, $3, $4, $5, $6)", [id, accountId, settings.connection_id, path, notifyText(input.about ?? "", 300), input.remoteId ?? null]);
    return { ok: true as const, id };
  });
}
export async function describeFolder(db: Queryable, accountId: string, id: string, about: string): Promise<DriveResult> {
  return (await db.query("update drive_folders set about = $3 where id = $1 and mail_account_id = $2 returning 1", [id, accountId, notifyText(about, 300)])).length ? { ok: true } : no("That folder was not found.");
}
/** Takes it off the list. The folder in the drive, and what is in it, stays. */
export async function removeFolder(db: Db, accountId: string, id: string): Promise<DriveResult> {
  return db.tx(async (tx) => {
    // A file that waits for an answer about this folder is asked about without it.
    await tx.query("update drive_files set folder_id = null, folder_path = null, reason = null where mail_account_id = $1 and folder_id = $2 and state = 'asking'", [accountId, id]);
    const gone = await tx.query("delete from drive_folders where id = $1 and mail_account_id = $2 returning 1", [id, accountId]);
    if (!(await listFolders(tx, accountId)).length) await tx.query("update drive_settings set auto = false where mail_account_id = $1", [accountId]);
    return gone.length ? { ok: true as const } : no("That folder was not found.");
  });
}

// ---- looking into the drive ----

export type DriveLook = { id: string; folders: { id: string; name: string }[] | null; error: string | null };
export async function requestLook(db: Db, accountId: string, parent: string | null): Promise<DriveResult<{ id: string }>> {
  if (!(await getDriveSettings(db, accountId)).drive) return no("Choose a drive first.");
  return db.tx(async (tx) => {
    await tx.query("delete from drive_looks where mail_account_id = $1 and created_at < now() - interval '1 hour'", [accountId]);
    const id = `dlo_${randomUUID()}`;
    await tx.query("insert into drive_looks (id, mail_account_id, parent) values ($1, $2, $3)", [id, accountId, parent]);
    await enqueue(tx, { type: DRIVE_JOBS.browse, key: `${DRIVE_JOBS.browse}:${id}`, payload: { accountId, lookId: id }, maxAttempts: 1 });
    return { ok: true as const, id };
  });
}
export const getLook = async (db: Queryable, accountId: string, id: string): Promise<(DriveLook & { parent: string | null }) | null> =>
  (await db.query("select id, parent, folders, error from drive_looks where id = $1 and mail_account_id = $2", [id, accountId]))[0] ?? null;
export const finishLook = (db: Queryable, id: string, result: { folders?: { id: string; name: string }[]; error?: string }) =>
  db.query("update drive_looks set folders = $2, error = $3 where id = $1", [id, result.folders ? JSON.stringify(result.folders) : null, result.error?.slice(0, 400) ?? null]);

// ---- files ----

export type DriveState = "waiting" | "asking" | "skipped" | "saving" | "saved" | "moving" | "removing" | "removed" | "failed";
export type DriveFile = {
  id: string; threadId: string; messageId: string; fileId: string; name: string; size: number; from: string; subject: string; receivedAt: Date; state: DriveState; source: "ai" | "user";
  folderId: string | null; folder: string | null; reason: string | null; url: string | null; error: string | null; changedAt: Date;
};
const FILES = `select f.id, f.thread_id as "threadId", f.message_id as "messageId", f.file_id as "fileId", f.name, f.size, f.from_name as "from", f.subject, f.received_at as "receivedAt", f.state, f.source,
    f.folder_id as "folderId", f.folder_path as folder, f.reason, f.remote_url as url, f.error, f.changed_at as "changedAt" from drive_files f where f.mail_account_id = $1`;
export const listDriveQuestions = (db: Queryable, accountId: string, limit = 50) => db.query<DriveFile>(`${FILES} and f.state = 'asking' order by f.received_at desc, f.id limit $2`, [accountId, limit]);
export const listDriveFiles = (db: Queryable, accountId: string, limit = 50) => db.query<DriveFile>(`${FILES} and f.state not in ('asking', 'waiting') order by f.changed_at desc, f.id limit $2`, [accountId, limit]);
export const driveFilesOf = (db: Queryable, accountId: string, messageIds: string[]) => db.query<DriveFile>(`${FILES} and f.message_id = any($2::text[])`, [accountId, messageIds]);
export const countDriveWaiting = async (db: Queryable, accountId: string) =>
  (await db.query<{ n: number }>("select count(*)::int as n from drive_files where mail_account_id = $1 and state in ('waiting', 'saving', 'moving', 'removing')", [accountId]))[0]!.n;
/** The worker is going through recent email now, which may find files nobody knows of yet. */
export const driveIsLooking = async (db: Queryable, accountId: string) =>
  (await db.query("select 1 from jobs where type = any($2) and payload->>'accountId' = $1 and (status = 'running' or (status = 'queued' and run_at < now() + interval '1 minute')) limit 1", [accountId, [DRIVE_JOBS.scan, DRIVE_JOBS.look]])).length > 0;

const queueAct = (tx: Queryable, accountId: string, fileRowId: string) => enqueue(tx, { type: DRIVE_JOBS.act, key: `${DRIVE_JOBS.act}:${fileRowId}:${randomUUID()}`, payload: { accountId, driveFileId: fileRowId }, maxAttempts: 3 });
const folderHere = async (tx: Queryable, accountId: string, id: string) => (await tx.query<{ id: string; path: string }>(`select f.id, f.path from drive_folders f where f.mail_account_id = $1 and f.id = $2 and ${HERE("f")} for share`, [accountId, id]))[0] ?? null;

export type FoundFile = { threadId: string; messageId: string; fileId: string; name: string; type: string; size: number; from: string; subject: string; receivedAt: Date };
const insert = (tx: Queryable, accountId: string, file: FoundFile, more: { tryOut?: boolean; source?: "user" } = {}) => tx.query<{ id: string }>(
  `insert into drive_files (id, mail_account_id, thread_id, message_id, file_id, name, type, size, from_name, subject, received_at, state, try_out, source)
   values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'waiting', $12, $13) on conflict (mail_account_id, message_id, file_id) do nothing returning id`,
  [`dfi_${randomUUID()}`, accountId, file.threadId, file.messageId, file.fileId, cleanFileName(file.name), file.type, Math.round(file.size), file.from, file.subject, file.receivedAt, more.tryOut ?? false, more.source ?? "ai"]);

/** Files that came in, for the AI to look at. Returns how many are new. */
export async function noteFiles(db: Queryable, accountId: string, files: FoundFile[], tryOut = false): Promise<number> {
  let fresh = 0;
  for (const file of files) fresh += (await insert(db, accountId, file, { tryOut })).length;
  return fresh;
}

/** The person saves a file from an email: no AI, no question. */
export async function saveToDrive(db: Db, accountId: string, file: FoundFile, folderId: string): Promise<DriveResult<{ id: string; folder: string }>> {
  return db.tx(async (tx) => {
    const folder = await folderHere(tx, accountId, folderId);
    if (!folder) return no("That folder is not in the list any more.");
    await insert(tx, accountId, file, { source: "user" });
    const [row] = await tx.query<{ id: string; state: DriveState; folder_path: string | null }>("select id, state, folder_path from drive_files where mail_account_id = $1 and message_id = $2 and file_id = $3 for update", [accountId, file.messageId, file.fileId]);
    if (row!.state === "saved") return no(`It is saved already, in “${row!.folder_path}”.`);
    if (!["waiting", "asking", "skipped", "removed", "failed"].includes(row!.state)) return no("It is being saved already.");
    await startSaving(tx, accountId, row!.id, folder, "user");
    return { ok: true as const, id: row!.id, folder: folder.path };
  });
}
async function startSaving(tx: Queryable, accountId: string, id: string, folder: { id: string; path: string }, source: "ai" | "user") {
  await tx.query(
    `update drive_files set state = 'saving', source = $4, folder_id = $2, folder_path = $3, started_at = null, remote_id = null, remote_url = null, error = null, changed_at = now(), refused = array_remove(refused, $2),
       connection_id = (select connection_id from drive_settings where mail_account_id = drive_files.mail_account_id) where id = $1`, [id, folder.id, folder.path, source]);
  await queueAct(tx, accountId, id);
}

export type DriveAnswerKind = "save" | "skip" | "move" | "remove";
/** What the person says about one file. Saving and moving name the folder. */
export async function answerDriveFile(db: Db, accountId: string, id: string, answer: { do: DriveAnswerKind; folderId?: string }): Promise<DriveResult<{ folder?: string }>> {
  return db.tx(async (tx) => {
    const [row] = await tx.query<{ state: DriveState; folder_id: string | null; remote_id: string | null; here: boolean }>(
      `select f.state, f.folder_id, f.remote_id, ${HERE("f")} as here from drive_files f where f.mail_account_id = $1 and f.id = $2 for update`, [accountId, id]);
    if (!row) return no("That file was not found.");
    const folder = answer.folderId ? await folderHere(tx, accountId, answer.folderId) : null;
    if ((answer.do === "save" || answer.do === "move") && !folder) return no("Choose a folder from your list.");
    const from = (...states: DriveState[]) => states.includes(row.state);
    const learnNo = row.folder_id && row.folder_id !== folder?.id ? row.folder_id : null;
    if (learnNo && answer.do !== "remove") await tx.query("update drive_files set refused = array_append(array_remove(refused, $2), $2) where id = $1", [id, learnNo]);
    switch (answer.do) {
      case "save":
        if (!from("asking", "skipped", "removed", "failed")) return no("That was settled already.");
        await startSaving(tx, accountId, id, folder!, "user");
        return { ok: true as const, folder: folder!.path };
      case "skip":
        if (!from("asking", "failed")) return no("That was settled already.");
        await tx.query("update drive_files set state = 'skipped', source = 'user', error = null, changed_at = now() where id = $1", [id]);
        return { ok: true as const };
      case "move":
        if (!from("saved") || !row.remote_id) return no("Only a file that is saved can be moved.");
        if (!row.here) return no("It is in another drive than the one you use now.");
        await tx.query("update drive_files set state = 'moving', source = 'user', move_to = $2, error = null, changed_at = now() where id = $1", [id, folder!.id]);
        break;
      case "remove":
        if (!from("saved") || !row.remote_id) return no("Only a file that is saved can be taken out.");
        if (!row.here) return no("It is in another drive than the one you use now.");
        await tx.query("update drive_files set state = 'removing', source = 'user', error = null, changed_at = now() where id = $1", [id]);
        break;
    }
    await queueAct(tx, accountId, id);
    return { ok: true as const, ...(folder ? { folder: folder.path } : {}) };
  });
}

export async function requestDriveScan(db: Db, accountId: string): Promise<DriveResult> {
  const settings = await getDriveSettings(db, accountId);
  if (!settings.drive) return no("Choose a drive first.");
  if (!(await listFolders(db, accountId)).length) return no("Add a folder first.");
  await enqueue(db, { type: DRIVE_JOBS.scan, key: `${DRIVE_JOBS.scan}:${accountId}:${Math.floor(Date.now() / 10_000)}`, payload: { accountId }, maxAttempts: 3 });
  return { ok: true };
}
