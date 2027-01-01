import { randomUUID } from "node:crypto";
import { cleanFileName, extensionOf, notifyText, type ModelUsage } from "@app/core";
import type { MailReader } from "@app/mail";
import type { Db, Queryable } from "./db";
import { MAX_PINNED, saveProjectSettings } from "./project-mail";
import { enqueue } from "./queue";
import { PROJECT_COLORS, saveTaskProject } from "./task-plans";
import { taskRefuse, type TaskResult } from "./task-store";

/** The AI's part in projects: the first list of them, and filing what comes in. The worker asks; here is what it asks about and what becomes of the answers. */

export const PROJECT_SUGGEST_JOB = "projects-suggest";
export const PROJECT_FILE_JOB = "projects-file";
/** Conversations in one question to the model. */
export const FILE_BATCH = 8;
/** Conversations looked at for a first list, and when older mail is gone through. */
export const PROJECT_SCAN = 200;
/** Below this the guess is not worth a question. */
export const MIN_ASK_CONFIDENCE = 0.4;

export type Proposal = { name: string; about: string; /** A project the person has already. */ exists: boolean; threads: { threadId: string; subject: string; from: string }[] };
export type ProjectRun = { id: string; kind: "suggest" | "file"; status: "queued" | "running" | "ready" | "done" | "failed"; proposal: Proposal[] | null; error: string | null; createdAt: Date };
const RUN = `select id, kind, status, proposal, error, created_at as "createdAt" from project_runs`;
export const latestProjectRun = async (db: Queryable, accountId: string, kind: ProjectRun["kind"]): Promise<ProjectRun | null> =>
  (await db.query<ProjectRun>(`${RUN} where mail_account_id = $1 and kind = $2 order by created_at desc, id limit 1`, [accountId, kind]))[0] ?? null;

/** Ask the worker for a list of projects. One that is under way is answered instead of a second one. */
export async function requestProjectSuggestions(db: Db, accountId: string): Promise<{ id: string }> {
  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`project-runs:${accountId}`]);
    const [going] = await tx.query<{ id: string }>("select id from project_runs where mail_account_id = $1 and kind = 'suggest' and status in ('queued', 'running')", [accountId]);
    if (going) return going;
    const id = `prun_${randomUUID()}`;
    await tx.query("insert into project_runs (id, mail_account_id, kind) values ($1, $2, 'suggest')", [id, accountId]);
    await enqueue(tx, { type: PROJECT_SUGGEST_JOB, key: `${PROJECT_SUGGEST_JOB}:${id}`, payload: { accountId, runId: id }, maxAttempts: 3 });
    return { id };
  });
}
export const startProjectRun = async (db: Queryable, id: string): Promise<boolean> =>
  (await db.query("update project_runs set status = 'running' where id = $1 and status in ('queued', 'running') returning id", [id])).length > 0;
export async function finishProjectRun(db: Queryable, id: string, result: { proposal: Proposal[] } | { error: string }, usage?: ModelUsage): Promise<void> {
  const failed = "error" in result;
  await db.query("update project_runs set status = $2, proposal = $3, error = $4, model = $5, tokens_in = $6, tokens_out = $7, finished_at = now() where id = $1 and status in ('queued', 'running')",
    [id, failed ? "failed" : "ready", failed ? null : JSON.stringify(result.proposal), failed ? result.error.slice(0, 500) : null, usage?.model ?? null, usage?.tokensIn ?? 0, usage?.tokensOut ?? 0]);
}

export type AcceptedProject = { name: string; about: string; threadIds: string[] };
/**
 * The person's one yes to a list: makes the projects, files what each one
 * rests on, pins the first ones and, if wanted, lets the AI file what comes
 * in. Only conversations that were in the proposal count.
 */
