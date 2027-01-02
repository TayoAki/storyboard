import { describeCleanupAction, formatDay, visibleJson } from "@app/core";
import { CHANGE_WORDS, conversations, type CompanionCard } from "@/lib/companion/cards";

/** A card in words, for the places where it is not drawn by our own screens: Slack and Telegram. */
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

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
/** These take a screen, so the button only opens the app. */
export const needsTheApp = (card: CompanionCard) => card.kind === "connect" || card.kind === "browse";
