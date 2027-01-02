import { aiConfigFromEnv, chooseFolders, type FileGlance } from "@app/ai";
import { DRIVE_LIMITS, freshText, isDriveApp, worthFiling, type Message, type ModelUsage } from "@app/core";
import {
  AppCallError, AppsError, applyDriveAnswers, appsFromEnv, askAboutAll, connectionRow, DRIVE_BATCH, DRIVE_JOBS, driveWork, endDriveWork, finishLook, folderChoices, getAccount, getDriveSettings, getLook, isMailNotFound, loadEngineSettings, mailboxHas,
  noteFiles, queueDriveLook, rememberFolder, startDriveSave, waitingDriveFiles, type DriveWork, type FoundFile,
} from "@app/db";
import { driveFor, FolderGone, sampleDrive, type Drive } from "../drive";
import { onMessage, registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Saving attachments in the person's own drive. The mailbox is only read, and
 * files only go to folders the person put on the list. Nothing is ever shared,
 * and what is taken out goes to the trash of the drive.
 */
export type FolderModel = (input: Parameters<typeof chooseFolders>[1], model: string) => ReturnType<typeof chooseFolders>;
let override: FolderModel | null = null;
/** Tests use a stand-in for the model. Pass null to go back to the configured one. */
export const setFolderModel = (next: FolderModel | null): void => void (override = next);
class NoModel extends Error {}
const configured: FolderModel = async (input, model) => {
  const env = aiConfigFromEnv();
  if (!env.apiKey) throw new NoModel("No AI key is set on this server (LLM_API_KEY)");
  return chooseFolders({ ...env, classifyModel: model || env.classifyModel }, input);
};

async function driveOf(engine: Engine, accountId: string, connectionId: string | null): Promise<Drive> {
  if (connectionId === null) return sampleDrive;
  const row = await connectionRow(engine.db, accountId, connectionId);
  if (!row || !isDriveApp(row.app)) throw new AppsError("The drive is not connected any more.", 404);
  if (row.status === "paused") throw new AppsError(`“${row.name}” is paused. Resume it under Apps.`, 409);
  const apps = engine.apps === undefined ? appsFromEnv() : engine.apps;
  if (!apps) throw new AppsError("Apps are not set up on this server (COMPOSIO_API_KEY is missing).", 503);
  return driveFor(row.app, apps, { connectionId: row.id, app: row.app, appAccountId: row.app_account_id });
}
const why = (error: unknown) => (error instanceof AppsError ? error.message : "The drive could not be reached.");

const filesOf = (message: Message): FoundFile[] => (message.attachments ?? []).filter(worthFiling).map((file) => ({
  threadId: message.threadId, messageId: message.id, fileId: file.id, name: file.name, type: file.type, size: file.size, from: message.from.name || message.from.email, subject: message.subject, receivedAt: message.receivedAt,
}));

onMessage("drive", async ({ engine, account, message }) => {
  if (message.isOutbound || !message.attachments?.length) return;
  const settings = await getDriveSettings(engine.db, account.id);
  if (!settings.auto || !settings.drive || !(await mailboxHas(engine.db, account.id, "filing"))) return;
  if (await noteFiles(engine.db, account.id, filesOf(message))) await queueDriveLook(engine.db, account.id, 15);
});

/** The last files that came in, to see what the AI would do with them. Every one of them is asked about. */
const TRY_FILES = 8;
registerHandler(DRIVE_JOBS.scan, async (engine, job) => {
  const accountId = String(job.payload.accountId);
  const account = await getAccount(engine.db, accountId);
  if (!account || account.status !== "active") return;
  const provider = engine.providerFor(account);
  const found: FoundFile[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 3 && found.length < TRY_FILES; page++) {
    const answer: Awaited<ReturnType<typeof provider.listThreads>> = await provider.listThreads({ view: "all", limit: 50, cursor: cursor ?? undefined });
    for (const summary of answer.threads) {
      if (summary.files === 0 || found.length >= TRY_FILES) continue;
      const thread = await provider.getThread(summary.threadId).catch((error) => { if (isMailNotFound(error)) return null; throw error; });
      for (const message of thread?.messages ?? []) if (!message.isOutbound) found.push(...filesOf(message));
    }
    cursor = answer.nextCursor;
    if (!cursor) break;
  }
  await noteFiles(engine.db, accountId, found.slice(0, TRY_FILES), true);
  await queueDriveLook(engine.db, accountId);
});

registerHandler(DRIVE_JOBS.look, async (engine, job) => {
  const { db } = engine;
  const accountId = String(job.payload.accountId);
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active") return;
  const busy = await db.query("select 1 from jobs where type = $1 and status = 'running' and id < $2 and payload->>'accountId' = $3", [DRIVE_JOBS.look, job.id, accountId]);
  if (busy.length > 0) return queueDriveLook(db, accountId, 15);
  const waiting = await waitingDriveFiles(db, accountId);
  if (waiting.length === 0) return;
  const [folders, settings, engineSettings] = await Promise.all([folderChoices(db, accountId), getDriveSettings(db, accountId), loadEngineSettings(db, accountId, engine.deploymentModels ?? { classifyModel: "", draftModel: "" })]);
  if (engineSettings.overBudgetWhy) return askAboutAll(db, accountId, `${engineSettings.overBudgetWhy}. Choose a folder yourself.`);
  const provider = engine.providerFor(account);
  const text = new Map<string, string>();
  for (const id of new Set(waiting.map((file) => file.message_id))) {
    const message = await provider.getMessage(id).catch((error) => { if (isMailNotFound(error)) return null; throw error; });
    text.set(id, message ? freshText(message.bodyText).slice(0, 600) : "");
  }
  const files: FileGlance[] = waiting.map((file) => ({ id: file.id, name: file.name, from: file.from_name, subject: file.subject, text: text.get(file.message_id) ?? "" }));
  let answers = files.map((file) => ({ id: file.id, folderId: null as string | null, confidence: 0, reason: "" }));
  let usage: ModelUsage | undefined;
  if (folders.length > 0) {
    try {
      const done = await (override ?? configured)({ instructions: settings.instructions, folders, files }, engineSettings.classifyModel);
      ({ answers, usage } = done);
    } catch (error) {
      if (!(error instanceof NoModel) && job.attempts < job.max_attempts) throw error;
      console.error("[drive]", error instanceof Error ? error.message : error);
      return askAboutAll(db, accountId, `${error instanceof NoModel ? error.message : "The AI service did not answer"}. Choose a folder yourself.`);
    }
  }
  await applyDriveAnswers(db, accountId, engineSettings.confidenceThreshold, answers, usage);
  if (waiting.length === DRIVE_BATCH) await queueDriveLook(db, accountId);
});

registerHandler(DRIVE_JOBS.browse, async (engine, job) => {
  const { accountId, lookId } = job.payload as { accountId: string; lookId: string };
  const look = await getLook(engine.db, accountId, lookId);
  const { drive } = await getDriveSettings(engine.db, accountId);
  if (!look) return;
  try {
    if (!drive) throw new AppsError("Choose a drive first.", 409);
    await finishLook(engine.db, lookId, { folders: await (await driveOf(engine, accountId, drive.id === "sample" ? null : drive.id)).folders(look.parent) });
  } catch (error) {
    await finishLook(engine.db, lookId, { error: why(error) });
  }
});

/** The folder's id in the drive. Looked up, or made, once. */
async function folderId(engine: Engine, drive: Drive, work: DriveWork, afresh = false): Promise<string> {
  if (work.folder_remote && !afresh) return work.folder_remote;
  const id = await drive.ensure(work.folder_path!);
  if (work.folder_id) await rememberFolder(engine.db, work.folder_id, id);
  return id;
}

registerHandler(DRIVE_JOBS.act, async (engine, job) => {
  const { db } = engine;
  const { accountId, driveFileId: id } = job.payload as { accountId: string; driveFileId: string };
  const work = await driveWork(db, accountId, id);
  if (!work || !["saving", "moving", "removing"].includes(work.state)) return;
  const account = await getAccount(db, accountId);
  const fail = (error: string) => endDriveWork(db, id, work.state, { state: work.state === "saving" ? "failed" : "saved", error });
  if (!account || account.status !== "active") return void await fail("The mailbox is not connected.");
  if (!work.current) return void await fail("The drive was changed meanwhile.");
  if (work.state === "saving" && work.started_at) return void await fail("The app stopped while it was saving. Look in your drive before you try again.");
  const last = job.attempts >= job.max_attempts;
  try {
    const drive = await driveOf(engine, accountId, work.sample ? null : work.connection_id);
    if (work.state === "removing") {
      await drive.remove(work.remote_id!);
      return void await endDriveWork(db, id, "removing", { state: "removed" });
    }
    const target = await folderId(engine, drive, work);
    if (work.state === "moving") {
      await drive.move(work.remote_id!, target);
      return void await endDriveWork(db, id, "moving", { state: "saved" });
    }
    const file = await engine.providerFor(account).readAttachment(work.message_id, work.file_id, DRIVE_LIMITS.file);
    const put = (to: string) => drive.put(to, { name: work.name, type: file.type, content: file.content });
    if (!(await startDriveSave(db, id))) return;
    // Handed over from here on: never a second time by itself, except where the drive said clearly that the folder is gone.
    const saved = await put(target).catch(async (error) => { if (error instanceof FolderGone) return put(await folderId(engine, drive, work, true)); throw error; });
    await endDriveWork(db, id, "saving", { state: "saved", remoteId: saved.id, url: saved.url });
  } catch (error) {
    const started = (await driveWork(db, accountId, id))?.started_at;
    if (isMailNotFound(error)) return void await fail("The email is not in the mailbox any more.");
    // A saved file is put in place or taken out again safely; a file that was handed over is not.
    if (!last && !(work.state === "saving" && started) && !(error instanceof AppsError && !(error instanceof AppCallError && error.unclear))) throw error;
    console.error("[drive]", error instanceof Error ? error.message : error);
    await fail(started && error instanceof AppCallError && error.unclear ? "No clear answer came back. Look in your drive before you try again." : error instanceof FolderGone ? "The folder is gone from your drive." : why(error));
  }
});
