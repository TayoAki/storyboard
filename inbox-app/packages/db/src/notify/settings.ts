import type { QuietHours } from "@app/core";
import type { Queryable } from "../db";
import { enqueue } from "../queue";
import { getAccountSettings } from "../settings";
import { queueNotification } from "./outbox";

/** What to tell the user about: quiet hours, and what waits in the review queue. */

export const REVIEW_KINDS = ["send", "draft", "change"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];
export type NotifySettings = { quiet: QuietHours; reviewChannelId: string | null; reviewKinds: ReviewKind[]; /** 0: at once. */ reviewBundleMinutes: number };
export const DEFAULT_NOTIFY_SETTINGS: NotifySettings = { quiet: { on: false, start: "22:00", end: "07:00" }, reviewChannelId: null, reviewKinds: ["send", "draft", "change"], reviewBundleMinutes: 0 };

export async function getNotifySettings(db: Queryable, accountId: string): Promise<NotifySettings> {
  const [row] = await db.query("select * from notify_settings where mail_account_id = $1", [accountId]);
  if (!row) return DEFAULT_NOTIFY_SETTINGS;
  return { quiet: { on: row.quiet_on, start: row.quiet_start, end: row.quiet_end }, reviewChannelId: row.review_channel_id, reviewKinds: row.review_kinds, reviewBundleMinutes: row.review_bundle_minutes };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function saveNotifySettings(db: Queryable, accountId: string, next: NotifySettings): Promise<{ ok: true } | { ok: false; field: string; error: string }> {
  if (!TIME.test(next.quiet.start) || !TIME.test(next.quiet.end)) return { ok: false, field: "quiet", error: "Enter both times." };
  if (next.quiet.on && next.quiet.start === next.quiet.end) return { ok: false, field: "quiet", error: "Quiet hours need a start and an end that differ." };
  if (next.reviewChannelId) {
    const [channel] = await db.query("select 1 from notify_channels where id = $1 and mail_account_id = $2 and status <> 'removing'", [next.reviewChannelId, accountId]);
    if (!channel) return { ok: false, field: "reviewChannelId", error: "That channel was not found." };
    if (next.reviewKinds.length === 0) return { ok: false, field: "reviewKinds", error: "Choose at least one kind, or no channel." };
  }
  await db.query(
    `insert into notify_settings (mail_account_id, quiet_on, quiet_start, quiet_end, review_channel_id, review_kinds, review_bundle_minutes, review_since)
     values ($1,$2,$3,$4,$5,$6,$7, case when $5::text is not null then now() end)
     on conflict (mail_account_id) do update set quiet_on = excluded.quiet_on, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
       review_channel_id = excluded.review_channel_id, review_kinds = excluded.review_kinds, review_bundle_minutes = excluded.review_bundle_minutes,
       review_since = case when excluded.review_channel_id is null then null else coalesce(notify_settings.review_since, now()) end, updated_at = now()`,
    [accountId, next.quiet.on, next.quiet.start, next.quiet.end, next.reviewChannelId, REVIEW_KINDS.filter((kind) => next.reviewKinds.includes(kind)), Math.min(1440, Math.max(0, Math.round(next.reviewBundleMinutes)))],
  );
  await ensureTick(db, accountId);
  return { ok: true };
}

/** Quiet hours and the time zone they are read in. */
export async function quietHoursFor(db: Queryable, accountId: string): Promise<{ quiet: QuietHours; timezone: string }> {
  return { quiet: (await getNotifySettings(db, accountId)).quiet, timezone: (await getAccountSettings(db, accountId)).timezone };
}

const REVIEW_TITLE: Record<string, string> = {
  reply: "send a reply", forward: "forward an email", send_lead_email: "email a lead", call_tool: "use a connected tool", draft_reply: "save a draft reply",
  label: "add a label", archive: "archive an email", mark_read: "mark an email read", star: "star an email", move_folder: "move an email", mark_spam: "mark an email as spam",
  add_to_digest: "add an email to the digest", set_category: "set a sender's category", create_task: "make a task",
};
export const reviewTitle = (type: string) => `Waiting for your approval: ${REVIEW_TITLE[type] ?? "an action"}`;
const kindOf = (action: { type: string; tier: number }): ReviewKind => (action.tier >= 2 ? "send" : action.type === "draft_reply" ? "draft" : "change");

/**
 * Queue a notification for everything held for approval that has not been
 * announced yet. Called for each new decision, and again by the regular check,
 * so one that was missed is caught. Idempotent.
 */
export async function announceReviews(db: Queryable, accountId: string, decisionId?: string): Promise<number> {
  const settings = await getNotifySettings(db, accountId);
  const channelId = settings.reviewChannelId;
  if (!channelId) return 0;
  const waiting = await db.query(
    `select a.id, a.type, a.tier, a.policy_reason, coalesce(a.rule_name, d.rule_name) as rule_name, d.from_email, d.subject
     from actions_log a join decisions d on d.id = a.decision_id join notify_settings s on s.mail_account_id = d.mail_account_id
     where d.mail_account_id = $1 and a.status = 'awaiting_approval' and a.type <> 'notify' and ($2::text is null or d.id = $2)
       and coalesce(d.reprocessed_at, d.created_at) >= s.review_since
       and not exists (select 1 from notifications n where n.action_id = a.id and n.kind = 'review')
     order by d.created_at, a.position limit 200`,
    [accountId, decisionId ?? null],
  );
  let queued = 0;
  for (const action of waiting) {
    if (!settings.reviewKinds.includes(kindOf(action))) continue;
    let sendAfter: Date | undefined;
    if (settings.reviewBundleMinutes > 0) {
      // Everything joins the bundle that is already filling up.
      const [open] = await db.query<{ send_after: Date }>("select send_after from notifications where channel_id = $1 and kind = 'review' and bundled and status = 'queued' and send_after > now() order by send_after limit 1", [channelId]);
      sendAfter = open?.send_after ?? new Date(Date.now() + settings.reviewBundleMinutes * 60_000);
    }
    const added = await queueNotification(db, {
      accountId, channelId, kind: "review", dedupeKey: `review:${action.id}`, actionId: action.id, sendAfter, bundled: settings.reviewBundleMinutes > 0,
      content: { title: reviewTitle(action.type), from: action.from_email, subject: action.subject, why: `${action.rule_name ? `Rule “${action.rule_name}”. ` : ""}${action.policy_reason}`, path: "/review" },
    });
    if (added) queued++;
  }
  return queued;
}

/** Minutes between regular checks. */
export const TICK_MINUTES = 10;

/**
 * Keep the regular check going while anything needs it: review notifications,
 * reminders, the daily draft clean-up, or deleted drafts whose text must be
 * removed on time. One job per account and time slot, however often this is called.
 */
export async function ensureTick(db: Queryable, accountId: string, now = new Date()): Promise<boolean> {
  const [need] = await db.query(
    `select 1 where exists (select 1 from notify_settings where mail_account_id = $1 and review_channel_id is not null)
       or exists (select 1 from reminder_settings where mail_account_id = $1 and enabled and channel_id is not null)
       or exists (select 1 from draft_cleanup_settings where mail_account_id = $1 and enabled)
       or exists (select 1 from ai_drafts where mail_account_id = $1 and kept_body is not null)`,
    [accountId],
  );
  if (!need) return false;
  const slot = Math.floor(now.getTime() / (TICK_MINUTES * 60_000)) + 1;
  await enqueue(db, { type: "notify-tick", key: `notify-tick:${accountId}:${slot}`, payload: { accountId }, runAt: new Date(slot * TICK_MINUTES * 60_000) });
  return true;
}
