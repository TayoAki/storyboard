import { randomUUID } from "node:crypto";
import { may } from "@app/core";
import { currentActor, type Actor } from "../actor";
import type { Db, Queryable } from "../db";
import { recordTeamEvent } from "./events";
import type { TeamResult } from "./members";

/**
 * Internal comments on a conversation. They are read by the screens under
 * /team and by nothing else: this is the only file that reads their text, the
 * worker and the AI layer never import it, and the tests fail if they start to.
 */

export const COMMENT_MAX = 4000;
export const MAX_MENTIONS = 20;
export type TeamComment = {
  id: string; threadId: string; authorId: string | null; authorName: string; body: string; createdAt: string; editedAt: string | null; deleted: boolean;
  mentions: { userId: string; name: string }[];
};
const iso = (value: any): string | null => (value ? new Date(value).toISOString() : null);
const toComment = (row: any): TeamComment => ({
  id: row.id, threadId: row.thread_id, authorId: row.author_id, authorName: row.author_name, body: row.deleted_at ? "" : row.body,
  createdAt: iso(row.created_at)!, editedAt: iso(row.edited_at), deleted: row.deleted_at !== null, mentions: row.mentions ?? [],
});
const SELECT = `select c.*, (select coalesce(json_agg(json_build_object('userId', u.id, 'name', coalesce(nullif(trim(u.name), ''), u.email)) order by u.email), '[]'::json)
    from team_mentions m join users u on u.id = m.user_id where m.comment_id = c.id) as mentions from team_comments c`;

/** Oldest first. */
export async function listComments(db: Queryable, accountId: string, threadId: string): Promise<TeamComment[]> {
  return (await db.query(`${SELECT} where c.mail_account_id = $1 and c.thread_id = $2 order by c.created_at, c.id limit 500`, [accountId, threadId])).map(toComment);
}

function checkBody(body: string): string | null {
  if (!body.trim()) return "Write something first.";
  return body.length > COMMENT_MAX ? `A comment can have at most ${COMMENT_MAX} characters.` : null;
}
async function saveMentions(tx: Queryable, accountId: string, commentId: string, authorId: string, mentions: string[]): Promise<boolean> {
  const wanted = [...new Set(mentions)].filter((id) => id !== authorId).slice(0, MAX_MENTIONS);
  const members = await tx.query("select user_id from mailbox_members where mailbox_id = $1 and user_id = any($2)", [accountId, wanted]);
  if (members.length !== wanted.length) return false;
  await tx.query("delete from team_mentions where comment_id = $1 and user_id <> all($2)", [commentId, wanted]);
  await tx.query("insert into team_mentions (comment_id, user_id) select $1, unnest($2::text[]) on conflict do nothing", [commentId, wanted]);
  return true;
}
class NotAMember extends Error {}
const NOT_A_MEMBER = { ok: false, code: "invalid", error: "You can only mention people in this team." } as const;
const orNotAMember = (error: unknown) => {
  if (error instanceof NotAMember) return NOT_A_MEMBER;
  throw error;
};

export async function addComment(db: Db, actor: Actor, input: { threadId: string; body: string; mentions?: string[] }): Promise<TeamResult<{ id: string }>> {
  const problem = checkBody(input.body);
  if (problem) return { ok: false, code: "invalid", error: problem };
  return db.tx(async (tx) => {
    const id = `tc_${randomUUID()}`;
    await tx.query("insert into team_comments (id, mail_account_id, thread_id, author_id, author_name, body) values ($1, $2, $3, $4, $5, $6)", [id, actor.accountId, input.threadId, actor.userId, actor.name, input.body.trim()]);
    if (!(await saveMentions(tx, actor.accountId, id, actor.userId, input.mentions ?? []))) throw new NotAMember();
    await tx.query("update team_conversations set updated_at = now() where mail_account_id = $1 and thread_id = $2", [actor.accountId, input.threadId]);
    await recordTeamEvent(tx, { accountId: actor.accountId, threadId: input.threadId, kind: "commented", actor });
    return { ok: true as const, id };
  }).catch(orNotAMember);
}

