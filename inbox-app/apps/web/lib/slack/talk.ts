import { createHash, randomUUID } from "node:crypto";
import {
  callSlack, callSlackApi, forgetSlackWorkspace, linkSlackPerson, mailboxHas, newSlackCardId, readChat, reopenSlackCard, saveChat, saveSlackCard, slackBot, slackPerson, takeSlackCard, withActor, type Db,
} from "@app/db";
import { isNotifyUrl } from "@app/core";
import { accessProblem } from "@/lib/auth/access";
import { cardFrom, type CompanionCard } from "@/lib/companion/cards";
import { companionAnswer, type Said } from "@/lib/companion/runtime";
import { beginTurn } from "@/lib/companion/turn";
import { cardBlocks, cardWords, settledBlocks, toSlack } from "./blocks";
import { declineCard, pressCard } from "./press";

/**
 * The assistant in Slack. In a private chat with the bot it answers in the
 * thread; mentioned in a channel, it answers so that only the person who asked
 * can see it, because the answer comes from their mailbox. It is the same
 * assistant with the same tools, limits and cards, and its chats are kept with
 * the others on the Chat screen.
 */
export type SlackEvent = { type: string; user?: string; user_team?: string; text?: string; ts?: string; thread_ts?: string; channel?: string; channel_type?: string; bot_id?: string; subtype?: string; tokens?: { bot?: string[] } };
const KEPT = 40;
const LONGEST = 4000;
const ID = /^[A-Z0-9]{2,40}$/;
const TS = /^\d{1,12}\.\d{1,8}$/;
/** Nothing in a message is fetched by Slack: an address in an email must not learn that it was read. */
const QUIET = { unfurl_links: false, unfurl_media: false };
const MOST_CARDS = 6;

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
  const answer = await withActor(who.actor, () => think(db, who, { chatId: `slack_${createHash("sha256").update(`${teamId}:${channel}:${alone ? root : `${event.thread_ts ?? event.ts}:${user}`}`).digest("hex").slice(0, 40)}`, text }));
  const words = toSlack(answer.text).slice(0, 11_000);
  if (waiting?.ok && typeof waiting.data.ts === "string") await callSlackApi(bot.token, "chat.update", { channel, ts: waiting.data.ts, text: words, ...QUIET });
  else await say({ text: words });
  for (const card of answer.cards) await say(cardBlocks(card.card, card.id, `${origin}/assistant?chat=${answer.chatId}`));
}

type Who = NonNullable<Awaited<ReturnType<typeof slackPerson>>>;
/** A message as the Chat screen keeps it (components/companion/conversation.ts). A card is what a tool answered, and its `outcome` what became of it. */
type Kept = { id: string; role: string; content?: unknown; toolCalls?: { id: string; type: "function"; function: { name: string; arguments: string } }[]; toolCallId?: string };
type Shown = { card: CompanionCard; outcome?: { status: string; text: string } };
function shown(message: Kept): Shown | null {
  if (message.role !== "tool" || typeof message.content !== "string") return null;
  try {
    const value = JSON.parse(message.content) as Shown;
    return typeof value?.card?.kind === "string" ? value : null;
  } catch {
    return null;
  }
}

