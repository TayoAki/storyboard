import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { ensureSecurityTick } from "./security-log";

/**
 * How long the app keeps its own records, per kind. Off until the person turns
 * it on. The mailbox itself is never touched: nothing here knows a mail
 * provider, and the built-in test mailbox (sandbox_messages) is not a kind.
 *
 * Each kind has one condition, used for both the preview and the deletion, so
 * the count shown is the count removed. Work that is not finished never
 * matches: approvals, scheduled and running actions, undo that was asked for,
 * and anything applied within the last UNDO_DAYS.
 */
export const RETENTION_JOB = "retention-run";
export const RETENTION_DAYS = { min: 30, max: 3650 } as const;
/** The app offers Undo without a time limit; retention leaves every action alone for at least this long after it was applied. */
export const UNDO_DAYS = 30;
export const RETENTION_BATCH = 200;
export const REMOVED_TEXT = "(removed by your retention setting)";

type Kind = {
  id: string; title: string; what: string; keeps: string;
  /** One row per record; $1 is the account, $2 the cutoff. Aliased `r`. */
  from: string; at: string; where: string;
  /** Given the ids of one batch in $1. Default: delete the rows (and what hangs from them). */
  remove?: string[];
  table: string;
};

const KINDS = [
  {
    id: "decisions", title: "Decision log", table: "decisions",
    what: "What the app decided for each email and what it did: sender, subject, reason, the text of replies, and the Undo buttons.",
    keeps: "The email’s id and the date stay, so the same email is never handled twice. Your totals on Usage stay; counts on Insights go down.",
    from: "decisions r", at: "r.created_at",
    where: `r.mail_account_id = $1 and r.subject <> '${REMOVED_TEXT}'
      and r.status not in ('planned', 'awaiting_approval', 'scheduled')
      and not exists (select 1 from actions_log a where a.decision_id = r.id and (
        a.status in ('pending', 'executing', 'scheduled', 'awaiting_approval', 'unknown')
        or a.applied_at > least($2::timestamptz, now() - interval '${UNDO_DAYS} days') or a.undone_at > $2
        or exists (select 1 from jobs j where j.status in ('queued', 'running') and j.payload->>'actionId' = a.id)
        -- It left the inbox for a digest that has not gone out yet: removing it would hide that email for good.
        or exists (select 1 from digest_items i where i.action_id = a.id and i.left_inbox and i.removed_at is null and not exists (
          select 1 from digest_item_runs x join digests g on g.id = x.run_id where x.item_id = i.id and g.kind = 'daily' and g.status in ('sending', 'sent')))))`,
    remove: [
      "delete from actions_log where decision_id = any($1)", "delete from action_events where decision_id = any($1)", "delete from decision_rules where decision_id = any($1)",
      "delete from draft_context_uses where decision_id = any($1)", "delete from digest_items where decision_id = any($1)",
      `update decisions set subject = '${REMOVED_TEXT}', from_email = '', reason = '${REMOVED_TEXT}', held_back = default where id = any($1)`,
    ],
  },
  {
    id: "assistant", title: "Assistant conversations", table: "assistant_threads",
    what: "Your questions, the assistant’s answers and its suggestions.", keeps: "Rules made from a suggestion stay. A conversation with a suggestion you have not answered stays too.",
    from: "assistant_threads r", at: "r.updated_at",
    where: `r.mail_account_id = $1 and not exists (select 1 from assistant_messages m left join assistant_proposals p on p.message_id = m.id
      where m.thread_id = r.id and (m.status = 'working' or p.status = 'open'))`,
  },
  {
    id: "chats", title: "Chats", table: "assistant_chats",
    what: "What people asked the assistant, its answers and the cards it showed.", keeps: "What was done from a chat stays: emails, tasks, rules and the list of app calls.",
    from: "assistant_chats r", at: "r.updated_at", where: "r.mail_account_id = $1",
  },
  {
    id: "browsing", title: "Web browsing", table: "browser_runs",
    what: "Tasks you gave the AI’s web browser, the pages it opened and what it found.", keeps: "Pictures of pages are removed after a week in any case. A task still under way stays.",
    from: "browser_runs r", at: "r.created_at", where: "r.mail_account_id = $1 and r.status in ('done', 'failed', 'stopped') and r.session is null",
  },
  {
    id: "tests", title: "Test lab runs", table: "lab_runs",
    what: "Test runs with the senders, subjects and answers they showed.", keeps: "Rules you changed after a test stay as they are.",
    from: "lab_runs r", at: "r.created_at", where: "r.mail_account_id = $1 and r.status in ('done', 'failed')",
  },
  {
    id: "drafts", title: "Drafting try-outs", table: "drafting_playground_runs",
    what: "Emails you pasted to try your writing style, and the drafts written for them.", keeps: "Your writing style and saved replies stay.",
    from: "drafting_playground_runs r", at: "r.created_at", where: "r.mail_account_id = $1 and r.status in ('ready', 'failed')",
  },
  {
    id: "digests", title: "Digest emails", table: "digests",
    what: "Copies of the summary emails the app sent you.", keeps: "The emails in your mailbox stay. The app remembers that a digest went out on that day, so nothing is listed twice.",
    from: "digests r", at: "r.created_at", where: `r.mail_account_id = $1 and r.status in ('sent', 'skipped', 'failed') and r.subject is distinct from '${REMOVED_TEXT}'`,
    remove: [`update digests set subject = '${REMOVED_TEXT}', body = '${REMOVED_TEXT}', note = null, content = content || jsonb_build_object('sections', '[]'::jsonb) where id = any($1)`],
  },
  {
    id: "meeting_briefs", title: "Meeting preparations", table: "meeting_briefs",
    what: "What was found in your mail before a meeting, with the sentences quoted from it.", keeps: "The meeting, your notes, decisions and action items stay.",
    from: "meeting_briefs r", at: "r.created_at", where: "r.mail_account_id = $1 and r.status in ('done', 'failed')",
  },
  {
    id: "recordings", title: "Recorded meetings", table: "meeting_recordings",
    what: "What was said in a meeting you recorded, word for word, with its summary.", keeps: "The meeting, your notes, decisions and action items stay. The sound was never kept.",
    from: "meeting_recordings r", at: "r.started_at", where: "r.mail_account_id = $1 and r.status in ('done', 'failed')",
  },
  {
    id: "notices", title: "New-mail notices", table: "inbound_events",
    what: "The messages your mail provider sends the app when an email arrives.", keeps: "A notice whose email is still being worked on stays.",
    from: "inbound_events r", at: "r.received_at",
    where: "r.mail_account_id = $1 and not exists (select 1 from jobs j where j.status in ('queued', 'running', 'dead') and j.payload->>'messageId' = r.message_id)",
  },
  {
    id: "api", title: "API request log", table: "api_request_log",
    what: "Which API key asked for what, and when.", keeps: "The keys themselves stay.",
    from: "api_request_log r", at: "r.created_at", where: "r.mail_account_id = $1",
  },
] satisfies Kind[] as Kind[];

