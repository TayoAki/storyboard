import { blockedDomainsRuleId } from "./blocked-domains";
import { coldRuleId } from "./cold-email";
import { blockRuleId } from "./senders";

/**
 * Rules the app keeps itself. They run like any other rule and have a place in
 * the list, but what they say is decided on their own screen, which would
 * overwrite a change made anywhere else.
 */
export type ManagedRule = { kind: "blocked" | "cold" | "domains"; /** The screen that decides about it. */ screen: string; href: string };

export function managedRule(accountId: string, ruleId: string): ManagedRule | null {
  if (ruleId === blockRuleId(accountId)) return { kind: "blocked", screen: "Senders", href: "/senders" };
  if (ruleId === coldRuleId(accountId)) return { kind: "cold", screen: "Cold email", href: "/cold-email" };
  if (ruleId === blockedDomainsRuleId(accountId)) return { kind: "domains", screen: "Trusted and blocked senders", href: "/security/account/senders" };
  return null;
}