async function think(db: Db, who: Who, { chatId, text }: { chatId: string; text: string }): Promise<{ text: string; chatId: string; cards: { id: string; card: CompanionCard }[] }> {
  const whose = { accountId: who.account.id, userId: who.actor.userId };
  const before = ((await readChat(db, whose, chatId))?.messages ?? []) as Kept[];
  const said: Said[] = [...before.flatMap((entry) => ((entry.role === "user" || entry.role === "assistant") && typeof entry.content === "string" && entry.content ? [{ role: entry.role, content: entry.content } as Said] : [])).slice(-KEPT), { role: "user", content: text }];
  const turn = await beginTurn(db, who, { said: said.filter((entry) => entry.role === "user").map((entry) => entry.content).join("\n"), place: "slack" });
  if (!turn.ok) return { text: turn.error, chatId, cards: [] };
  const earlier = before.flatMap((entry) => { const value = shown(entry); return value ? [`- ${cardWords(value.card).title}: ${value.outcome?.text ?? "not pressed"}`] : []; }).slice(-10);
  const found: { name: string; id: string; card: CompanionCard; output: unknown }[] = [];
  let words: string;
  try {
    words = await companionAnswer({
      ...turn.setup, said, signal: AbortSignal.timeout(120_000),
      prompt: turn.setup.prompt + (earlier.length ? `\n\nCards you showed in this chat, and what became of them:\n${earlier.join("\n")}` : ""),
      onTool: (name, output) => { const card = cardFrom(name, output); if (card && found.length < MOST_CARDS) found.push({ name, id: newSlackCardId(), card, output }); },
    });
  } catch (error) {
    console.error("[slack]", error instanceof Error ? error.message : error);
    await turn.fail(error);
    return { text: "I could not answer. Try again in a moment.", chatId, cards: [] };
  }
  const reply = words || (found.length ? "Here is what I suggest." : "I have no answer to that.");
  const id = () => `slack-${randomUUID()}`;
  const messages: Kept[] = [
    ...before, { id: id(), role: "user", content: text },
    { id: id(), role: "assistant", content: reply, ...(found.length ? { toolCalls: found.map((entry) => ({ id: entry.id, type: "function" as const, function: { name: entry.name, arguments: "{}" } })) } : {}) },
    ...found.map((entry) => ({ id: entry.id, role: "tool", toolCallId: entry.id, content: JSON.stringify(entry.output) })),
  ].slice(-KEPT * 2);
  // What is left starts with somebody asking, never with half an answer.
  const start = Math.max(0, messages.findIndex((entry) => entry.role === "user"));
  await saveChat(db, whose, { id: chatId, title: text.replace(/\s+/g, " ").slice(0, 80), messages: messages.slice(start) });
  for (const { id: cardId, card } of found) await saveSlackCard(db, { id: cardId, userId: whose.userId, mailboxId: whose.accountId, chatId, card });
  return { text: reply, chatId, cards: found };
}

/** A button under an answer. Slack has shown it only to the person who asked, and that is checked again. */
export async function pressInSlack(db: Db, origin: string, press: { teamId: string; slackUserId: string; cardId: string; yes: boolean; responseUrl: string }): Promise<void> {
  // The address comes from Slack, signed. It can still only be Slack's.
  if (!isNotifyUrl("slack", press.responseUrl)) return;
  const tell = (message: object) => callSlack(press.responseUrl, message);
  const who = await slackPerson(db, press.teamId, press.slackUserId);
  const note = (text: string) => tell({ response_type: "ephemeral", replace_original: false, text });
  if (!who || !(await mailboxHas(db, who.account.id, "chat"))) return void (await note("This no longer works here. Open the app."));
  const whose = { userId: who.actor.userId, mailboxId: who.account.id };
  const taken = await takeSlackCard(db, press.cardId, whose, press.yes ? "pressed" : "declined");
  if (!taken) return void (await note("That button was used already, or it is more than a day old. Ask me again."));
  const mine = { accountId: who.account.id, userId: who.actor.userId };
  const inChat = async () => { const chat = await readChat(db, mine, taken.chatId); return { chat, message: (chat?.messages as Kept[] | undefined)?.find((entry) => entry.id === press.cardId) }; };
  // The same card is on the Chat screen of the app. Pressed there, it is not done a second time here.
  const settled = await inChat().then(({ message }) => message && shown(message)?.outcome);
  if (settled) return void (await tell({ replace_original: true, ...settledBlocks(taken.card as CompanionCard, settled.text) }));
  const card = taken.card as CompanionCard;
  let outcome = "You said no.";
  let link: { href: string; text: string } | undefined;
  if (press.yes) {
    const result = await withActor(who.actor, () => pressCard(db, who, card)).catch((error) => { console.error("[slack] press", error); return { ok: false as const, error: "That did not work. Try again in a moment." }; });
    if (!result.ok) {
      await reopenSlackCard(db, press.cardId);
      return void (await note(result.error));
    }
    outcome = result.text;
    if (result.path) link = { href: origin + result.path, text: result.link ?? "Open it" };
  } else await withActor(who.actor, () => declineCard(db, who, card));
  await tell({ replace_original: true, ...settledBlocks(card, outcome, link) });
  const { chat, message } = await inChat();
  const value = message && shown(message);
  if (!chat || !message || !value) return;
  message.content = JSON.stringify({ ...value, outcome: { status: press.yes ? "done" : "dismissed", text: outcome, ...(link ? { href: link.href.slice(origin.length), link: link.text } : {}) } });
  await saveChat(db, mine, { id: chat.id, title: chat.title, messages: chat.messages });
}
