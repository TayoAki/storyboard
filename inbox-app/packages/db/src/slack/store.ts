import { randomInt, randomUUID } from "node:crypto";
import type { Db, Queryable } from "../db";
import { memberAccess } from "../mailboxes";
import { decryptSecret, encryptSecret, fingerprint, randomSecret } from "../notify/secrets";
import type { MailAccount } from "../repo";
import type { SlackInstall } from "./client";

/** Workspaces with the bot, who in them is who here, and the cards waiting under its answers. */
type Who = { userId: string; mailboxId: string };
export const SLACK_CODE_MINUTES = 15;
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

async function keep(db: Queryable, kind: "install" | "link", secret: string, who: Who): Promise<Date> {
  const expiresAt = new Date(Date.now() + SLACK_CODE_MINUTES * 60_000);
  await db.query("delete from slack_codes where expires_at < now() or (user_id = $1 and kind = $2)", [who.userId, kind]);
  await db.query("insert into slack_codes (code_hash, kind, user_id, mail_account_id, expires_at) values ($1, $2, $3, $4, $5)", [fingerprint(secret), kind, who.userId, who.mailboxId, expiresAt]);
  return expiresAt;
}
/** What travels to Slack and back with the browser. It works once, and only for the person it was made for. */
export async function startSlackInstall(db: Db, who: Who): Promise<string> {
  const state = randomSecret();
  await db.tx((tx) => keep(tx, "install", state, who));
  return state;
}
/** A code to send to the bot. Shown once. */
export async function newSlackCode(db: Db, who: Who): Promise<{ code: string; expiresAt: Date }> {
  const code = Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  return { code, expiresAt: await db.tx((tx) => keep(tx, "link", code, who)) };
}
async function claimCode(db: Queryable, kind: "install" | "link", secret: string, userId?: string): Promise<Who | null> {
  const [row] = await db.query<Who>(
    `delete from slack_codes where code_hash = $1 and kind = $2 and expires_at > now() and ($3::text is null or user_id = $3) returning user_id as "userId", mail_account_id as "mailboxId"`, [fingerprint(secret), kind, userId ?? null]);
  return row ?? null;
}
export const claimSlackInstall = (db: Queryable, state: string, userId: string) => claimCode(db, "install", state, userId);

/** One person here is one person there, and the other way round: who was linked under another Slack account of theirs is moved. No step leaves the workspace without anybody, or its access would go. */
async function link(tx: Queryable, teamId: string, slackUserId: string, who: Who): Promise<void> {
  const there = "select 1 from slack_people o where o.team_id = $1 and o.slack_user_id = $2";
  await tx.query(`delete from slack_people where team_id = $1 and user_id = $3 and slack_user_id <> $2 and exists (${there})`, [teamId, slackUserId, who.userId]);
  await tx.query("update slack_people set slack_user_id = $2 where team_id = $1 and user_id = $3 and slack_user_id <> $2", [teamId, slackUserId, who.userId]);
  await tx.query(
    `insert into slack_people (team_id, slack_user_id, user_id, mail_account_id) values ($1, $2, $3, $4)
     on conflict (team_id, slack_user_id) do update set user_id = excluded.user_id, mail_account_id = excluded.mail_account_id, created_at = now()`, [teamId, slackUserId, who.userId, who.mailboxId]);
}
export async function saveSlackInstall(db: Db, install: SlackInstall, who: Who): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query(
      `insert into slack_workspaces (team_id, name, bot_user_id, token_enc, added_by) values ($1, $2, $3, $4, $5)
       on conflict (team_id) do update set name = excluded.name, bot_user_id = excluded.bot_user_id, token_enc = excluded.token_enc`,
      [install.teamId, install.teamName, install.botUserId, encryptSecret(install.token, `slack:${install.teamId}`), who.userId]);
    await link(tx, install.teamId, install.slackUserId, who);
  });
}
/** The bot got a message that may be a code. False when it is none, or is over. */
export const linkSlackPerson = (db: Db, teamId: string, slackUserId: string, text: string): Promise<boolean> => db.tx(async (tx) => {
  const code = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 10) return false;
  const who = await claimCode(tx, "link", code);
  if (!who) return false;
  await link(tx, teamId, slackUserId, who);
  return true;
});