export type RetentionKind = Pick<Kind, "id" | "title" | "what" | "keeps">;
export const RETENTION_KINDS: RetentionKind[] = KINDS.map(({ id, title, what, keeps }) => ({ id, title, what, keeps }));
/** Kinds whose records are emptied and not deleted: the emptied ones no longer count. */
const blanked = (kind: Kind) => (["decisions", "digests"].includes(kind.id) ? ` and r.subject is distinct from '${REMOVED_TEXT}'` : "");
const kindOf = (id: string) => KINDS.find((kind) => kind.id === id) ?? null;
export const isRetentionKind = (id: string) => kindOf(id) !== null;

export const retentionCutoff = (days: number, now = new Date()) => new Date(now.getTime() - days * 86_400_000);
const validDays = (days: number) => Number.isInteger(days) && days >= RETENTION_DAYS.min && days <= RETENTION_DAYS.max;

export type RetentionSetting = RetentionKind & { enabled: boolean; days: number; stored: number; oldest: Date | null };

export async function listRetention(db: Queryable, accountId: string): Promise<RetentionSetting[]> {
  const saved = await db.query("select kind, enabled, days from retention_settings where mail_account_id = $1", [accountId]);
  return Promise.all(KINDS.map(async (kind) => {
    const setting = saved.find((row) => row.kind === kind.id);
    const text = blanked(kind);
    const [held] = await db.query(`select count(*)::int as n, min(${kind.at}) as oldest from ${kind.from} where r.mail_account_id = $1${text}`, [accountId]);
    return { id: kind.id, title: kind.title, what: kind.what, keeps: kind.keeps, enabled: setting?.enabled ?? false, days: setting?.days ?? 365, stored: held!.n, oldest: held!.oldest };
  }));
}

export async function saveRetention(db: Queryable, accountId: string, input: { kind: string; enabled: boolean; days: number }): Promise<boolean> {
  if (!isRetentionKind(input.kind) || !validDays(input.days)) return false;
  await db.query(
    `insert into retention_settings (mail_account_id, kind, enabled, days) values ($1, $2, $3, $4)
     on conflict (mail_account_id, kind) do update set enabled = excluded.enabled, days = excluded.days, updated_at = now()`,
    [accountId, input.kind, input.enabled, input.days],
  );
  if (input.enabled) await ensureSecurityTick(db);
  return true;
}

export type RetentionPreview = { kind: string; days: number; cutoff: Date; count: number; /** Older than the limit but left alone because it is not finished or can still be undone. */ kept: number; oldest: Date | null; newest: Date | null };

export async function previewRetention(db: Queryable, accountId: string, id: string, days: number, now = new Date()): Promise<RetentionPreview | null> {
  const kind = kindOf(id);
  if (!kind || !validDays(days)) return null;
  const cutoff = retentionCutoff(days, now);
  const [row] = await db.query(`select count(*)::int as n, min(${kind.at}) as oldest, max(${kind.at}) as newest from ${kind.from} where ${kind.at} < $2 and ${kind.where}`, [accountId, cutoff]);
  const already = blanked(kind);
  const [all] = await db.query(`select count(*)::int as n from ${kind.from} where ${kind.at} < $2 and r.mail_account_id = $1${already}`, [accountId, cutoff]);
  return { kind: id, days, cutoff, count: row!.n, kept: all!.n - row!.n, oldest: row!.oldest, newest: row!.newest };
}