const GONE = { ok: false, code: "not_found", error: "That comment was not found." } as const;

/** Only the author changes the words. */
export async function editComment(db: Db, actor: Actor, id: string, input: { body: string; mentions?: string[] }): Promise<TeamResult> {
  const problem = checkBody(input.body);
  if (problem) return { ok: false, code: "invalid", error: problem };
  return db.tx(async (tx) => {
    const [row] = await tx.query("select thread_id, author_id from team_comments where id = $1 and mail_account_id = $2 and deleted_at is null for update", [id, actor.accountId]);
    if (!row) return GONE;
    if (row.author_id !== actor.userId) return { ok: false as const, code: "not_allowed" as const, error: "Only the person who wrote a comment can change it." };
    await tx.query("update team_comments set body = $2, edited_at = now() where id = $1", [id, input.body.trim()]);
    if (input.mentions && !(await saveMentions(tx, actor.accountId, id, actor.userId, input.mentions))) throw new NotAMember();
    await recordTeamEvent(tx, { accountId: actor.accountId, threadId: row.thread_id, kind: "comment_edited", actor });
    return { ok: true as const };
  }).catch(orNotAMember);
}

/** The author, or an admin. The words are removed for good; that there was a comment stays visible. */
export async function deleteComment(db: Db, actor: Actor, id: string): Promise<TeamResult> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select thread_id, author_id from team_comments where id = $1 and mail_account_id = $2 and deleted_at is null for update", [id, actor.accountId]);
    if (!row) return GONE;
    if (row.author_id !== actor.userId && !may(actor, "team")) return { ok: false as const, code: "not_allowed" as const, error: "Only the person who wrote a comment, or an admin, can delete it." };
    await tx.query("update team_comments set body = '', deleted_at = now() where id = $1", [id]);
    await tx.query("delete from team_mentions where comment_id = $1", [id]);
    await recordTeamEvent(tx, { accountId: actor.accountId, threadId: row.thread_id, kind: "comment_deleted", actor });
    return { ok: true as const };
  });
}

export type Mention = { commentId: string; threadId: string; subject: string; authorName: string; body: string; at: string; seen: boolean };
/** Comments that mention a person, newest first. */
export async function listMentions(db: Queryable, accountId: string, userId: string, options: { unseenOnly?: boolean; limit?: number } = {}): Promise<Mention[]> {
  const rows = await db.query(
    `select c.id, c.thread_id, c.author_name, c.body, c.created_at, m.seen_at, coalesce(t.subject, '') as subject from team_mentions m join team_comments c on c.id = m.comment_id
       left join team_conversations t on t.mail_account_id = c.mail_account_id and t.thread_id = c.thread_id
     where m.user_id = $2 and c.mail_account_id = $1 and c.deleted_at is null and (not $3 or m.seen_at is null) order by c.created_at desc, c.id limit $4`,
    [accountId, userId, options.unseenOnly ?? false, options.limit ?? 100],
  );
  return rows.map((row) => ({ commentId: row.id, threadId: row.thread_id, subject: row.subject, authorName: row.author_name, body: row.body, at: iso(row.created_at)!, seen: row.seen_at !== null }));
}
export async function countUnseenMentions(db: Queryable, accountId: string, userId: string | null | undefined = currentActor()?.userId): Promise<number> {
  if (!userId) return 0;
  const [row] = await db.query<{ n: number }>("select count(*)::int as n from team_mentions m join team_comments c on c.id = m.comment_id where m.user_id = $2 and c.mail_account_id = $1 and m.seen_at is null and c.deleted_at is null", [accountId, userId]);
  return row!.n;
}
/** Mark a person's own mentions as read: one conversation's, or all of them. */
export async function seeMentions(db: Queryable, accountId: string, userId: string, threadId?: string): Promise<number> {
  return (await db.query(
    `update team_mentions m set seen_at = now() from team_comments c where c.id = m.comment_id and c.mail_account_id = $1 and m.user_id = $2 and m.seen_at is null and ($3::text is null or c.thread_id = $3) returning 1`,
    [accountId, userId, threadId ?? null],
  )).length;
}
