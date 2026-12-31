import { randomUUID } from "node:crypto";
import { fitsTelegram, may, type Outgoing } from "@app/core";
import { bulkDecide } from "../activity/commands";
import type { Db, Queryable } from "../db";
import { memberAccess } from "../mailboxes";
import { enqueue } from "../queue";
import { NOTIFY_JOBS } from "./channels";
import { fingerprint, randomButtonToken } from "./secrets";

/** Approve and Reject buttons in Telegram: making them, and acting on one that was pressed. */

export const BUTTON_HOURS = 24;

type ReviewedAction = { id: string; type: string; tier: number; status: string; params: Record<string, string>; delay_minutes: number; from_email: string; subject: string; mail_account_id: string };
async function loadReviewed(db: Queryable, actionId: string): Promise<ReviewedAction | null> {
  const rows = await db.query<ReviewedAction>(
    `select a.id, a.type, a.tier, a.status, a.params, a.delay_minutes, d.from_email, d.subject, d.mail_account_id
     from actions_log a join decisions d on d.id = a.decision_id where a.id = $1`,
    [actionId],
  );
  return rows[0] ?? null;
}

/** The email that approving would send. "hidden": it sends something that cannot be shown here in full. Null: nothing is sent. */
export function outgoingOf(action: Pick<ReviewedAction, "type" | "tier" | "params" | "from_email" | "subject">): Outgoing | "hidden" | null {
  if (action.tier < 2) return null;
  const { params } = action;
  const outgoing: Outgoing | null =
    action.type === "send_lead_email" ? { to: params.to ?? "", subject: params.subject ?? "", body: params.body ?? "" }
    : action.type === "reply" ? { to: action.from_email, subject: /^re:/i.test(action.subject) ? action.subject : `Re: ${action.subject}`, body: params.body ?? "" }
    : null;
  return outgoing && outgoing.to && fitsTelegram(outgoing) ? outgoing : "hidden";
}

/** Changes when anything about what would happen changes, so a button never approves something the user did not see. */
const shownHash = (action: ReviewedAction) => fingerprint(JSON.stringify([action.type, action.from_email, action.subject, action.delay_minutes, Object.entries(action.params).sort()]));

export type ReviewCard = { decided: boolean; outgoing: Outgoing | null; note: string | null; canApprove: boolean };
/** What to show about one held action. */
export async function reviewCard(db: Queryable, actionId: string): Promise<ReviewCard | null> {
  const action = await loadReviewed(db, actionId);
  if (!action) return null;
  const outgoing = outgoingOf(action);
  const delay = action.delay_minutes > 0 ? "It will wait the time set in the rule after you approve it. " : "";
  return {
    decided: action.status !== "awaiting_approval",
    outgoing: outgoing === "hidden" ? null : outgoing,
    canApprove: outgoing !== "hidden",
    note: outgoing === "hidden" ? "This sends something that cannot be shown here in full, so it can only be approved on the review page." : delay || null,
  };
}

/** A token for one pair of buttons. Only its fingerprint is stored; the token goes into the message and nowhere else. */
export async function issueButtons(db: Queryable, input: { notificationId: string; accountId: string; channelId: string; chatId: string; actionId: string; canApprove: boolean }): Promise<{ approve?: string; reject: string } | null> {
  const action = await loadReviewed(db, input.actionId);
  if (!action || action.mail_account_id !== input.accountId || action.status !== "awaiting_approval") return null;
  const token = randomButtonToken();
  await db.query(
    `insert into notify_button_tokens (id, notification_id, mail_account_id, channel_id, chat_id, action_id, token_hash, shown_hash, can_approve, expires_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(hours => $10))`,
    [`bt_${randomUUID()}`, input.notificationId, input.accountId, input.channelId, input.chatId, input.actionId, fingerprint(token), shownHash(action), input.canApprove, BUTTON_HOURS],
  );
  return { ...(input.canApprove ? { approve: `a:${token}` } : {}), reject: `r:${token}` };
}

export type ButtonPress = { channelId: string; chatId: string; fromId: string; data: string };
export type ButtonAnswer = { done: boolean; text: string };
const no = (text: string): ButtonAnswer => ({ done: false, text });

