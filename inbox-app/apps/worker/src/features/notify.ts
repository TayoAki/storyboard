import { randomUUID } from "node:crypto";
import { parsePublicUrl, planDelivery, pushMessage, quietUntil, slackMessage, telegramMessage, type NotifyItem, type TelegramMessage } from "@app/core";
import {
  announceReviews, callbackOrigin, callSlack, callTelegram, channelRow, channelSecrets, deviceReached, dropDevice, ensureTick, getReplyThreadById, issueButtons, mailboxHas, NOTIFY_JOBS, PAUSE_AFTER, purgeKeptDrafts, pushTargets, sendPush,
  queueNotification, queueReminders, quietHoursFor, requestFlush, reviewCard, type ChannelRow, type Db, type NotificationContent, type NotificationKind, type NotifyResult,
} from "@app/db";
import { onMessage, registerAction, registerHandler } from "../hooks";
import type { Engine } from "../pipeline";
import { scanWhenDue } from "./draft-cleanup";

/**
 * Notifications. Rules, the review queue and reminders only add a row to
 * `notifications`; `flush` is the one place that sends. It writes a
 * `notify_messages` row before each request and never repeats a request whose
 * outcome is not known, so nothing is sent twice.
 */

/** Waits after a refusal that may pass, by attempt. After the last, the notification is marked failed. */
const RETRY_SECONDS = [30, 120, 600, 1800];
const MAX_PER_RUN = 15;
const HOLD = { quiet: "Quiet hours", limit: "Hourly limit reached", later: null } as const;
const NO_DEVICE = "No phone or computer is switched on";
const LOST = "Interrupted while sending. Not sent again, to avoid telling you twice.";

type Waiting = { id: string; kind: NotificationKind; content: NotificationContent; action_id: string | null; send_after: Date; bundled: boolean; hold_reason: string | null; attempts: number };

registerAction("notify", {
  async run({ engine, account, actionId, params }) {
    const { db } = engine;
    const channel = params.channelId ? await channelRow(db, params.channelId) : null;
    if (!channel || channel.mail_account_id !== account.id || channel.status === "removing") throw new Error("The channel this rule notifies no longer exists. Choose another on the Channels page.");
    const [why] = await db.query(
      `select d.from_email, d.subject, coalesce(a.rule_name, d.rule_name) as rule_name, coalesce(m.reason, d.reason) as reason
       from actions_log a join decisions d on d.id = a.decision_id left join decision_rules m on m.decision_id = d.id and m.rule_id = a.rule_id where a.id = $1`,
      [actionId],
    );
    if (!why) throw new Error("The email behind this action was not found.");
    // The key is the action's id, so running this again adds nothing.
    await queueNotification(db, {
      accountId: account.id, channelId: channel.id, kind: "rule", dedupeKey: `action:${actionId}`, actionId,
      content: { title: "New email", from: why.from_email, subject: why.subject, why: `${why.rule_name ? `Rule “${why.rule_name}”. ` : ""}${why.reason}`, path: "/" },
    });
    return { result: { channelId: channel.id, handedOver: true } };
  },
});

/** Why a due notification no longer needs sending, or null. */
async function outdated(db: Db, channel: ChannelRow, row: Waiting): Promise<string | null> {
  if (row.kind === "review") {
    const card = row.action_id ? await reviewCard(db, row.action_id) : null;
    if (!card || card.decided) return "Already decided";
  }
  if (row.kind === "reminder" && row.content.threadRowId) {
    const thread = await getReplyThreadById(db, channel.mail_account_id, row.content.threadRowId);
    if (!thread || thread.state === "closed" || (thread.snoozed_until && thread.snoozed_until > new Date())) return "The conversation has moved on";
  }
  return null;
}

