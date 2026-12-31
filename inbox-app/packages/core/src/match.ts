import { hasAttachment } from "./attachments";
import { calendarMatches } from "./calendar";
import type { Conditions, Message, Rule, SenderPattern } from "./types";

/** List or automated mail, judged from headers only, so a sender cannot fake it with words in the body. */
export function isBulkMail(message: Message): boolean {
  const h = message.headers;
  return Boolean(h && (h.listId || h.listUnsubscribe || ["bulk", "list", "junk"].includes(h.precedence ?? "") || (h.autoSubmitted && h.autoSubmitted !== "no")));
}

/** True when one of the rule's "except" conditions applies. Exclusions beat every kind of match. */
export function isExcluded(rule: Rule, message: Message): boolean {
  const { notFrom, notSubject } = rule.conditions;
  return Boolean((notFrom && senderMatches(notFrom, message.from.email)) || (notSubject && textMatches(notSubject, message.subject)));
}

export type StaticResult = "match" | "no" | "needs_ai";

/** Case-insensitive match of any comma- or pipe-separated alternative. */
export function textMatches(pattern: string, text: string): boolean {
  const haystack = text.toLowerCase();
  return pattern
    .split(/[,|]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .some((part) => haystack.includes(part));
}

/** Exact address, or an "@domain" suffix. Never a loose substring. */
export function senderMatches(pattern: string, email: string): boolean {
  const address = email.trim().toLowerCase();
  return pattern
    .split(/[,|]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .some((part) => (part.startsWith("@") ? address.endsWith(part) : address === part));
}

/** Does it carry what a rule's `attachment` condition asks for? Null: the provider did not say. */
export const attachmentMatches = (wanted: string, message: Pick<Message, "attachments">): boolean | null =>
  hasAttachment(message, wanted.split(/[,|]/).some((part) => part.trim().toLowerCase() === "any") ? null : wanted);

function conditionResults(conditions: Conditions, message: Message): boolean[] {
  const results: boolean[] = [];
  if (conditions.from) results.push(senderMatches(conditions.from, message.from.email));
  if (conditions.to) results.push(message.to.some((to) => senderMatches(conditions.to!, to)));
  if (conditions.subject) results.push(textMatches(conditions.subject, message.subject));
  if (conditions.body) results.push(textMatches(conditions.body, message.bodyText));
  if (conditions.cc) results.push((message.cc ?? []).some((cc) => senderMatches(conditions.cc!, cc)));
  if (conditions.category) {
    const wanted = conditions.category.split(/[,|]/).map((name) => name.trim().toLowerCase());
    results.push(Boolean(message.senderCategory) && wanted.includes(message.senderCategory!.trim().toLowerCase()));
  }
  if (conditions.mailType === "bulk") results.push(isBulkMail(message));
  if (conditions.mailType === "personal") results.push(!isBulkMail(message));
  // Not reported is not a match, and never read as "has none".
  if (conditions.attachment) results.push(attachmentMatches(conditions.attachment, message) === true);
  if (conditions.calendar) results.push(calendarMatches(conditions.calendar, message));
  return results;
}

/**
 * Decide a rule without a model where possible.
 * - Only static conditions: they decide.
 * - Static conditions plus instructions: with "all" the conditions are a
 *   pre-filter and the model has the final say; with "any" a static hit is enough.
 * - Only instructions: the model decides.
 */
export function evaluateRule(rule: Rule, message: Message): StaticResult {
  if (isExcluded(rule, message)) return "no";
  if (rule.kind === "lead_source" && rule.leadSource) {
    const trusted = rule.leadSource.trustedSenders.some((s) => senderMatches(s, message.from.email));
    if (trusted) return "match";
    return rule.instructions ? "needs_ai" : "no";
  }

  const results = conditionResults(rule.conditions, message);
  const hasInstructions = Boolean(rule.instructions?.trim());

  if (results.length === 0) return hasInstructions ? "needs_ai" : "no";

  const passed = rule.matchMode === "all" ? results.every(Boolean) : results.some(Boolean);
  if (!hasInstructions) return passed ? "match" : "no";
  if (rule.matchMode === "all") return passed ? "needs_ai" : "no";
  return passed ? "match" : "needs_ai";
}

export function patternMatches(pattern: SenderPattern, message: Message): boolean {
  return pattern.field === "from"
    ? senderMatches(pattern.value, message.from.email)
    : textMatches(pattern.value, message.subject);
}
