import { randomUUID } from "node:crypto";
import type { Queryable } from "../db";
import { enqueue } from "../queue";

/** What is waiting to be sent, and what was. Sending itself is apps/worker/src/features/notify.ts. */

export type NotificationKind = "rule" | "review" | "reminder" | "test";
export type NotificationStatus = "queued" | "sending" | "sent" | "failed" | "unknown" | "cancelled";
/** Never the text of an email. `path` is the page in this app to open. */
export type NotificationContent = { title: string; from?: string; subject?: string; why?: string; path?: string; /** Reminders: the conversation, checked again before sending. */ threadRowId?: string };

const FLUSH = "notify-flush";
/** Ask the worker to look at a channel, now or at a time. Asking twice for the same time is one job. */
export async function requestFlush(db: Queryable, accountId: string, channelId: string, at?: Date): Promise<void> {
  const ask = (key: string) => enqueue(db, { type: FLUSH, key: `${FLUSH}:${channelId}:${key}`, payload: { accountId, channelId }, runAt: at });
  if (!at) return void (await ask(randomUUID()));
  const key = `at:${Math.ceil(at.getTime() / 1000)}`;
  if (await ask(key)) return;
  // A job for that time exists. If it has already run (someone retried it early), it will not run again.
  const [job] = await db.query<{ status: string }>("select status from jobs where key = $1", [`${FLUSH}:${channelId}:${key}`]);
  if (job?.status !== "queued") await ask(`${key}:${randomUUID()}`);
}

export type NewNotification = {
  accountId: string; channelId: string; kind: NotificationKind;
  /** One notification per channel and key, for good. This is what makes a retried action harmless. */
  dedupeKey: string;
  content: NotificationContent;
  actionId?: string | null;
  sendAfter?: Date;
  bundled?: boolean;
};

/** Add one to the queue. Returns false when it is already there (whatever became of it). */
export async function queueNotification(db: Queryable, input: NewNotification): Promise<boolean> {
  const rows = await db.query(
    `insert into notifications (id, mail_account_id, channel_id, kind, dedupe_key, content, action_id, send_after, bundled)
     values ($1,$2,$3,$4,$5,$6,$7,coalesce($8, now()),$9) on conflict (channel_id, dedupe_key) do nothing returning id`,
    [`nt_${randomUUID()}`, input.accountId, input.channelId, input.kind, input.dedupeKey, JSON.stringify(input.content), input.actionId ?? null, input.sendAfter ?? null, input.bundled ?? false],
  );
  // Even when it was there already: an earlier attempt may have stopped before asking for delivery.
  await requestFlush(db, input.accountId, input.channelId, input.sendAfter);
  return rows.length > 0;
}

/** Queue a test. It goes out at once, whatever the quiet hours, the limit or a pause say. One at a time. */
export async function queueTest(db: Queryable, accountId: string, channelId: string): Promise<boolean> {
  const waiting = await db.query("select 1 from notifications where channel_id = $1 and kind = 'test' and status in ('queued', 'sending')", [channelId]);
  if (waiting.length > 0) return false;
  return queueNotification(db, {
    accountId, channelId, kind: "test", dedupeKey: `test:${randomUUID()}`,
    content: { title: "Test message", subject: "Notifications work", why: "You pressed “Send a test”", path: "/channels" },
  });
}

export type HistoryItem = {
  id: string; channelId: string; channelName: string; channelKind: string; kind: NotificationKind; content: NotificationContent; status: NotificationStatus;
  holdReason: string | null; error: string | null; sendAfter: Date; createdAt: Date; finishedAt: Date | null;
  /** How many notifications the message carried. */
  messageItems: number | null;
};

/** Newest first. With `channelId`, one channel's. */
export async function listNotifications(db: Queryable, accountId: string, opts: { channelId?: string; status?: NotificationStatus; limit?: number; offset?: number } = {}): Promise<{ items: HistoryItem[]; total: number }> {
  const where = "n.mail_account_id = $1 and ($2::text is null or n.channel_id = $2) and ($3::text is null or n.status = $3)";
  const args = [accountId, opts.channelId ?? null, opts.status ?? null];
  const rows = await db.query(
    `select n.*, c.name as channel_name, c.kind as channel_kind, m.items as message_items
     from notifications n join notify_channels c on c.id = n.channel_id left join notify_messages m on m.id = n.message_id
     where ${where} order by n.created_at desc, n.id limit $4 offset $5`,
    [...args, Math.min(100, opts.limit ?? 25), opts.offset ?? 0],
  );
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from notifications n where ${where}`, args);
  return {
    total: count?.n ?? 0,
    items: rows.map((row) => ({
      id: row.id, channelId: row.channel_id, channelName: row.channel_name, channelKind: row.channel_kind, kind: row.kind, content: row.content, status: row.status,
      holdReason: row.hold_reason, error: row.error, sendAfter: row.send_after, createdAt: row.created_at, finishedAt: row.finished_at, messageItems: row.message_items,
    })),
  };
}

export type DeliveryLogItem = { id: string; kind: "single" | "bundle" | "test"; items: number; status: string; error: string | null; createdAt: Date; finishedAt: Date | null; subjects: string[] };
/** Every request made for one channel, newest first. */
export async function listDeliveries(db: Queryable, accountId: string, channelId: string, limit = 30): Promise<DeliveryLogItem[]> {
  const rows = await db.query(
    `select m.*, coalesce((select json_agg(s.subject) from (select coalesce(n.content->>'subject', n.content->>'title') as subject from notifications n where n.message_id = m.id order by n.created_at limit 4) s), '[]'::json) as subjects
     from notify_messages m where m.channel_id = $1 and m.mail_account_id = $2 order by m.created_at desc, m.id limit $3`,
    [channelId, accountId, limit],
  );
  return rows.map((row) => ({ id: row.id, kind: row.kind, items: row.items, status: row.status, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at, subjects: row.subjects }));
}

/** Drop one that is still waiting. */
export async function cancelNotification(db: Queryable, accountId: string, id: string): Promise<boolean> {
  const rows = await db.query(
    "update notifications set status = 'cancelled', hold_reason = 'You cancelled it', finished_at = now() where id = $1 and mail_account_id = $2 and status = 'queued' returning id",
    [id, accountId],
  );
  return rows.length > 0;
}