export async function acceptProposal(db: Db, accountId: string, runId: string, projects: AcceptedProject[], auto: boolean): Promise<TaskResult<{ projects: number; threads: number }>> {
  try {
    return await db.tx(async (tx) => {
      const [run] = await tx.query<{ proposal: Proposal[] }>("select proposal from project_runs where id = $1 and mail_account_id = $2 and kind = 'suggest' and status = 'ready' for update", [runId, accountId]);
      if (!run) throw new Refused("That list was not found. It may have been used already.");
      const offered = new Map(run.proposal.flatMap((project) => project.threads.map((thread) => [thread.threadId, thread] as const)));
      const names = projects.map((project) => notifyText(project.name, 100));
      if (names.some((name) => !name)) throw new Refused("Give every project a name.");
      if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) throw new Refused("Two projects have the same name. Rename or merge them.");
      const [{ top, pinned }] = (await tx.query<{ top: number; pinned: number }>("select coalesce(max(position), -1)::int as top, count(pinned_at)::int as pinned from task_projects where mail_account_id = $1", [accountId])) as [{ top: number; pinned: number }];
      const taken = new Set<string>();
      let [position, free] = [top + 1, MAX_PINNED - pinned];
      for (const [index, project] of projects.entries()) {
        const [own] = await tx.query<{ id: string }>("select id from task_projects where mail_account_id = $1 and lower(name) = lower($2) and archived_at is null", [accountId, names[index]]);
        let id = own?.id;
        if (!id) {
          const made = await saveTaskProject(tx, accountId, { name: names[index]!, notes: project.about.slice(0, 5000), color: (position % PROJECT_COLORS) + 1, dueDay: null });
          if (!made.ok) throw new Refused(made.error);
          id = made.id;
          await tx.query("update task_projects set position = $2, pinned_at = case when $3 then now() end where id = $1", [id, position++, free-- > 0]);
        }
        for (const threadId of project.threadIds) {
          const thread = offered.get(threadId);
          if (!thread || taken.has(threadId)) continue;
          taken.add(threadId);
          // No reason: the person approved these with the list. Their own choice stands, also when it was made while the list was open.
          await tx.query(
            `insert into project_threads (mail_account_id, thread_id, project_id, state, source, confidence, reason, subject) values ($1, $2, $3, 'filed', 'ai', 1, null, $4)
             on conflict (mail_account_id, thread_id) do update set project_id = $3, state = 'filed', source = 'ai', confidence = 1, reason = excluded.reason, read_at = null, filed_at = now() where project_threads.source = 'ai'`,
            [accountId, threadId, id, thread.subject]);
        }
      }
      await tx.query("update project_runs set status = 'done' where id = $1", [runId]);
      await saveProjectSettings(tx, accountId, { auto });
      await queueProjectWork(tx, accountId);
      return { ok: true as const, projects: projects.length, threads: taken.size };
    });
  } catch (error) {
    if (error instanceof Refused) return taskRefuse(error.message);
    throw error;
  }
}
class Refused extends Error {}

// ---- what comes in ----

/** Wake the worker for conversations that wait. Several within the same moment share one job, which starts when the moment is over, so none is missed. */
export async function queueProjectWork(db: Queryable, accountId: string, delaySeconds = 0, now = Date.now()): Promise<void> {
  const slot = Math.max(1, delaySeconds) * 1000;
  const at = (Math.floor(now / slot) + 1) * slot;
  await enqueue(db, { type: PROJECT_FILE_JOB, key: `${PROJECT_FILE_JOB}:${accountId}:${at}`, payload: { accountId }, runAt: new Date(at) });
}

/** A message arrived or went out: bring its project up to date, or have a new conversation looked at. True: there is work for the worker. */
export async function noteProjectMail(db: Queryable, accountId: string, threadId: string): Promise<boolean> {
  const known = await db.query<{ state: string }>("update project_threads set read_at = null where mail_account_id = $1 and thread_id = $2 and state in ('filed', 'asking') returning state", [accountId, threadId]);
  if (known.length > 0) return true;
  return (await db.query(
    `insert into project_threads (mail_account_id, thread_id, state, source) select $1, $2, 'waiting', 'ai'
     where exists (select 1 from project_settings where mail_account_id = $1 and auto) and exists (select 1 from task_projects where mail_account_id = $1 and archived_at is null)
     on conflict do nothing returning thread_id`, [accountId, threadId])).length > 0;
}

/** Have recent conversations looked at that are in no project: those nobody looked at, and those looked at before the newest project was made. */
export async function requestFiling(db: Db, accountId: string, reader: Pick<MailReader, "listThreads">): Promise<TaskResult<{ threads: number }>> {
  if (!(await db.query("select 1 from task_projects where mail_account_id = $1 and archived_at is null limit 1", [accountId])).length) return taskRefuse("Make a project first.");
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<MailReader["listThreads"]>> = await reader.listThreads({ view: "all", limit: 100, cursor: cursor ?? undefined });
    ids.push(...page.threads.map((thread) => thread.threadId));
    cursor = page.nextCursor;
  } while (cursor && ids.length < PROJECT_SCAN);
  const rows = await db.query(
    `insert into project_threads (mail_account_id, thread_id, state, source) select $1, x, 'waiting', 'ai' from unnest($2::text[]) x
     on conflict (mail_account_id, thread_id) do update set state = 'waiting', filed_at = now()
       where project_threads.source = 'ai' and project_threads.state = 'none' and project_threads.filed_at < (select max(greatest(created_at, updated_at)) from task_projects where mail_account_id = $1 and archived_at is null)
     returning thread_id`, [accountId, ids.slice(0, PROJECT_SCAN)]);
  if (rows.length) await queueProjectWork(db, accountId);
  return { ok: true, threads: rows.length };
}

/** Senders whose mail carries an unsubscribe link: no project starts there. */
export const bulkSenders = async (db: Queryable, accountId: string) =>
  (await db.query<{ email: string }>("select lower(email) as email from senders where mail_account_id = $1 and unsubscribe_url is not null", [accountId])).map((row) => row.email);

