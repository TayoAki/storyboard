import { hasParts, keepUnmentioned, MAX_DELAY_MINUTES } from "@app/core";
import type { RuleDraft, RuleProposal } from "@app/db";
import { paramOf, type RuleActionType } from "../../lib/rule-actions";
import { isSenderPattern, parseRule, splitList } from "../../lib/rule-schema";
import { cannotBeUndone, fieldFor, OFFERED } from "../rules/actions";
import { CONTINUES, describeConversation, describeThen, describeWhen, ruleLines } from "../rules/summary";

/** Helpers shared by the rule proposal editor and the chat cards. No React, no I/O. The words come from components/rules, so both screens say the same. */

export { ruleLines, splitList };
export type DraftAction = RuleDraft["actions"][number];

export const TRUST_CHOICES = [
  { value: "suggest", label: "Ask me before every action" },
  { value: "auto_reversible", label: "Do reversible things by itself; ask before sending" },
  { value: "auto_all", label: "Also send by itself when the safety checks pass" },
];

export const joinList = (items: string[]): string => items.join(", ");
export const senderProblem = (value: string): string | null => (isSenderPattern(value) ? null : "Enter an address (name@shop.com) or a domain (@shop.com).");

const isPlace = (type: string) => Boolean(fieldFor(type).place);
/** What can still be added: every other action once, and one place for the email to go. */
export const addable = (actions: RuleDraft["actions"]): RuleActionType[] =>
  OFFERED.filter((type) => (type !== "attach_files" || actions.some((action) => action.type === "draft_reply")) && (type === "label" || (!actions.some((action) => action.type === type) && !(isPlace(type) && actions.some((action) => isPlace(action.type))))));

export function newAction(type: RuleActionType): DraftAction {
  const param = paramOf(type);
  return param && (type === "label" || fieldFor(type).input?.required) ? { type, params: { [param]: "" } } : { type };
}

/** The rule as a few plain sentences, kept in step with the form as it is edited. */
export function summarize(rule: RuleDraft): string {
  const also = rule.continueMatching ? ` ${CONTINUES}.` : "";
  const conversation = describeConversation(rule);
  return `When an email ${describeWhen(rule)}: ${describeThen(rule)}.${conversation ? ` ${conversation}.` : ""}${also} ${trustSentence(rule)}`;
}

export const sendsMail = (rule: RuleDraft): boolean => rule.kind === "lead_source" || rule.actions.some((action) => cannotBeUndone(action.type));

function trustSentence(rule: RuleDraft): string {
  if (rule.trustLevel === "suggest") return "Every action waits for your approval.";
  if (!sendsMail(rule)) return rule.actions.some((action) => fieldFor(action.type).noUndo) ? "It runs by itself. Everything but the notification can be undone." : "It runs by itself, and each action can be undone.";
  if (rule.trustLevel === "auto_all") return "It sends by itself when the safety checks pass; sent mail cannot be undone.";
  return "Anything it sends waits for your approval; the rest runs by itself and can be undone.";
}

/** What still has to be fixed before the rules API will accept this rule. Empty when it is ready. The API runs the same checks. */
export function problems(rule: RuleDraft): string[] {
  const result = parseRule(toPayload(rule));
  const found = result.ok ? [] : result.issues.map((issue) => issue.message);
  if (rule.actions.some((action) => action.delayMinutes !== undefined && !(action.delayMinutes >= 1 && action.delayMinutes <= MAX_DELAY_MINUTES))) found.push("Enter how long to wait, from 1 minute to 90 days, or choose “Do it at once”.");
  return [...new Set(found)];
}

/** The body for POST /api/rules (create) and PUT /api/rules/[id] (change in place). `via` has the rule's history say where the change came from. */
export function toPayload(rule: RuleDraft) {
  const conditions: Record<string, string> = {};
  if (rule.kind === "standard") for (const [key, value] of Object.entries(rule.conditions)) if (value?.trim()) conditions[key] = value.trim();
  return {
    via: "assistant" as const,
    name: rule.name.trim(),
    enabled: rule.enabled,
    kind: rule.kind,
    instructions: rule.instructions?.trim() || null,
    conditions,
    matchMode: rule.matchMode,
    continueMatching: rule.continueMatching ?? false,
    // Left out when the suggestion is from before these settings: the API then keeps what the rule has, or uses the default for a new one.
    ...(rule.threadScope ? { threadScope: rule.threadScope } : {}),
    ...(rule.keepConversation !== undefined ? { keepConversation: rule.keepConversation } : {}),
    ...(rule.answerEveryTime !== undefined ? { answerEveryTime: rule.answerEveryTime } : {}),
    trustLevel: rule.trustLevel,
    actions: rule.actions.map((action) => ({
      type: action.type,
      ...(action.params && Object.keys(action.params).length ? { params: action.params } : {}),
      ...(action.allowed?.length && Object.values(action.params ?? {}).some(hasParts) ? { allowed: action.allowed } : {}),
      ...(action.delayMinutes ? { delayMinutes: action.delayMinutes, ...(action.cancelIf?.length ? { cancelIf: action.cancelIf } : {}) } : {}),
    })),
    leadSource: rule.kind === "lead_source" ? rule.leadSource : null,
  };
}

/**
 * The rule as it would be after a suggested change: the suggestion laid over
 * the rule as it is now, so nothing it left unsaid is lost. A suggestion from
 * before `unmentioned` was stored is treated as having said nothing about the
 * settings that did not exist then.
 */
export function applySuggestion(current: RuleDraft, proposal: RuleProposal & { unmentioned?: string[] }): RuleDraft {
  const unmentioned = proposal.unmentioned ?? [
    "enabled", "continueMatching", "threadScope", "keepConversation", "answerEveryTime", ...["cc", "category", "mailType", "calendar", "attachment", "notFrom", "notSubject"].map((field) => `conditions.${field}`), ...proposal.rule.actions.map((_, index) => `timing.${index}`),
  ];
  return keepUnmentioned(current, proposal.rule, unmentioned);
}

/** The assistant's notes about a change, without "I guessed …" about an address the rule already has. */
export function notesFor(current: RuleDraft, notes: string[]): string[] {
  const known = new Set(Object.values(current.conditions).flatMap((value) => splitList(value)).map((value) => value.toLowerCase()));
  return notes.filter((note) => {
    const guessed = /^I guessed the [a-z -]+ (\S.*?)\. Check it/.exec(note)?.[1];
    return !guessed || !splitList(guessed).every((address) => known.has(address.toLowerCase()));
  });
}

export const EMPTY_LEAD = { trustedSenders: [], template: { subject: "", body: "" }, dailyCap: 20 };
