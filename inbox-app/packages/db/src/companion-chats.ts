import type { Queryable } from "./db";

/** A person's chats with the assistant. Every query names the person: a mailbox is shared, a chat is not. */
export type ChatRow = { id: string; title: string; updatedAt: Date };
type Whose = { accountId: string; userId: string };
export const MAX_CHATS = 200;

export const listChats = (db: Queryable, { accountId, userId }: Whose): Promise<ChatRow[]> =>
  db.query<ChatRow>(`select id, title, updated_at as "updatedAt" from assistant_chats where mail_account_id = $1 and user_id = $2 order by updated_at desc limit ${MAX_CHATS}`, [accountId, userId]);
export async function readChat(db: Queryable, { accountId, userId }: Whose, id: string): Promise<(ChatRow & { messages: unknown[] }) | null> {
  const [row] = await db.query<ChatRow & { messages: unknown[] }>(`select id, title, updated_at as "updatedAt", messages from assistant_chats where id = $3 and mail_account_id = $1 and user_id = $2`, [accountId, userId, id]);
  return row ?? null;
}
/** Keep a chat as it stands. False when the id is somebody else's. The oldest go when there are too many. */
export async function saveChat(db: Queryable, { accountId, userId }: Whose, chat: { id: string; title: string; messages: unknown[] }): Promise<boolean> {
  const rows = await db.query(
    `insert into assistant_chats (id, mail_account_id, user_id, title, messages) values ($3,$1,$2,$4,$5)
     on conflict (id) do update set messages = excluded.messages, updated_at = now() where assistant_chats.mail_account_id = $1 and assistant_chats.user_id = $2 returning id`,
    [accountId, userId, chat.id, chat.title, JSON.stringify(chat.messages)]);
  if (!rows.length) return false;
  await db.query(`delete from assistant_chats where id in (select id from assistant_chats where mail_account_id = $1 and user_id = $2 order by updated_at desc offset ${MAX_CHATS})`, [accountId, userId]);
  return true;
}
export const deleteChat = async (db: Queryable, { accountId, userId }: Whose, id: string): Promise<boolean> =>
  (await db.query("delete from assistant_chats where id = $3 and mail_account_id = $1 and user_id = $2 returning id", [accountId, userId, id])).length > 0;
