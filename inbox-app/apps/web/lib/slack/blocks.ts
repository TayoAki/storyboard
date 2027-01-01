import { describeCleanupAction, formatDay, visibleJson } from "@app/core";
import { CHANGE_WORDS, conversations, type CompanionCard } from "@/lib/companion/cards";

/** How an answer and a card look in Slack. Everything that comes from a model or an email is made harmless first: no links in disguise, no calls to a whole channel. */
export const plain = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The little Markdown that models write, as Slack writes it. A link shows where it goes. */
export const toSlack = (text: string) => plain(text).replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, "$1 ($2)").replace(/\*\*([^*\n]+)\*\*/g, "*$1*").replace(/^#{1,6}\s+(.+)$/gm, "*$1*").replace(/^(\s*)[*-]\s+/gm, "$1• ");

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text: cut(text, 2900) } });

/** A card in words: what it is, what is in it, and the button. */
export function cardWords(card: CompanionCard): { title: string; lines: string[]; button: string } {
  switch (card.kind) {
    case "mail": return { title: CHANGE_WORDS[card.action].title(conversations(card.threads.length), card.label), lines: card.threads.map((thread) => `• ${thread.subject} (${thread.from})`), button: CHANGE_WORDS[card.action].button };
    case "task": return { title: "Add a task", lines: [card.title, card.notes, [card.dueDay ? `Due ${formatDay(card.dueDay)}` : "No date", card.message ? `About “${card.message.subject}”` : ""].filter(Boolean).join(" · ")].filter(Boolean), button: "Add task" };
    case "email": return { title: card.threadId ? "Reply" : "New email", lines: [`To ${card.to.join(", ")}${card.cc.length ? `, copy to ${card.cc.join(", ")}` : ""}`, ...(card.strangers.length ? [`Not in this conversation: ${card.strangers.join(", ")}`] : []), card.subject, "", card.body], button: "Save as a draft" };
    case "rule": return { title: "Make a rule", lines: [card.request, "You see the finished rule before it does anything."], button: "Write the rule" };
    case "switch": return { title: `Switch ${card.enabled ? "on" : "off"} a rule`, lines: [card.ruleName], button: card.enabled ? "Switch on" : "Switch off" };
    case "cleanup": return { title: describeCleanupAction(card.action), lines: [card.about, "You see every email first, and can undo it all afterwards."], button: "Show what it finds" };
    case "app": return {
      title: `${card.action} · ${card.connectionName}`, button: cut(card.reads ? `Look it up in ${card.connectionName}` : `Do it in ${card.connectionName}`, 70),
      lines: Object.entries(JSON.parse(card.argumentsText) as Record<string, unknown>).map(([name, value]) => `${visibleJson(name.replaceAll("_", " "))}: ${visibleJson(typeof value === "string" ? value : JSON.stringify(value))}`),
    };
    case "connect": return { title: `Connect ${card.name}`, lines: [card.about], button: "Open it in the app" };
    case "browse": return { title: "Look on the web", lines: [card.goal], button: "Open it in the app" };
  }
}
/** More than Slack shows in one piece. Nobody can approve what they cannot see, so such a card is decided in the app. */
const TOO_LONG = 2800;
/** A card to post: pressed here where that can be done, opened in the app where it takes a screen. */
export function cardBlocks(card: CompanionCard, id: string, appLink: string): { text: string; blocks: object[] } {
  const words = cardWords(card);
  const body = plain(words.lines.join("\n"));
  const inApp = card.kind === "connect" || card.kind === "browse" || body.length > TOO_LONG;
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
