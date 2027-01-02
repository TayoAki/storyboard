import { defuseLinks, escapeTelegram as escape } from "@app/core";
import type { CompanionCard } from "@/lib/companion/cards";
import { cardWords, needsTheApp } from "@/lib/outside/words";
import { toTelegram } from "@/lib/telegram/words";

/** How an answer and its cards look in Teams: one message, in the little HTML both understand. Everything is escaped first, and a link shows where it goes. */
const MOST = 9000;
const MOST_CARD = 3000;
const breaks = (html: string) => html.replace(/\n/g, "<br>");
export const teamsText = (text: string) => breaks(escape(defuseLinks(text)));
const link = (href: string, words: string) => `<a href="${escape(href)}">${escape(words)}</a>`;

/** `pressable`: the ids that "yes" and "no" can be said to, in the order of their numbers. */
export function teamsAnswer(text: string, cards: { id: string; card: CompanionCard }[], appLink: string): { html: string; pressable: string[] } {
  const words = text.length > MOST ? `${text.slice(0, MOST)}…\n\nThe rest is in the app, under Chat.` : text;
  const parts = cards.map(({ id, card }) => {
    const said = cardWords(card);
    const body = said.lines.join("\n");
    // What cannot be read here in full is not agreed to here.
    return { id, title: said.title, body, here: !needsTheApp(card) && body.length <= MOST_CARD };
  });
  const pressable = parts.filter((part) => part.here).map((part) => part.id);
  const shown = parts.map((part) => {
    const number = pressable.indexOf(part.id) + 1;
    const which = pressable.length > 1 ? ` ${number}` : "";
    return [`<b>${part.here && which ? `${number}. ` : ""}${escape(part.title)}</b>`, teamsText(part.here ? part.body : `${part.body.slice(0, 600)}${part.body.length > 600 ? "…" : ""}`), part.here ? `Write <b>yes${which}</b> to do it, or <b>no${which}</b>.` : link(appLink, "Open it in the app")].filter(Boolean).join("<br>");
  });
  return { html: [breaks(toTelegram(words)), ...shown].join("<br><br>"), pressable };
}
export const teamsSettled = (card: CompanionCard, outcome: string, open?: { href: string; text: string }) =>
  `<b>${escape(cardWords(card).title)}</b><br>${teamsText(outcome)}${open ? `<br>${link(open.href, open.text)}` : ""}`;