const publicLink = (path: string, label: string) => {
  const origin = parsePublicUrl(process.env.APP_URL)?.origin;
  return origin ? { label, url: `${origin}${path}` } : null;
};
export const toItem = ({ title, from, subject, why }: NotificationContent): NotifyItem => ({ title, from, subject, why });
const pathFor = (rows: Pick<Waiting, "kind" | "content">[]) => (rows.every((row) => row.kind === "review") ? "/review" : rows.length === 1 ? (rows[0]!.content.path ?? "/") : "/notifications");
export const linkFor = (rows: Pick<Waiting, "kind" | "content">[]) => publicLink(pathFor(rows), rows.every((row) => row.kind === "review") ? "Open the review page" : "Open in the app");

/** To every device of the person. It got through when one of them has it. A browser that has switched it off is forgotten. */
async function pushToDevices(db: Db, channel: ChannelRow, rows: Waiting[]): Promise<NotifyResult> {
  const message = pushMessage(rows.map((row) => toItem(row.content)), pathFor(rows), rows[0]!.id);
  const results = await Promise.all((await pushTargets(db, channel.id)).map(async ({ id, device }) => {
    const result = await sendPush(device, message);
    if (result.outcome === "ok") await deviceReached(db, id);
    if (result.outcome === "refused" && result.gone) await dropDevice(db, id);
    return result;
  }));
  // "Unknown" goes before a refusal: a message that may have arrived is not sent again.
  return results.find((one) => one.outcome === "ok") ?? results.find((one) => one.outcome === "unknown") ?? results[0] ?? { outcome: "refused", temporary: false, error: NO_DEVICE };
}

async function telegramFor(db: Db, channel: ChannelRow, rows: Waiting[]): Promise<TelegramMessage> {
  const items = rows.map((row) => toItem(row.content));
  const only = rows.length === 1 && rows[0]!.kind === "review" && rows[0]!.action_id ? rows[0]! : null;
  if (!only) return telegramMessage({ items, link: linkFor(rows) });
  const card = await reviewCard(db, only.action_id!);
  const buttons = channel.receives_clicks && callbackOrigin()
    ? await issueButtons(db, { notificationId: only.id, accountId: channel.mail_account_id, channelId: channel.id, chatId: channel.chat_id!, actionId: only.action_id!, canApprove: card?.canApprove ?? false })
    : null;
  return telegramMessage({ items, outgoing: card?.outgoing, note: card?.note, buttons, link: linkFor(rows) });
}