export type RetentionRun = { id: string; kind: string; days: number; cutoff: Date; trigger: "schedule" | "now"; status: string; expected: number | null; removed: number; error: string | null; createdAt: Date; finishedAt: Date | null };

export async function listRetentionRuns(db: Queryable, accountId: string, limit = 50): Promise<RetentionRun[]> {
  const rows = await db.query("select * from retention_runs where mail_account_id = $1 order by created_at desc, id limit $2", [accountId, limit]);
  return rows.map((row) => ({ id: row.id, kind: row.kind, days: row.days, cutoff: row.cutoff, trigger: row.trigger, status: row.status, expected: row.expected, removed: row.removed, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at }));
}

/** Start one removal, unless one of the same kind is under way. The cutoff is fixed now, so what goes is what was counted. */
export async function startRetentionRun(db: Db, accountId: string, input: { kind: string; days: number; cutoff?: Date; trigger: "schedule" | "now"; expected?: number }, now = new Date()): Promise<string | null> {
  if (!isRetentionKind(input.kind) || !validDays(input.days)) return null;
  const limit = retentionCutoff(input.days, now);
  const cutoff = input.cutoff && input.cutoff < limit ? input.cutoff : limit;
  const id = `ret_${randomUUID()}`;
  return db.tx(async (tx) => {
    const made = await tx.query("insert into retention_runs (id, mail_account_id, kind, days, cutoff, trigger, expected) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning id", [id, accountId, input.kind, input.days, cutoff, input.trigger, input.expected ?? null]);
    if (made.length === 0) return null;
    await enqueue(tx, { type: RETENTION_JOB, key: `${RETENTION_JOB}:${id}`, payload: { accountId, runId: id } });
    return id;
  });
}

/** Once a day per kind that is on, and only when something would go: an empty run is not worth a line in the history. */
export async function startDueRetention(db: Db, now = new Date()): Promise<number> {
  const due = await db.query(
    `select s.mail_account_id, s.kind, s.days from retention_settings s join mail_accounts a on a.id = s.mail_account_id
     where s.enabled and a.status <> 'closing'
       and not exists (select 1 from retention_runs r where r.mail_account_id = s.mail_account_id and r.kind = s.kind and r.trigger = 'schedule' and r.created_at > $1::timestamptz - interval '23 hours')`,
    [now],
  );
  let started = 0;
  for (const row of due) {
    const preview = await previewRetention(db, row.mail_account_id, row.kind, row.days, now);
    if (preview?.count && (await startRetentionRun(db, row.mail_account_id, { kind: row.kind, days: row.days, trigger: "schedule", expected: preview.count }, now))) started++;
  }
  return started;
}

/**
 * Remove a batch at a time, each in its own transaction, until nothing is
 * left. Safe to run again after an interruption: what is gone no longer
 * matches. A scheduled run stops when the setting was switched off or
 * lengthened in the meantime.
 */
export async function runRetention(db: Db, runId: string, alive: () => Promise<unknown> = async () => {}, batch = RETENTION_BATCH): Promise<void> {
  const [run] = await db.query("update retention_runs set status = 'running' where id = $1 and status in ('queued', 'running') returning *", [runId]);
  const kind = run && kindOf(run.kind);
  if (!run || !kind) return;
  for (;;) {
    const removed = await db.tx(async (tx) => {
      const [setting] = await tx.query("select enabled, days from retention_settings where mail_account_id = $1 and kind = $2 for share", [run.mail_account_id, run.kind]);
      const [account] = await tx.query("select status from mail_accounts where id = $1", [run.mail_account_id]);
      if (account?.status === "closing" || (run.trigger === "schedule" && (!setting?.enabled || setting.days > run.days))) return -1;
      const rows = await tx.query(`select r.id from ${kind.from} where ${kind.at} < $2 and ${kind.where} order by ${kind.at} limit $3 for update of r skip locked`, [run.mail_account_id, run.cutoff, batch]);
      if (rows.length === 0) return 0;
      const ids = rows.map((row) => row.id);
      for (const statement of kind.remove ?? [`delete from ${kind.table} where id = any($1)`]) await tx.query(statement, [ids]);
      await tx.query("update retention_runs set removed = removed + $2 where id = $1", [run.id, ids.length]);
      return ids.length;
    });
    if (removed <= 0) return void (await db.query("update retention_runs set status = $2, finished_at = now() where id = $1", [run.id, removed < 0 ? "stopped" : "done"]));
    await alive();
  }
}

export async function failRetention(db: Queryable, runId: string, error: string): Promise<void> {
  await db.query("update retention_runs set status = 'failed', error = $2, finished_at = now() where id = $1 and status in ('queued', 'running')", [runId, error.slice(0, 500)]);
}
