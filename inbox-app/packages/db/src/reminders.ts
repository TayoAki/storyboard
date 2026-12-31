import type { Queryable } from "./db";
import { ensureTick } from "./notify/settings";
import { queueNotification } from "./notify/outbox";
import type { ReplyState } from "./reply-logic";
import type { ReplyThread } from "./replies";
import { recordReplyEvent } from "./reply-history";

/** Reminders: a conversation that has waited too long goes to the top of its list, and can be sent to a channel. */
export type ReminderSettings = { enabled: boolean; needsReplyDays: number; waitingDays: number; channelId: string | null };
export const DEFAULT_REMINDERS: ReminderSettings = { enabled: false, needsReplyDays: 2, waitingDays: 5, channelId: null };
const DAY = 86_400_000;

export async function getReminderSettings(db: Queryable, accountId: string): Promise<ReminderSettings> {
  const [row] = await db.query("select * from reminder_settings where mail_account_id = $1", [accountId]);
  return row ? { enabled: row.enabled, needsReplyDays: row.needs_reply_days, waitingDays: row.waiting_days, channelId: row.channel_id } : DEFAULT_REMINDERS;
}

export async function saveReminderSettings(db: Queryable, accountId: string, next: ReminderSettings): Promise<{ ok: true } | { ok: false; field: string; error: string }> {
  for (const field of ["needsReplyDays", "waitingDays"] as const) {
    if (!Number.isInteger(next[field]) || next[field] < 1 || next[field] > 60) return { ok: false, field, error: "Enter a whole number from 1 to 60." };
  }
  if (next.channelId) {
    const [channel] = await db.query("select 1 from notify_channels where id = $1 and mail_account_id = $2 and status <> 'removing'", [next.channelId, accountId]);
    if (!channel) return { ok: false, field: "channelId", error: "That channel was not found." };
  }
  await db.query(
    `insert into reminder_settings (mail_account_id, enabled, needs_reply_days, waiting_days, channel_id) values ($1,$2,$3,$4,$5)
     on conflict (mail_account_id) do update set enabled = excluded.enabled, needs_reply_days = excluded.needs_reply_days,
       waiting_days = excluded.waiting_days, channel_id = excluded.channel_id, updated_at = now()`,
    [accountId, next.enabled, next.needsReplyDays, next.waitingDays, next.channelId],
  );
  await ensureTick(db, accountId);
  return { ok: true };
}

/** When a conversation becomes due. Null when it never does: reminders are off, or it is finished. A snooze puts it off. */
export function dueAt(thread: { state: ReplyState; since: Date; snoozedUntil: Date | null }, settings: ReminderSettings): Date | null {
  if (!settings.enabled || thread.state === "closed") return null;
  const days = thread.state === "waiting" ? settings.waitingDays : settings.needsReplyDays;
  return new Date(Math.max(thread.since.getTime() + days * DAY, thread.snoozedUntil?.getTime() ?? 0));
}

/**
 * Tell the chosen channel about conversations that have become due: once per
 * wait, and once more after a snooze ends. Several at a time arrive as one message.
 * Pass a transaction, so that they are all there before delivery starts.
 */
export async function queueReminders(tx: Queryable, accountId: string, now = new Date()): Promise<number> {
  const settings = await getReminderSettings(tx, accountId);
  if (!settings.enabled || !settings.channelId) return 0;
  const threads = await tx.query<ReplyThread>(
    `select * from reply_threads where mail_account_id = $1 and state <> 'closed' and (snoozed_until is null or snoozed_until <= $2)
       and since <= $2::timestamptz - make_interval(days => case when state = 'waiting' then $3::int else $4::int end) order by since limit 200`,
    [accountId, now, settings.waitingDays, settings.needsReplyDays],
  );
  let queued = 0;
  for (const thread of threads) {
    const days = Math.floor((now.getTime() - thread.since.getTime()) / DAY);
    const waited = `${days} day${days === 1 ? "" : "s"}`;
    const added = await queueNotification(tx, {
      accountId, channelId: settings.channelId, kind: "reminder", bundled: true,
      dedupeKey: `reminder:${thread.id}:${thread.since.getTime()}:${thread.snoozed_until?.getTime() ?? 0}`,
      content: {
        title: thread.state === "waiting" ? "Still waiting for an answer" : "Still needs your reply", from: thread.contact_email, subject: thread.subject,
        why: thread.state === "waiting" ? `You wrote ${waited} ago` : `They wrote ${waited} ago`, path: `/replies/${thread.id}`, threadRowId: thread.id,
      },
    });
    if (!added) continue;
    queued++;
    await recordReplyEvent(tx, thread, { kind: "reminded", from: thread.state, reason: `Waiting for ${waited}` });
  }
  return queued;
}
