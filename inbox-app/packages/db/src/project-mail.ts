import { documentKind, freshText, localDay, tidyFileName, uniqueNames, type DocumentKind, type FileNaming } from "@app/core";
import type { MailReader, ThreadSummary } from "@app/mail";
import type { Db, Queryable } from "./db";
import { isMailNotFound } from "./mail-client";
import { mailReaderFor } from "./mail-reader";
import type { MailAccount } from "./repo";
import { noteProjectMail, queueProjectWork } from "./project-runs";
import { getAccountSettings } from "./settings";
import { taskRefuse, type TaskResult } from "./task-store";

/**
 * Conversations and files of a project. The app keeps which project a
 * conversation is in, and a copy of subjects and file names to list them by;
 * the mail itself stays in the mailbox and is never changed by filing it.
 */

export const MAX_PINNED = 5;
export type ProjectSettings = { auto: boolean; naming: FileNaming };
export async function getProjectSettings(db: Queryable, accountId: string): Promise<ProjectSettings> {
  const [row] = await db.query<ProjectSettings>("select auto, naming from project_settings where mail_account_id = $1", [accountId]);
  return row ?? { auto: false, naming: "month" };
}
export async function saveProjectSettings(db: Queryable, accountId: string, change: Partial<ProjectSettings>): Promise<ProjectSettings> {
  await db.query(
    `insert into project_settings (mail_account_id, auto, naming) values ($1, coalesce($2, false), coalesce($3, 'month'))
     on conflict (mail_account_id) do update set auto = coalesce($2, project_settings.auto), naming = coalesce($3, project_settings.naming), updated_at = now()`,
    [accountId, change.auto ?? null, change.naming ?? null]);
  return getProjectSettings(db, accountId);
}

// ---- the list ----

/** Put the projects in this order. Refused unless exactly this mailbox's open projects are named. */
export async function orderProjects(db: Db, accountId: string, ids: string[]): Promise<boolean> {
  return db.tx(async (tx) => {
    const own = (await tx.query<{ id: string }>("select id from task_projects where mail_account_id = $1 and archived_at is null for update", [accountId])).map((row) => row.id);
    if (own.length !== ids.length || new Set(ids).size !== ids.length || !ids.every((id) => own.includes(id))) return false;
    await tx.query("update task_projects p set position = o.n - 1 from unnest($2::text[]) with ordinality as o(id, n) where p.id = o.id and p.mail_account_id = $1", [accountId, ids]);
    return true;
  });
}
/** Keep a project in the mail sidebar, or take it off. Five at most, so that the pinned ones mean something. */
export async function pinProject(db: Db, accountId: string, id: string, pinned: boolean): Promise<TaskResult> {
  return db.tx(async (tx) => {
    const own = await tx.query<{ id: string; pinned: boolean; archived: boolean }>("select id, pinned_at is not null as pinned, archived_at is not null as archived from task_projects where mail_account_id = $1 for update", [accountId]);
    const project = own.find((row) => row.id === id);
    if (!project) return taskRefuse("That project was not found.");
    if (pinned && project.archived) return taskRefuse("An archived project cannot be pinned. Open it again first.");
    if (pinned && !project.pinned && own.filter((row) => row.pinned).length >= MAX_PINNED) return taskRefuse(`You can pin up to ${MAX_PINNED} projects. Unpin one first.`);
    await tx.query("update task_projects set pinned_at = case when $2 then coalesce(pinned_at, now()) end where id = $1", [id, pinned]);
    return { ok: true as const };
  });
}

// ---- conversations ----

/** Copies the subject, the last sender and the file names of a conversation. False: the mailbox no longer has it. */
export async function recordThread(db: Db, accountId: string, threadId: string, reader: Pick<MailReader, "getThread">): Promise<boolean> {
  const thread = await reader.getThread(threadId).catch((error) => { if (isMailNotFound(error)) return null; throw error; });
  const newest = thread?.messages.at(-1);
  if (!thread || !newest) {
    await db.query("update project_threads set read_at = now() where mail_account_id = $1 and thread_id = $2", [accountId, threadId]);
    return false;
  }
  const other = [...thread.messages].reverse().find((message) => !message.isOutbound) ?? newest;
  const files = thread.messages.flatMap((message) => (message.attachments ?? []).map((file) => ({
    message: message.id, file: file.id, name: file.name, type: file.type, size: file.size, from: message.isOutbound ? "You" : message.from.name || message.from.email, subject: message.subject, at: message.receivedAt,
  })));
  await db.tx(async (tx) => {
    await tx.query("update project_threads set subject = $3, from_name = $4, from_email = $5, last_at = $6, read_at = now() where mail_account_id = $1 and thread_id = $2",
      [accountId, threadId, thread.subject, other.from.name ?? "", other.from.email, newest.receivedAt]);
    await tx.query(
      `insert into project_files (mail_account_id, thread_id, message_id, file_id, name, type, size, from_name, subject, received_at)
       select $1, $2, f.message, f.file, f.name, f.type, f.size, f."from", f.subject, f.at
       from jsonb_to_recordset($3::jsonb) as f(message text, file text, name text, type text, size int, "from" text, subject text, at timestamptz)
       where exists (select 1 from project_threads t where t.mail_account_id = $1 and t.thread_id = $2)
       on conflict (mail_account_id, message_id, file_id) do update set thread_id = excluded.thread_id, name = excluded.name, size = excluded.size`,
      [accountId, threadId, JSON.stringify(files)]);
  });
  return true;
}

