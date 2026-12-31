import type { MailReader } from "@app/mail";
import { currentActor } from "../actor";
import type { Db, Queryable } from "../db";
import { mailReaderFor } from "../mail-reader";
import type { MailAccount } from "../repo";
import { recordTeamEvent } from "./events";
import { canTakeWork, type TeamResult } from "./members";

/**
 * Who is dealing with a conversation, and how far they are. A row exists once
 * the team has done something with the conversation; every other conversation
 * in the mailbox is simply unassigned. Nothing here changes the mailbox.
 */

export const CONVERSATION_STATUSES = ["open", "waiting", "done"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];
export type TeamConversation = {
  threadId: string; subject: string; who: string; status: ConversationStatus; statusAt: string;
  assigneeId: string | null; assigneeName: string | null; assignedAt: string | null; comments: number; updatedAt: string;
};

const iso = (value: any): string | null => (value ? new Date(value).toISOString() : null);
const SELECT = `select c.*, coalesce(nullif(trim(u.name), ''), u.email) as assignee_name,
    (select count(*)::int from team_comments t where t.mail_account_id = c.mail_account_id and t.thread_id = c.thread_id and t.deleted_at is null) as comments
  from team_conversations c left join users u on u.id = c.assignee_id`;
const toConversation = (row: any): TeamConversation => ({
  threadId: row.thread_id, subject: row.subject, who: row.who, status: row.status, statusAt: iso(row.status_at)!, assigneeId: row.assignee_id,
  assigneeName: row.assignee_name, assignedAt: iso(row.assigned_at), comments: row.comments, updatedAt: iso(row.updated_at)!,
});

export async function getTeamConversation(db: Queryable, accountId: string, threadId: string): Promise<TeamConversation | null> {
  const [row] = await db.query(`${SELECT} where c.mail_account_id = $1 and c.thread_id = $2`, [accountId, threadId]);
  return row ? toConversation(row) : null;
}