export const listFiledThreadIds = async (db: Queryable, accountId: string) =>
  (await db.query<{ id: string }>("select thread_id as id from project_threads where mail_account_id = $1 and (state = 'filed' or source = 'user')", [accountId])).map((row) => row.id);
/** Conversations whose subject and files still have to be copied. */
export const unreadProjectThreads = async (db: Queryable, accountId: string, limit = 20) =>
  (await db.query<{ id: string }>("select thread_id as id from project_threads where mail_account_id = $1 and read_at is null and state in ('filed', 'asking') order by filed_at, thread_id limit $2", [accountId, limit])).map((row) => row.id);
export const waitingProjectThreads = async (db: Queryable, accountId: string, limit = FILE_BATCH) =>
  (await db.query<{ id: string }>("select thread_id as id from project_threads where mail_account_id = $1 and state = 'waiting' order by filed_at, thread_id limit $2", [accountId, limit])).map((row) => row.id);
export const countWaitingThreads = async (db: Queryable, accountId: string) =>
  (await db.query<{ n: number }>("select count(*)::int as n from project_threads where mail_account_id = $1 and state = 'waiting'", [accountId]))[0]!.n;

/** The open projects with examples the person gave: put there, approved with the list, or taken out. What the AI filed by itself is no example, or a mistake would teach the next one. */
export async function projectChoices(db: Queryable, accountId: string): Promise<{ id: string; name: string; about: string; yes: string[]; no: string[] }[]> {
  const example = "concat_ws(' | ', coalesce(nullif(t.from_name, ''), t.from_email), t.subject)";
  return db.query(
    `select p.id, p.name, left(p.notes, 300) as about,
       array(select ${example} from project_threads t where t.project_id = p.id and t.state = 'filed' and (t.source = 'user' or t.reason is null) and t.read_at is not null order by (t.source = 'user') desc, t.filed_at desc limit 5) as yes,
       array(select ${example} from project_threads t where t.mail_account_id = $1 and p.id = any(t.refused) and t.read_at is not null order by t.filed_at desc limit 5) as no
     from task_projects p where p.mail_account_id = $1 and p.archived_at is null order by p.position, lower(p.name) limit 60`, [accountId]);
}

export type FilingVerdict = { threadId: string; projectId: string | null; confidence: number; reason: string };
/** Keep the answers for one batch, and what they cost. Sure enough: filed. Less sure: a question to the person. Anything they settled meanwhile stays. */
export async function applyFiling(db: Db, accountId: string, threshold: number, verdicts: FilingVerdict[], usage?: ModelUsage): Promise<void> {
  await db.tx(async (tx) => {
    if (usage) await tx.query("insert into project_runs (id, mail_account_id, kind, status, model, tokens_in, tokens_out, finished_at) values ($1, $2, 'file', 'done', $3, $4, $5, now())", [`prun_${randomUUID()}`, accountId, usage.model, usage.tokensIn, usage.tokensOut]);
    for (const { threadId, projectId, confidence, reason } of verdicts) {
      const [project] = projectId && confidence >= MIN_ASK_CONFIDENCE
        ? await tx.query<{ id: string }>("select id from task_projects where id = $1 and mail_account_id = $2 and archived_at is null and not exists (select 1 from project_threads where mail_account_id = $2 and thread_id = $3 and $1 = any(refused)) for share", [projectId, accountId, threadId])
        : [];
      await tx.query("update project_threads set project_id = $3, state = $4, confidence = $5, reason = $6, filed_at = now() where mail_account_id = $1 and thread_id = $2 and state = 'waiting'",
        [accountId, threadId, project?.id ?? null, !project ? "none" : confidence >= threshold ? "filed" : "asking", confidence, project ? reason || "The AI gave no reason" : reason || null]);
    }
  });
}
/** The AI could not be asked. What waits stays waiting; the projects screen says why. */
export const noteFilingProblem = (db: Queryable, accountId: string, error: string) =>
  db.query("insert into project_runs (id, mail_account_id, kind, status, error, finished_at) values ($1, $2, 'file', 'failed', $3, now())", [`prun_${randomUUID()}`, accountId, error.slice(0, 500)]);

/** The person's own name for a file. Its ending stays; an empty name brings the tidy one back. */
export async function renameProjectFile(db: Queryable, accountId: string, messageId: string, fileId: string, name: string): Promise<TaskResult> {
  const [file] = await db.query<{ name: string }>("select name from project_files where mail_account_id = $1 and message_id = $2 and file_id = $3", [accountId, messageId, fileId]);
  if (!file) return taskRefuse("That file was not found.");
  const extension = extensionOf(file.name);
  const wanted = name.trim();
  const own = !wanted ? null : cleanFileName(!extension || wanted.toLowerCase().endsWith(`.${extension}`) ? wanted : `${wanted}.${extension}`);
  await db.query("update project_files set own_name = $4 where mail_account_id = $1 and message_id = $2 and file_id = $3", [accountId, messageId, fileId, own]);
  return { ok: true };
}
