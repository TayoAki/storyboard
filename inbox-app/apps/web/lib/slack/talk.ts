import { createHash } from "node:crypto";
import { callSlack, callSlackApi, forgetSlackWorkspace, linkSlackPerson, mailboxHas, slackBot, slackPerson, withActor, type Db } from "@app/db";
import { isNotifyUrl } from "@app/core";
import { accessProblem } from "@/lib/auth/access";
import { settle, think } from "@/lib/outside/talk";
import { cardBlocks, settledBlocks, toSlack } from "./blocks";

/**
 * The assistant in Slack. In a private chat with the bot it answers in the
 * thread; mentioned in a channel, it answers so that only the person who asked
 * can see it, because the answer comes from their mailbox. It is the same
 * assistant with the same tools, limits and cards, and its chats are kept with
 * the others on the Chat screen.
 */
export type SlackEvent = { type: string; user?: string; user_team?: string; text?: string; ts?: string; thread_ts?: string; channel?: string; channel_type?: string; bot_id?: string; subtype?: string; tokens?: { bot?: string[] } };
const LONGEST = 4000;
const ID = /^[A-Z0-9]{2,40}$/;
const TS = /^\d{1,12}\.\d{1,8}$/;
/** Nothing in a message is fetched by Slack: an address in an email must not learn that it was read. */
const QUIET = { unfurl_links: false, unfurl_media: false };

/** Whether this is somebody speaking to the bot. Its own messages, edits and the joins of a channel are not. */
export const isQuestion = (event: SlackEvent, teamId: string): boolean =>
  (event.type === "app_mention" || (event.type === "message" && event.channel_type === "im")) && !event.bot_id && !event.subtype && (!event.user_team || event.user_team === teamId)
  && ID.test(event.user ?? "") && ID.test(event.channel ?? "") && TS.test(event.ts ?? "") && (!event.thread_ts || TS.test(event.thread_ts));

export async function hearSlack(db: Db, origin: string, teamId: string, event: SlackEvent): Promise<void> {
  if (event.type === "app_uninstalled" || (event.type === "tokens_revoked" && event.tokens?.bot?.length)) return forgetSlackWorkspace(db, teamId);
  if (!isQuestion(event, teamId)) return;
  const bot = await slackBot(db, teamId);
  if (!bot) return;
  const { user, channel } = event as { user: string; channel: string };
  const alone = event.type === "message";
  const root = event.thread_ts ?? event.ts!;
  const say = (message: { text: string; blocks?: object[] }) => alone
    ? callSlackApi(bot.token, "chat.postMessage", { channel, thread_ts: root, ...message, ...QUIET })
    : callSlackApi(bot.token, "chat.postEphemeral", { channel, user, ...(event.thread_ts ? { thread_ts: event.thread_ts } : {}), ...message });
  const text = (event.text ?? "").replaceAll(`<@${bot.botUserId}>`, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim().slice(0, LONGEST);

  // A code is only good in private: in a channel others have seen it.
  if (alone && (await linkSlackPerson(db, teamId, user, text))) {
    const now = await slackPerson(db, teamId, user);
    return void (await say({ text: now ? `Connected to ${now.account.email}. Ask me what is new, or what to do with it.` : "That mailbox is no longer yours." }));
  }
  const who = await slackPerson(db, teamId, user);
  if (!who) return void (await say({ text: `I do not know yet which mailbox is yours. Open ${origin}/channels/slack, press “Get a code”, and send it to me in a private message.` }));
  const problem = !(await mailboxHas(db, who.account.id, "chat")) ? "Your plan does not include Slack. Whoever looks after the plan can change it in the app." : accessProblem(who.actor, "act");
  if (problem) return void (await say({ text: problem }));
  if (!text) return void (await say({ text: "Ask me something about your mail. For example: what needs an answer today?" }));

  const waiting = alone ? await say({ text: "Looking…" }) : null;
  const answer = await withActor(who.actor, () => think(db, who, { chatId: `slack_${createHash("sha256").update(`${teamId}:${channel}:${alone ? root : `${event.thread_ts ?? event.ts}:${user}`}`).digest("hex").slice(0, 40)}`, text, place: "slack" }));
  const words = toSlack(answer.text).slice(0, 11_000);
  if (waiting?.ok && typeof waiting.data.ts === "string") await callSlackApi(bot.token, "chat.update", { channel, ts: waiting.data.ts, text: words, ...QUIET });
  else await say({ text: words });
  for (const card of answer.cards) await say(cardBlocks(card.card, card.id, `${origin}/assistant?chat=${answer.chatId}`));
}

/** A button under an answer. Slack has shown it only to the person who asked, and that is checked again. */
export async function pressInSlack(db: Db, origin: string, press: { teamId: string; slackUserId: string; cardId: string; yes: boolean; responseUrl: string }): Promise<void> {
  // The address comes from Slack, signed. It can still only be Slack's.
  if (!isNotifyUrl("slack", press.responseUrl)) return;
  const tell = (message: object) => callSlack(press.responseUrl, message);
  const who = await slackPerson(db, press.teamId, press.slackUserId);
  const note = (text: string) => tell({ response_type: "ephemeral", replace_original: false, text });
  if (!who || !(await mailboxHas(db, who.account.id, "chat"))) return void (await note("This no longer works here. Open the app."));
  const result = await settle(db, who, { cardId: press.cardId, yes: press.yes, place: "slack" });
  if (result.state === "used") return void (await note("That button was used already, or it is more than a day old. Ask me again."));
  if (result.state === "refused") return void (await note(result.error));
  await tell({ replace_original: true, ...settledBlocks(result.card, result.text, result.link && { href: origin + result.link.path, text: result.link.text }) });
}