/**
 * Act on a pressed button. The caller has already checked that the call came
 * from Telegram. Here: the chat and the person are the linked ones, the token
 * belongs to them, is unused and in date, and the action is still what the
 * user was shown. Using the token, the decision and its record are one
 * transaction, and the decision is the same command the review page uses.
 */
export async function decideFromButton(db: Db, press: ButtonPress): Promise<ButtonAnswer> {
  const parsed = /^([ar]):([A-Za-z0-9_-]{22})$/.exec(press.data);
  if (!parsed) return no("That button is not from this app.");
  const decision = parsed[1] === "a" ? "approve" : "reject";
  return db.tx(async (tx) => {
    const [token] = await tx.query(
      `select t.*, t.expires_at <= now() as expired, u.email as person, u.id as person_id from notify_button_tokens t join notify_channels c on c.id = t.channel_id
       -- The person who linked the chat, and only while they still have this mailbox.
       join mailbox_members m on m.user_id = c.linked_user_id and m.mailbox_id = c.mail_account_id join users u on u.id = m.user_id
       where t.token_hash = $1 and t.channel_id = $2 and t.chat_id = $3 and c.chat_id = t.chat_id and c.status <> 'removing' and t.mail_account_id = c.mail_account_id for update of t`,
      [fingerprint(parsed[2]!), press.channelId, press.chatId],
    );
    // In a private chat the chat's id is the person's id.
    if (!token || press.fromId !== press.chatId) return no("That button does not work here.");
    if (token.used_at) return no(token.outcome ?? "That button was already used.");
    if (token.expired) return no("That button has expired. Open the review page instead.");
    if (decision === "approve" && !token.can_approve) return no("This one can only be approved on the review page.");
    const action = await loadReviewed(tx, token.action_id);
    if (!action || action.mail_account_id !== token.mail_account_id) return no("That item was not found.");
    if (action.status === "awaiting_approval" && shownHash(action) !== token.shown_hash) return no("This item has changed since the message was sent. Open the review page.");

    // What this person may do today, not when the chat was linked: a viewer's button is refused like a viewer's click.
    const actor = await memberAccess(tx, token.person_id, token.mail_account_id);
    if (!may(actor, "approve")) return no("Your role in this mailbox does not let you approve or reject.");
    // The same path as the web, inside this transaction.
    const nested: Db = { query: tx.query, tx: (fn) => fn(tx), close: async () => {} };
    const [result] = await bulkDecide(nested, token.mail_account_id, [{ id: token.action_id, decision }], { actor, via: "telegram" });
    if (result?.outcome === "error") throw new Error(result.message);
    const fresh = result?.outcome === "approved" || result?.outcome === "rejected";
    if (fresh) {
      await tx.query(
        `update action_events set actor = $4, detail = detail || $3::jsonb
         where id = (select max(id) from action_events where action_id = $1 and kind = $2)`,
        [token.action_id, result!.outcome, JSON.stringify({ via: "telegram", channelId: press.channelId }), `${token.person} (from Telegram)`],
      );
    }
    // Someone else has to approve it: say so and leave the buttons as they are, so nothing looks decided.
    if (result?.outcome === "not_allowed") return no(result.message ?? "Someone else has to approve this.");
    const later = decision === "approve" && action.delay_minutes > 0 ? " It runs after the delay set in the rule." : "";
    const text =
      result?.outcome === "approved" ? `Approved from Telegram.${later}` : result?.outcome === "rejected" ? "Rejected from Telegram. It will not run."
      : result?.outcome === "needs_second" ? "Approved from Telegram. One more person has to approve before it runs."
      : result?.outcome === "already_approved" ? "This was already approved in the app." : result?.outcome === "already_rejected" ? "This was already rejected in the app."
      : (result?.message ?? "This is no longer waiting for approval.");
    await tx.query("update notify_button_tokens set used_at = now(), outcome = $2 where id = $1", [token.id, text]);
    // Take the buttons off the message and say what was decided.
    await enqueue(tx, { type: NOTIFY_JOBS.telegramEdit, key: `${NOTIFY_JOBS.telegramEdit}:${token.id}`, payload: { accountId: token.mail_account_id, notificationId: token.notification_id, text }, maxAttempts: 3 });
    return { done: fresh || result?.outcome === "needs_second", text };
  });
}