export type Filing = { threadId: string; projectId: string | null; projectName: string | null; color: number | null; state: "waiting" | "filed" | "asking" | "none"; source: "user" | "ai"; reason: string | null };
const FILING = `select t.thread_id as "threadId", t.project_id as "projectId", p.name as "projectName", p.color, t.state, t.source, t.reason from project_threads t left join task_projects p on p.id = t.project_id`;
export async function getFiling(db: Queryable, accountId: string, threadId: string): Promise<Filing | null> {
  return (await db.query<Filing>(`${FILING} where t.mail_account_id = $1 and t.thread_id = $2`, [accountId, threadId]))[0] ?? null;
}

/**
 * The person's own word on where a conversation belongs; the AI never changes
 * it afterwards, and learns from it. Null: in no project. `forget` takes the
 * answer back, as if nobody had looked at it.
 */
export async function fileThread(db: Db, account: MailAccount, threadId: string, projectId: string | null, options: { forget?: boolean } = {}, reader: Pick<MailReader, "getThread"> = mailReaderFor(db, account)): Promise<TaskResult> {
  if (options.forget) {
    await db.query("delete from project_threads where mail_account_id = $1 and thread_id = $2", [account.id, threadId]);
    // Looked at afresh, as if it had just arrived.
    if (await noteProjectMail(db, account.id, threadId)) await queueProjectWork(db, account.id);
    return { ok: true };
  }
  const done = await db.tx(async (tx): Promise<TaskResult<{ fresh: boolean }>> => {
    if (projectId && !(await tx.query("select 1 from task_projects where id = $1 and mail_account_id = $2 and archived_at is null for share", [projectId, account.id])).length) return taskRefuse("That project was not found.");
    const [before] = await tx.query<{ project_id: string | null; read_at: Date | null }>("select project_id, read_at from project_threads where mail_account_id = $1 and thread_id = $2 for update", [account.id, threadId]);
    await tx.query(
      `insert into project_threads (mail_account_id, thread_id, project_id, state, source) values ($1, $2, $3, $4, 'user')
       on conflict (mail_account_id, thread_id) do update set project_id = $3, state = $4, source = 'user', confidence = null, reason = null, filed_at = now(),
         refused = array_remove(case when project_threads.project_id is null or project_threads.project_id is not distinct from $3 or project_threads.project_id = any(project_threads.refused) then project_threads.refused else project_threads.refused || project_threads.project_id end, $3)`,
      [account.id, threadId, projectId, projectId ? "filed" : "none"]);
    return { ok: true, fresh: !before?.read_at };
  });
  if (!done.ok || !done.fresh) return done.ok ? { ok: true } : done;
  if (await recordThread(db, account.id, threadId, reader)) return { ok: true };
  await db.query("delete from project_threads where mail_account_id = $1 and thread_id = $2", [account.id, threadId]);
  return taskRefuse("That conversation was not found.");
}

export type ProjectThread = { threadId: string; subject: string; from: string; lastAt: Date | null; source: "user" | "ai"; confidence: number | null; reason: string | null; files: number; projectId: string; projectName: string; color: number; filedAt: Date };
const THREADS = `select t.thread_id as "threadId", t.subject, coalesce(nullif(t.from_name, ''), t.from_email) as "from", t.last_at as "lastAt", t.source, t.confidence, t.reason, t.filed_at as "filedAt",
    p.id as "projectId", p.name as "projectName", p.color, (select count(*)::int from project_files f where f.mail_account_id = t.mail_account_id and f.thread_id = t.thread_id) as files
  from project_threads t join task_projects p on p.id = t.project_id where t.mail_account_id = $1 and t.read_at is not null`;