/** Send one message and record what happened. Returns false when the channel should not be tried again now. */
async function sendMessage(db: Db, channel: ChannelRow, rows: Waiting[], kind: "single" | "bundle" | "test"): Promise<boolean> {
  const ids = rows.map((row) => row.id);
  const messageId = `nm_${randomUUID()}`;
  let secrets: ReturnType<typeof channelSecrets> | null;
  try {
    secrets = channel.kind === "push" ? null : channelSecrets(channel);
  } catch (error) {
    // The key is missing or has changed. Trying again cannot help until someone acts, so say so and stop.
    const reason = error instanceof Error ? error.message : String(error);
    await db.query("update notify_channels set status = 'paused', paused_by = 'failures', paused_reason = $2, updated_at = now() where id = $1", [channel.id, reason]);
    await db.query("update notifications set status = 'failed', error = $2, finished_at = now() where id = any($1) and kind = 'test'", [ids, reason]);
    return false;
  }
  const payload = channel.kind === "push" ? null : channel.kind === "slack" ? slackMessage({ items: rows.map((row) => toItem(row.content)), link: linkFor(rows) }) : await telegramFor(db, channel, rows);

  // Claimed before the request: these rows are never "queued" again unless the service said no.
  await db.tx(async (tx) => {
    await tx.query("insert into notify_messages (id, channel_id, mail_account_id, kind, items, status) values ($1,$2,$3,$4,$5,'sending')", [messageId, channel.id, channel.mail_account_id, kind, rows.length]);
    await tx.query("update notifications set status = 'sending', message_id = $2, attempts = attempts + 1, hold_reason = null where id = any($1)", [ids, messageId]);
  });
  const result: NotifyResult = !secrets ? await pushToDevices(db, channel, rows) : channel.kind === "slack"
    ? await callSlack(secrets.webhookUrl, payload)
    : await callTelegram(secrets.botToken, "sendMessage", { chat_id: channel.chat_id, ...payload });

  return db.tx(async (tx) => {
    const error = result.outcome === "ok" ? null : result.error;
    const status = result.outcome === "ok" ? "sent" : result.outcome === "unknown" ? "unknown" : "failed";
    await tx.query("update notify_messages set status = $2, error = $3, external_id = $4, finished_at = now() where id = $1", [messageId, status, error, result.outcome === "ok" && result.data?.message_id ? String(result.data.message_id) : null]);
    if (result.outcome === "ok") {
      await tx.query("update notifications set status = 'sent', error = null, finished_at = now() where id = any($1)", [ids]);
      await tx.query("update notify_channels set failures = 0, last_ok_at = now() where id = $1", [channel.id]);
      return true;
    }
    const retryAfter = result.outcome === "refused" ? (result.retryAfter ?? 0) : 0;
    const again = result.outcome === "refused" && result.temporary && kind !== "test";
    for (const row of rows) {
      const wait = RETRY_SECONDS[row.attempts];
      if (again && wait !== undefined) {
        const [next] = await tx.query<{ send_after: Date }>("update notifications set status = 'queued', error = $2, send_after = now() + make_interval(secs => $3) where id = $1 returning send_after", [row.id, error, Math.max(wait, retryAfter)]);
        await requestFlush(tx, channel.mail_account_id, channel.id, next!.send_after);
      } else {
        await tx.query("update notifications set status = $2, error = $3, finished_at = now() where id = $1", [row.id, status, error]);
      }
    }
    // Being asked to slow down is not a broken channel.
    if (kind === "test" || retryAfter > 0) return false;
    const [state] = await tx.query<{ status: string }>(
      `update notify_channels set failures = failures + 1,
         paused_by = case when failures + 1 >= $2 and status = 'active' then 'failures' else paused_by end,
         paused_reason = case when failures + 1 >= $2 and status = 'active' then $3 else paused_reason end,
         status = case when failures + 1 >= $2 and status = 'active' then 'paused' else status end, updated_at = now()
       where id = $1 returning status`,
      [channel.id, PAUSE_AFTER, `${PAUSE_AFTER} messages in a row did not get through. The last answer: ${error}`],
    );
    // A refusal that will not pass may be about this one message: go on to the next, until the pause.
    return state?.status === "active" && !again;
  });
}

const WAITING = "select id, kind, content, action_id, send_after, bundled, hold_reason, attempts from notifications where channel_id = $1 and status = 'queued'";

