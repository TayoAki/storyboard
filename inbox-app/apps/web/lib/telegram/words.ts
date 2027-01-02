import { defuseLinks, escapeTelegram } from "@app/core";
import type { CompanionCard } from "@/lib/companion/cards";
import { cardWords, needsTheApp } from "@/lib/outside/words";

/** How an answer and a card look in Telegram. Everything that comes from a model or an email is escaped first: no links in disguise. */
export type Message = { text: string; parse_mode: "HTML"; link_preview_options: { is_disabled: true }; reply_markup?: { inline_keyboard: { text: string; callback_data?: string; url?: string }[][] } };
/** Telegram refuses more than 4,096 characters. */
const MOST = 3900;
const MOST_PARTS = 3;

export const html = (text: string, buttons?: { text: string; callback_data?: string; url?: string }[]): Message => ({
  text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(buttons ? { reply_markup: { inline_keyboard: [buttons] } } : {}),
});

/** The little Markdown that models write, as Telegram shows it. A link shows where it goes. */
export const toTelegram = (text: string) => escapeTelegram(text)
  .replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, "$1 ($2)").replace(/^#{1,6}\s+(.+)$/gm, (_all, words: string) => `<b>${words.replaceAll("**", "")}</b>`)
  .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/^(\s*)[*-]\s+/gm, "$1• ");

/** An answer as one message or a few, cut between lines where that is possible. */
export function answerMessages(text: string): Message[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest && parts.length < MOST_PARTS) {
    const line = rest.length > MOST ? rest.lastIndexOf("\n", MOST) : -1;
    const end = rest.length <= MOST ? rest.length : line > MOST / 2 ? line : MOST;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end).trim();
  }
  if (rest) parts.push("The rest is in the app, under Chat.");
  return parts.map((part) => html(toTelegram(part)));
}

/** A card to post: pressed here where that can be done, opened in the app where it takes a screen or is too long to be read here in full. */
export function cardMessage(card: CompanionCard, id: string, appLink: string): Message {
  const words = cardWords(card);
  const body = words.lines.join("\n");
  const long = body.length > MOST - 300;
  const text = `<b>${escapeTelegram(words.title)}</b>\n${escapeTelegram(defuseLinks(long ? `${body.slice(0, MOST - 400)}…` : body))}`;
  return html(text, long || needsTheApp(card) ? [{ text: "Open it in the app", url: appLink }] : [{ text: words.button, callback_data: `y:${id}` }, { text: "No thanks", callback_data: `n:${id}` }]);
}
/** What a button under a card carries. Null for the buttons of a notification, which are another matter (decideFromButton). */
export function cardPress(data: string): { cardId: string; yes: boolean } | null {
  const found = /^([yn]):(sc_[0-9a-f-]{36})$/.exec(data);
  return found ? { cardId: found[2]!, yes: found[1] === "y" } : null;
}
/** The card after the press: what it was, and what came of it. */
export const settledMessage = (card: CompanionCard, outcome: string, link?: { url: string; text: string }): Message =>
  html(`<b>${escapeTelegram(cardWords(card).title)}</b>\n${escapeTelegram(defuseLinks(outcome))}`, link ? [link] : undefined);
