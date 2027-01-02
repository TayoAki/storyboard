import { randomUUID } from "node:crypto";
import type { Actor } from "../actor";
import type { Queryable } from "../db";
import type { MailAccount } from "../repo";
import { memberAccess } from "../mailboxes";
import { channelRow, channelSecrets } from "./channels";

/** Somebody talking to the assistant through the Telegram bot of a channel. */

/** After this long without a word, a new conversation starts. */
export const TALK_HOURS = 6;

export type TelegramPerson = { account: MailAccount; actor: Actor; token: string };
/** Who the linked chat belongs to. Null for any other chat, for somebody who left the mailbox, and while their account is being closed. */
export async function telegramPerson(db: Queryable, channelId: string, chatId: string): Promise<TelegramPerson | null> {
  const [row] = await db.query<{ userId: string; account: MailAccount }>(
    `select c.linked_user_id as "userId", to_jsonb(a) - 'created_at' as account from notify_channels c join mail_accounts a on a.id = c.mail_account_id
     where c.id = $1 and c.chat_id = $2 and c.kind = 'telegram' and c.status <> 'removing' and not exists (select 1 from account_closures l where l.user_id = c.linked_user_id)`, [channelId, chatId]);
  const actor = row?.userId ? await memberAccess(db, row.userId, row.account.id) : null;
  const channel = actor ? await channelRow(db, channelId) : null;
  return row && actor && channel ? { account: row.account, actor, token: channelSecrets(channel).botToken } : null;
}

/** The conversation that is going on, or a new one. */
export async function currentTalk(db: Queryable, channelId: string): Promise<string> {
  const [row] = await db.query<{ talk_chat: string }>(
    `update notify_channels set talk_chat = case when talk_at > now() - make_interval(hours => $3) then coalesce(talk_chat, $2) else $2 end, talk_at = now() where id = $1 returning talk_chat`,
    [channelId, `telegram_${randomUUID()}`, TALK_HOURS]);
  return row!.talk_chat;
}
export const endTalk = (db: Queryable, channelId: string) => db.query("update notify_channels set talk_chat = null, talk_at = null where id = $1", [channelId]);
