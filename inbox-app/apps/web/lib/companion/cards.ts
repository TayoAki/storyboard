/**
 * What the assistant can put in front of a person. A card is only ever a
 * suggestion: it holds what a button would do, filled in by the server from
 * real data, and nothing happens until somebody presses that button. The press
 * calls the same address as the ordinary screens, with the person's own session.
 */
import type { CleanupAction, CleanupCriteria } from "@app/core";

export type MailChange = "archive" | "unarchive" | "mark_read" | "mark_unread" | "star" | "unstar" | "add_label" | "remove_label";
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