/** Who this is here, and the mailbox they talk about. Null when they are not linked, left that mailbox, or are closing their account. */
export async function slackPerson(db: Queryable, teamId: string, slackUserId: string) {
  const [row] = await db.query<Who & { account: MailAccount }>(
    `select p.user_id as "userId", p.mail_account_id as "mailboxId", to_jsonb(a) - 'created_at' as account from slack_people p join mail_accounts a on a.id = p.mail_account_id
     where p.team_id = $1 and p.slack_user_id = $2 and not exists (select 1 from account_closures c where c.user_id = p.user_id)`, [teamId, slackUserId]);
  const actor = row ? await memberAccess(db, row.userId, row.mailboxId) : null;
  return row && actor ? { account: row.account, actor } : null;
}
export async function slackBot(db: Queryable, teamId: string): Promise<{ token: string; botUserId: string } | null> {
  const [row] = await db.query("select token_enc, bot_user_id from slack_workspaces where team_id = $1", [teamId]);
  return row ? { token: decryptSecret(row.token_enc, `slack:${teamId}`), botUserId: row.bot_user_id } : null;
}
export type SlackLink = { teamId: string; name: string; mailboxId: string; mailbox: string; since: Date };
export const mySlack = (db: Queryable, userId: string): Promise<SlackLink[]> => db.query<SlackLink>(
  `select w.team_id as "teamId", w.name, a.id as "mailboxId", a.email as mailbox, p.created_at as since from slack_people p join slack_workspaces w on w.team_id = p.team_id join mail_accounts a on a.id = p.mail_account_id where p.user_id = $1 order by w.name, w.team_id`, [userId]);
export const useSlackMailbox = async (db: Queryable, teamId: string, who: Who): Promise<boolean> =>
  (await db.query("update slack_people set mail_account_id = $3 where team_id = $1 and user_id = $2 returning 1", [teamId, who.userId, who.mailboxId])).length > 0;
/** Unlink this person. Gives the bot's access when they were the last, so that it can be given back to Slack. */
export const leaveSlack = (db: Db, teamId: string, userId: string): Promise<{ ok: boolean; token: string | null }> => db.tx(async (tx) => {
  const bot = await slackBot(tx, teamId).catch(() => null);
  const gone = await tx.query("delete from slack_people where team_id = $1 and user_id = $2 returning 1", [teamId, userId]);
  const left = await tx.query("select 1 from slack_workspaces where team_id = $1", [teamId]);
  return { ok: gone.length > 0, token: gone.length && !left.length ? (bot?.token ?? null) : null };
});
/** The app was removed in Slack: the access is worth nothing any more. */
export const forgetSlackWorkspace = async (db: Queryable, teamId: string): Promise<void> => void (await db.query("delete from slack_workspaces where team_id = $1", [teamId]));

/** True the first time an event is seen. */
export async function newSlackEvent(db: Queryable, id: string): Promise<boolean> {
  await db.query("delete from slack_events where received_at < now() - interval '1 day'");
  return (await db.query("insert into slack_events (id) values ($1) on conflict do nothing returning 1", [id])).length > 0;
}
export const newSlackCardId = () => `sc_${randomUUID()}`;
export async function saveSlackCard(db: Queryable, input: Who & { id: string; chatId: string; card: unknown }): Promise<void> {
  await db.query("delete from slack_cards where user_id = $1 and created_at < now() - interval '14 days'", [input.userId]);
  await db.query("insert into slack_cards (id, user_id, mail_account_id, chat_id, card) values ($1, $2, $3, $4, $5)", [input.id, input.userId, input.mailboxId, input.chatId, JSON.stringify(input.card)]);
}
/** Take a card for one press. Null when it is somebody else's, of another mailbox, a day old, or was pressed already. */
export async function takeSlackCard(db: Queryable, id: string, who: Who, status: "pressed" | "declined"): Promise<{ card: unknown; chatId: string } | null> {
  const [row] = await db.query(
    "update slack_cards set status = $4 where id = $1 and user_id = $2 and mail_account_id = $3 and status = 'open' and created_at > now() - interval '1 day' returning card, chat_id", [id, who.userId, who.mailboxId, status]);
  return row ? { card: row.card, chatId: row.chat_id } : null;
}
/** A press that did not work may be tried again. */
export const reopenSlackCard = (db: Queryable, id: string) => db.query("update slack_cards set status = 'open' where id = $1 and status = 'pressed'", [id]);
