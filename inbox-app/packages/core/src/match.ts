import type { Conditions, Message, Rule, SenderPattern } from "./types";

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

function conditionResults(conditions: Conditions, message: Message): boolean[] {
  const results: boolean[] = [];
  if (conditions.from) results.push(senderMatches(conditions.from, message.from.email));
  if (conditions.to) results.push(message.to.some((to) => senderMatches(conditions.to!, to)));
  if (conditions.subject) results.push(textMatches(conditions.subject, message.subject));
  if (conditions.body) results.push(textMatches(conditions.body, message.bodyText));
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
