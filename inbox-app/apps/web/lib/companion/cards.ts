/**
 * What the assistant can put in front of a person. A card is only ever a
 * suggestion: it holds what a button would do, filled in by the server from
 * real data, and nothing happens until somebody presses that button. The press
 * calls the same address as the ordinary screens, with the person's own session.
 */
import type { CleanupAction, CleanupCriteria } from "@app/core";

export type MailChange = "archive" | "unarchive" | "mark_read" | "mark_unread" | "star" | "unstar" | "add_label" | "remove_label" | "trash";
/** What a change of mail is called before, on the button, and after. In the app and in Slack. */
export const CHANGE_WORDS: Record<MailChange, { title: (n: string, label?: string) => string; button: string; done: string }> = {
  archive: { title: (n) => `Archive ${n}`, button: "Archive", done: "Archived." },
  unarchive: { title: (n) => `Move ${n} back to the inbox`, button: "Move to inbox", done: "Moved to the inbox." },
  mark_read: { title: (n) => `Mark ${n} as read`, button: "Mark read", done: "Marked read." },
  mark_unread: { title: (n) => `Mark ${n} as unread`, button: "Mark unread", done: "Marked unread." },
  star: { title: (n) => `Star ${n}`, button: "Star", done: "Starred." },
  unstar: { title: (n) => `Remove the star from ${n}`, button: "Remove star", done: "Star removed." },
  add_label: { title: (n, label) => `Label ${n} “${label}”`, button: "Add label", done: "Labelled." },
  remove_label: { title: (n, label) => `Remove “${label}” from ${n}`, button: "Remove label", done: "Label removed." },
  trash: { title: (n) => `Delete ${n}`, button: "Delete", done: "Deleted. It is in the trash." },
};
export const conversations = (n: number) => (n === 1 ? "1 conversation" : `${n} conversations`);

export type CompanionCard =
  | { kind: "mail"; action: MailChange; label?: string; threads: { id: string; subject: string; from: string }[] }
  | { kind: "task"; title: string; notes: string; dueDay: string | null; priority: "low" | "normal" | "high"; message: { id: string; subject: string; from: string } | null }
  | { kind: "email"; threadId?: string; inReplyToMessageId?: string; to: string[]; cc: string[]; subject: string; body: string; /** Recipients that are not in the conversation being answered. */ strangers: string[] }
  | { kind: "rule"; request: string }
  | { kind: "switch"; ruleId: string; ruleName: string; enabled: boolean }
  | { kind: "cleanup"; criteria: CleanupCriteria; action: CleanupAction; /** The criteria in words. */ about: string }
  /** One action in a connected app. Written down already, as it would be sent: the press approves that text by its digest. */
  | { kind: "app"; callId: string; digest: string; connectionName: string; app: string; action: string; reads: boolean; argumentsText: string }
  | { kind: "connect"; slug: string; name: string; about: string; logo: string | null }
  | { kind: "browse"; goal: string };

/** The tools whose answers may hold a card. An answer of any other tool is never shown as one. */
export const CARD_TOOLS = ["suggest_mail_change", "suggest_cleanup", "suggest_task", "suggest_email", "suggest_rule", "suggest_rule_switch", "suggest_browsing", "suggest_app_action", "suggest_app"] as const;

/** The card in a tool's answer, or null when it holds none (it refused, or is still running). */
export function cardFrom(toolName: string, content: unknown): CompanionCard | null {
  if (!(CARD_TOOLS as readonly string[]).includes(toolName)) return null;
  try {
    const value = typeof content === "string" ? JSON.parse(content) : content;
    return value && typeof value === "object" && value.card && typeof value.card.kind === "string" ? (value.card as CompanionCard) : null;
  } catch {
    return null;
  }
}

