import { randomUUID } from "node:crypto";
import { newSlackCardId as newCardId, readChat, reopenSlackCard as reopenCard, saveChat, saveSlackCard as saveCard, takeSlackCard as takeCard, withActor, type Actor, type Db, type MailAccount } from "@app/db";
import { cardFrom, type CompanionCard } from "@/lib/companion/cards";
import { companionAnswer, type Said } from "@/lib/companion/runtime";
import { beginTurn } from "@/lib/companion/turn";
import { declineCard, pressCard, type Place } from "./press";
import { cardWords } from "./words";

/**
 * The assistant where there is no screen of ours: one question and its answer,
 * and one press on a card. Slack, Telegram and Teams differ only in how they bring
 * the words (lib/slack, lib/telegram, lib/teams). The chats are kept with the others on
 * the Chat screen.
 */
const KEPT = 40;
const MOST_CARDS = 6;
export type Who = { account: MailAccount; actor: Actor };
export type Answer = { text: string; chatId: string; cards: { id: string; card: CompanionCard }[] };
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

export async function think(db: Db, who: Who, { chatId, text, place }: { chatId: string; text: string; place: Place }): Promise<Answer> {
  const whose = { accountId: who.account.id, userId: who.actor.userId };
  const before = ((await readChat(db, whose, chatId))?.messages ?? []) as Kept[];
  const said: Said[] = [...before.flatMap((entry) => ((entry.role === "user" || entry.role === "assistant") && typeof entry.content === "string" && entry.content ? [{ role: entry.role, content: entry.content } as Said] : [])).slice(-KEPT), { role: "user", content: text }];
  const turn = await beginTurn(db, who, { said: said.filter((entry) => entry.role === "user").map((entry) => entry.content).join("\n"), place });
  if (!turn.ok) return { text: turn.error, chatId, cards: [] };
  const earlier = before.flatMap((entry) => { const value = shown(entry); return value ? [`- ${cardWords(value.card).title}: ${value.outcome?.text ?? "not pressed"}`] : []; }).slice(-10);
  const found: { name: string; id: string; card: CompanionCard; output: unknown }[] = [];
  let words: string;
  try {
    words = await companionAnswer({
      ...turn.setup, said, signal: AbortSignal.timeout(120_000),
      prompt: turn.setup.prompt + (earlier.length ? `\n\nCards you showed in this chat, and what became of them:\n${earlier.join("\n")}` : ""),
      onTool: (name, output) => { const card = cardFrom(name, output); if (card && found.length < MOST_CARDS) found.push({ name, id: newCardId(), card, output }); },
    });
  } catch (error) {
    console.error(`[${place}]`, error instanceof Error ? error.message : error);
    await turn.fail(error);
    return { text: "I could not answer. Try again in a moment.", chatId, cards: [] };
  }
  const reply = words || (found.length ? "Here is what I suggest." : "I have no answer to that.");
  const id = () => `${place}-${randomUUID()}`;
  const messages: Kept[] = [
    ...before, { id: id(), role: "user", content: text },
    { id: id(), role: "assistant", content: reply, ...(found.length ? { toolCalls: found.map((entry) => ({ id: entry.id, type: "function" as const, function: { name: entry.name, arguments: "{}" } })) } : {}) },
    ...found.map((entry) => ({ id: entry.id, role: "tool", toolCallId: entry.id, content: JSON.stringify(entry.output) })),
  ].slice(-KEPT * 2);
  // What is left starts with somebody asking, never with half an answer.
  const start = Math.max(0, messages.findIndex((entry) => entry.role === "user"));
  await saveChat(db, whose, { id: chatId, title: text.replace(/\s+/g, " ").slice(0, 80), messages: messages.slice(start) });
  for (const { id: cardId, card } of found) await saveCard(db, { id: cardId, userId: whose.userId, mailboxId: whose.accountId, chatId, card });
  return { text: reply, chatId, cards: found };
}

export type Settled =
  | { state: "used" }
  /** Nothing was done, and the button can be pressed again. */
  | { state: "refused"; error: string }
  | { state: "done"; card: CompanionCard; text: string; link?: { path: string; text: string } };

/** A press on a card, once, by the one it was shown to. What came of it is written into the chat, where the app shows it too. */
export async function settle(db: Db, who: Who, { cardId, yes, place }: { cardId: string; yes: boolean; place: Place }): Promise<Settled> {
  const mine = { accountId: who.account.id, userId: who.actor.userId };
  const taken = await takeCard(db, cardId, { userId: mine.userId, mailboxId: mine.accountId }, yes ? "pressed" : "declined");
  if (!taken) return { state: "used" };
  const card = taken.card as CompanionCard;
  const inChat = async () => { const chat = await readChat(db, mine, taken.chatId); return { chat, message: (chat?.messages as Kept[] | undefined)?.find((entry) => entry.id === cardId) }; };
  // The same card is on the Chat screen of the app. Pressed there, it is not done a second time here.
  const before = await inChat().then(({ message }) => message && shown(message)?.outcome);
  if (before) return { state: "done", card, text: before.text };
  let text = "You said no.";
  let link: { path: string; text: string } | undefined;
  if (yes) {
    const result = await withActor(who.actor, () => pressCard(db, who, card, place)).catch((error) => { console.error(`[${place}] press`, error); return { ok: false as const, error: "That did not work. Try again in a moment." }; });
    if (!result.ok) {
      await reopenCard(db, cardId);
      return { state: "refused", error: result.error };
    }
    text = result.text;
    if (result.path) link = { path: result.path, text: result.link ?? "Open it" };
  } else await withActor(who.actor, () => declineCard(db, who, card, place));
  const { chat, message } = await inChat();
  const value = message && shown(message);
  if (chat && message && value) {
    message.content = JSON.stringify({ ...value, outcome: { status: yes ? "done" : "dismissed", text, ...(link ? { href: link.path, link: link.text } : {}) } });
    await saveChat(db, mine, { id: chat.id, title: chat.title, messages: chat.messages });
  }
  return { state: "done", card, text, ...(link ? { link } : {}) };
}