export const listProjectThreads = (db: Queryable, accountId: string, projectId: string, limit = 200) =>
  db.query<ProjectThread>(`${THREADS} and t.state = 'filed' and p.id = $2 order by t.last_at desc nulls last, t.thread_id limit $3`, [accountId, projectId, limit]);
/** What the AI was not sure about, newest first. */
export const listFilingQuestions = (db: Queryable, accountId: string, limit = 50) =>
  db.query<ProjectThread>(`${THREADS} and t.state = 'asking' and p.archived_at is null order by t.last_at desc nulls last, t.thread_id limit $2`, [accountId, limit]);
/** What the AI filed by itself lately, for a look and an undo. */
export const listLatelyFiled = (db: Queryable, accountId: string, limit = 10) =>
  db.query<ProjectThread>(`${THREADS} and t.state = 'filed' and t.source = 'ai' and t.reason is not null order by t.filed_at desc, t.last_at desc nulls last, t.thread_id limit $2`, [accountId, limit]);

/** Conversations and files per project. */
export async function countProjectMail(db: Queryable, accountId: string): Promise<Record<string, { threads: number; files: number }>> {
  const rows = await db.query<{ id: string; threads: number; files: number }>(
    `select t.project_id as id, count(*)::int as threads, coalesce(sum((select count(*) from project_files f where f.mail_account_id = t.mail_account_id and f.thread_id = t.thread_id)), 0)::int as files
     from project_threads t where t.mail_account_id = $1 and t.state = 'filed' group by t.project_id`, [accountId]);
  return Object.fromEntries(rows.map(({ id, ...counts }) => [id, counts]));
}

export type SidebarProject = { id: string; name: string; color: number; /** Unread conversations in the inbox. */ unread: number };
/** The pinned projects, for the mail sidebar. `unread`: the unread conversations to count. */
export async function pinnedProjects(db: Queryable, accountId: string, unread: Pick<ThreadSummary, "threadId">[]): Promise<SidebarProject[]> {
  return db.query<SidebarProject>(
    `select p.id, p.name, p.color, (select count(*)::int from project_threads t where t.project_id = p.id and t.state = 'filed' and t.thread_id = any($2::text[])) as unread
     from task_projects p where p.mail_account_id = $1 and p.pinned_at is not null and p.archived_at is null order by p.position, lower(p.name)`, [accountId, unread.map((thread) => thread.threadId)]);
}

// ---- files ----

export type ProjectFile = { messageId: string; fileId: string; threadId: string; /** The sender's name for it. */ original: string; name: string; renamed: boolean; kind: DocumentKind; type: string; size: number; from: string; subject: string; receivedAt: Date };
/** The files of a project under their tidy names, newest first. */
export async function listProjectFiles(db: Queryable, accountId: string, project: { id: string; name: string }, limit = 300): Promise<ProjectFile[]> {
  const [{ naming }, { timezone }, rows] = await Promise.all([
    getProjectSettings(db, accountId), getAccountSettings(db, accountId),
    db.query(`select f.* from project_files f join project_threads t on t.mail_account_id = f.mail_account_id and t.thread_id = f.thread_id
      where f.mail_account_id = $1 and t.project_id = $2 and t.state = 'filed' order by f.received_at desc, f.message_id, f.file_id limit $3`, [accountId, project.id, limit]),
  ]);
  const names = uniqueNames(rows.map((row) => row.own_name ?? tidyFileName(naming, { name: row.name, type: row.type, subject: row.subject, day: localDay(row.received_at, timezone), project: project.name })));
  return rows.map((row, index) => ({
    messageId: row.message_id, fileId: row.file_id, threadId: row.thread_id, original: row.name, name: names[index]!, renamed: row.own_name !== null, kind: documentKind(row.own_name ?? row.name, row.subject),
    type: row.type, size: row.size, from: row.from_name, subject: row.subject, receivedAt: row.received_at,
  }));
}

/** What the AI is shown of a conversation: who, the subject, and the newest words that are not a quote. */
export async function glanceAt(reader: Pick<MailReader, "getThread">, threadId: string): Promise<{ threadId: string; from: string; subject: string; text: string } | null> {
  const thread = await reader.getThread(threadId).catch((error) => { if (isMailNotFound(error)) return null; throw error; });
  const newest = thread?.messages.at(-1);
  if (!thread || !newest) return null;
  const other = thread.messages.find((message) => !message.isOutbound) ?? newest;
  return { threadId, from: other.from.name ? `${other.from.name} <${other.from.email}>` : other.from.email, subject: thread.subject, text: freshText(newest.bodyText).slice(0, 600) };
}
