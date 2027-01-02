import type { CompanionCard } from "@/lib/companion/cards";
import { cardWords, needsTheApp } from "@/lib/outside/words";

/** How an answer and a card look in Slack. Everything that comes from a model or an email is made harmless first: no links in disguise, no calls to a whole channel. */
export const plain = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The little Markdown that models write, as Slack writes it. A link shows where it goes. */
export const toSlack = (text: string) => plain(text).replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, "$1 ($2)").replace(/\*\*([^*\n]+)\*\*/g, "*$1*").replace(/^#{1,6}\s+(.+)$/gm, "*$1*").replace(/^(\s*)[*-]\s+/gm, "$1• ");

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text: cut(text, 2900) } });

/** More than Slack shows in one piece. Nobody can approve what they cannot see, so such a card is decided in the app. */
const TOO_LONG = 2800;
/** A card to post: pressed here where that can be done, opened in the app where it takes a screen. */
export function cardBlocks(card: CompanionCard, id: string, appLink: string): { text: string; blocks: object[] } {
  const words = cardWords(card);
  const body = plain(words.lines.join("\n"));
  const inApp = needsTheApp(card) || body.length > TOO_LONG;
  return {
    text: words.title,
    blocks: [
      section(`*${plain(words.title)}*\n${body}`),
      { type: "actions", elements: inApp
        ? [{ type: "button", text: { type: "plain_text", text: "Open it in the app" }, url: appLink, action_id: "open" }]
        : [{ type: "button", style: "primary", text: { type: "plain_text", text: words.button }, action_id: "yes", value: id }, { type: "button", text: { type: "plain_text", text: "No thanks" }, action_id: "no", value: id }] },
    ],
  };
}
/** The card after the press: what it was, and what came of it. */
export const settledBlocks = (card: CompanionCard, outcome: string, link?: { href: string; text: string }) => {
  const title = cardWords(card).title;
  return { text: `${title}: ${outcome}`, blocks: [section(`*${plain(title)}*\n${plain(outcome)}${link ? `  <${link.href}|${link.text}>` : ""}`)] };
};