/** Send what is due on one channel. One worker at a time per channel, held by a database lock. */
export async function flush(engine: Engine, payload: { accountId: string; channelId: string }): Promise<void> {
  const { db } = engine;
  const later = (at?: Date) => requestFlush(db, payload.accountId, payload.channelId, at);
  await db.tx(async (lock) => {
    const [mine] = await lock.query<{ ok: boolean }>("select pg_try_advisory_xact_lock(hashtext($1)) as ok", [`notify:${payload.channelId}`]);
    if (!mine?.ok) return void (await later(new Date(Date.now() + 5000)));

    // Nobody else is sending, so a request still marked "sending" was interrupted. It may have arrived: never repeat it.
    const lost = await db.query<{ id: string }>("update notify_messages set status = 'unknown', error = $2, finished_at = now() where channel_id = $1 and status = 'sending' returning id", [payload.channelId, LOST]);
    if (lost.length > 0) await db.query("update notifications set status = 'unknown', error = $2, finished_at = now() where status = 'sending' and message_id = any($1)", [lost.map((row) => row.id), LOST]);

    for (let round = 0; round < MAX_PER_RUN; round++) {
      const channel = await channelRow(db, payload.channelId);
      if (!channel || channel.status === "removing") return;
      if (channel.kind === "push" && (await pushTargets(db, channel.id)).length === 0) {
        // Nothing piles up for a device that may never come back. Everything is in the app.
        await db.query("update notifications set status = 'cancelled', hold_reason = $2, finished_at = now() where channel_id = $1 and status = 'queued'", [channel.id, NO_DEVICE]);
        return;
      }
      const ready = channel.kind !== "telegram" || channel.chat_id !== null;
      const [test] = ready ? await db.query<Waiting>(`${WAITING} and kind = 'test' order by created_at limit 1`, [channel.id]) : [];
      if (test) {
        await sendMessage(db, channel, [test], "test");
        continue;
      }
      if (channel.status !== "active" || !ready) {
        await db.query("update notifications set hold_reason = $2 where channel_id = $1 and status = 'queued'", [channel.id, channel.status === "paused" ? "The channel is paused" : "Not connected yet"]);
        return;
      }

      // Told nowhere is better than told weeks late, all at once, when the plan has chat again. Everything is in the app.
      if (channel.kind !== "push" && !(await mailboxHas(db, channel.mail_account_id, "chat"))) {
        await db.query("update notifications set status = 'cancelled', hold_reason = 'Not in your plan', finished_at = now() where channel_id = $1 and status = 'queued' and kind <> 'test'", [channel.id]);
        return;
      }

      const now = new Date();
      const keep: Waiting[] = [];
      for (const row of await db.query<Waiting>(`${WAITING} and kind <> 'test' order by send_after, created_at limit 200`, [channel.id])) {
        const reason = row.send_after <= now ? await outdated(db, channel, row) : null;
        if (reason) await db.query("update notifications set status = 'cancelled', hold_reason = $2, finished_at = now() where id = $1 and status = 'queued'", [row.id, reason]);
        else keep.push(row);
      }
      const { quiet, timezone } = await quietHoursFor(db, channel.mail_account_id);
      const sent = await db.query<{ created_at: Date }>("select created_at from notify_messages where channel_id = $1 and kind <> 'test' and status in ('sent', 'unknown') and created_at > now() - interval '1 hour'", [channel.id]);
      const plan = planDelivery({
        now, cap: channel.hourly_cap, sentAt: sent.map((row) => row.created_at), quietUntil: quietUntil(now, quiet, timezone),
        items: keep.map((row) => ({ id: row.id, sendAfter: row.send_after, bundled: row.bundled, held: row.hold_reason !== null })),
      });
      if (plan.do === "nothing") return;
      if (plan.do === "wait") {
        if (HOLD[plan.reason]) await db.query("update notifications set hold_reason = $2 where channel_id = $1 and status = 'queued' and send_after <= now()", [channel.id, HOLD[plan.reason]]);
        return void (await later(plan.until));
      }
      const chosen = keep.filter((row) => plan.ids.includes(row.id));
      // Paused, or asked to wait. Retries have their own jobs; anything else waiting is looked at again shortly.
      if (!(await sendMessage(db, channel, chosen, chosen.length > 1 ? "bundle" : "single"))) return void (await later(new Date(Date.now() + 30_000)));
    }
    await later();
  });
}

/** The regular check: review items that were missed, reminders, the daily look for old drafts, and texts whose time is up. */
export async function tick(engine: Engine, payload: { accountId: string }, now = new Date()): Promise<void> {
  const { db } = engine;
  const { accountId } = payload;
  await ensureTick(db, accountId, now); // the next one first, so a failure below cannot end the chain
  await db.query("delete from jobs where type = $2 and status = 'done' and payload->>'accountId' = $1 and finished_at < now() - interval '1 day'", [accountId, NOTIFY_JOBS.tick]);
  await announceReviews(db, accountId);
  await db.tx((tx) => queueReminders(tx, accountId, now));
  await purgeKeptDrafts(db, accountId);
  await scanWhenDue(db, accountId, now);
}

// A decision was just written: tell the user about what it holds for approval.
onMessage("review-notifications", async ({ engine, account, decisionId }) => {
  if (!decisionId) return;
  await announceReviews(engine.db, account.id, decisionId);
  await ensureTick(engine.db, account.id);
});
registerHandler(NOTIFY_JOBS.flush, (engine, job) => flush(engine, job.payload as { accountId: string; channelId: string }));
registerHandler(NOTIFY_JOBS.tick, (engine, job) => tick(engine, job.payload as { accountId: string }));