export type ConversationFilter = { status?: ConversationStatus | "active"; /** A person's id, or "none" for nobody. */ assignee?: string; limit?: number; offset?: number };
export async function listTeamConversations(db: Queryable, accountId: string, filter: ConversationFilter = {}): Promise<{ items: TeamConversation[]; total: number }> {
  const where = `c.mail_account_id = $1 and ($2::text is null or c.status = $2 or ($2 = 'active' and c.status <> 'done'))
    and ($3::text is null or c.assignee_id = $3 or ($3 = 'none' and c.assignee_id is null))`;
  const values = [accountId, filter.status ?? null, filter.assignee ?? null];
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from team_conversations c where ${where}`, values);
  const rows = await db.query(`${SELECT} where ${where} order by (c.status = 'done'), c.status_at desc, c.thread_id limit $4 offset $5`, [...values, Math.max(1, Math.min(200, filter.limit ?? 50)), Math.max(0, filter.offset ?? 0)]);
  return { items: rows.map(toConversation), total: count!.n };
}

/** Make sure the conversation is in this mailbox and has a row. False when the mailbox has no such conversation. */
export async function ensureConversation(db: Queryable, account: MailAccount, threadId: string, reader?: MailReader): Promise<boolean> {
  if ((await db.query("select 1 from team_conversations where mail_account_id = $1 and thread_id = $2", [account.id, threadId])).length) return true;
  let thread;
  try {
    thread = await (reader ?? mailReaderFor(db, account)).getThread(threadId);
  } catch {
    return false;
  }
  const other = thread.messages.find((message) => !message.isOutbound)?.from ?? null;
  const who = other ? (other.name?.trim() || other.email) : (thread.messages[0]?.to[0] ?? "");
  await db.query(
    "insert into team_conversations (mail_account_id, thread_id, subject, who) values ($1, $2, $3, $4) on conflict do nothing",
    [account.id, threadId, thread.subject.slice(0, 300), who.slice(0, 200)],
  );
  return true;
}

/** `assigneeId`: a person, null for nobody, undefined to leave it. The conversation must have a row (`ensureConversation`). */
export async function changeConversation(db: Db, accountId: string, threadId: string, change: { assigneeId?: string | null; status?: ConversationStatus }): Promise<TeamResult> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select assignee_id, status from team_conversations where mail_account_id = $1 and thread_id = $2 for update", [accountId, threadId]);
    if (!row) return { ok: false as const, code: "not_found" as const, error: "That conversation was not found." };
    if (change.assigneeId) {
      const [member] = await tx.query("select role from mailbox_members where mailbox_id = $1 and user_id = $2 for share", [accountId, change.assigneeId]);
      if (!member || !canTakeWork(new Map([[change.assigneeId, member.role]]), change.assigneeId)) return { ok: false as const, code: "invalid" as const, error: "Choose someone in the team who can work on mail." };
    }
    if (change.assigneeId !== undefined && change.assigneeId !== row.assignee_id) {
      await tx.query("update team_conversations set assignee_id = $3, assigned_at = case when $3::text is null then null else now() end, updated_at = now() where mail_account_id = $1 and thread_id = $2", [accountId, threadId, change.assigneeId]);
      await recordTeamEvent(tx, { accountId, threadId, kind: change.assigneeId ? "assigned" : "unassigned", subjectId: change.assigneeId ?? row.assignee_id });
    }
    if (change.status && change.status !== row.status) {
      await tx.query("update team_conversations set status = $3, status_at = now(), updated_at = now() where mail_account_id = $1 and thread_id = $2", [accountId, threadId, change.status]);
      await recordTeamEvent(tx, { accountId, threadId, kind: "status_changed", detail: { from: row.status, to: change.status } });
    }
    return { ok: true as const };
  });
}

/**
 * New mail moves a conversation the team already works on: an answer from the
 * other side opens it again, a reply from the mailbox sets it to waiting. The
 * worker calls this for every message; an older message, or one seen before,
 * changes nothing because the status was set after it arrived.
 */
export async function followNewMail(db: Db, input: { accountId: string; threadId: string; outbound: boolean; at: Date }): Promise<boolean> {
  return db.tx(async (tx) => {
    const to: ConversationStatus = input.outbound ? "waiting" : "open";
    const from = input.outbound ? ["open"] : ["waiting", "done"];
    const [row] = await tx.query("select status from team_conversations where mail_account_id = $1 and thread_id = $2 and status = any($3) and status_at < $4 for update", [input.accountId, input.threadId, from, input.at]);
    if (!row) return false;
    await tx.query("update team_conversations set status = $3, status_at = $4, updated_at = now() where mail_account_id = $1 and thread_id = $2", [input.accountId, input.threadId, to, input.at]);
    await recordTeamEvent(tx, { accountId: input.accountId, threadId: input.threadId, kind: "status_changed", detail: { from: row.status, to, because: input.outbound ? "reply_sent" : "new_mail" }, actor: null });
    return true;
  });
}

// ---- who is here right now ---------------------------------------------------

export const PRESENCE_SECONDS = 45;
export type Presence = { userId: string; name: string; doing: "reading" | "replying"; at: string };

/** Say what the caller is doing in a conversation (null: they left it) and learn who else is there. */
export async function pingPresence(db: Queryable, accountId: string, threadId: string, userId: string, doing: "reading" | "replying" | null): Promise<Presence[]> {
  if (doing) {
    await db.query(
      `insert into team_presence (mail_account_id, thread_id, user_id, doing) values ($1, $2, $3, $4)
       on conflict (mail_account_id, thread_id, user_id) do update set doing = excluded.doing, at = now()`,
      [accountId, threadId, userId, doing],
    );
    await db.query("delete from team_presence where mail_account_id = $1 and at < now() - interval '1 day'", [accountId]);
  } else await db.query("delete from team_presence where mail_account_id = $1 and thread_id = $2 and user_id = $3", [accountId, threadId, userId]);
  return whoIsHere(db, accountId, threadId, userId);
}
/** Everyone else in the conversation. Only people who are still in the team. */
export async function whoIsHere(db: Queryable, accountId: string, threadId: string, exceptUserId = currentActor()?.userId ?? ""): Promise<Presence[]> {
  const rows = await db.query(
    `select p.user_id, coalesce(nullif(trim(u.name), ''), u.email) as name, p.doing, p.at from team_presence p join users u on u.id = p.user_id
       join mailbox_members m on m.user_id = p.user_id and m.mailbox_id = p.mail_account_id
     where p.mail_account_id = $1 and p.thread_id = $2 and p.user_id <> $3 and p.at > now() - make_interval(secs => $4) order by (p.doing = 'replying') desc, p.at desc`,
    [accountId, threadId, exceptUserId, PRESENCE_SECONDS],
  );
  return rows.map((row) => ({ userId: row.user_id, name: row.name, doing: row.doing, at: iso(row.at)! }));
}
