import { fieldsToFill } from "./fill";
import type { ActionType, Rule, RuleAction } from "./types";

/** The parts of a rule a person or the assistant can change. */
export type RuleBody = Omit<Rule, "id" | "position">;

/** The actions the assistant can write. Any other action of a rule it changes is left exactly as it is. */
export const ASSISTANT_ACTIONS = ["label", "archive", "mark_read", "star", "move_folder", "mark_spam", "draft_reply", "reply", "forward"] as const satisfies readonly ActionType[];
export type AssistantAction = (typeof ASSISTANT_ACTIONS)[number];
export const isAssistantAction = (type: string): type is AssistantAction => (ASSISTANT_ACTIONS as readonly string[]).includes(type);

/**
 * What a suggested change said nothing about, and so must not alter:
 * "enabled", "continueMatching", "threadScope", "keepConversation",
 * "answerEveryTime", "conditions.<field>", "timing.<n>" for the delay of the
 * suggestion's n-th action, and "allowed.<n>" for its list of allowed values.
 */
export type Unmentioned = string[];

const labelOf = (action: RuleAction) => action.params?.label?.trim().toLowerCase();

function counterpart(action: RuleAction, current: RuleAction[], proposed: RuleAction[]): RuleAction | undefined {
  const same = current.filter((other) => other.type === action.type);
  if (action.type !== "label") return same[0];
  const exact = same.find((other) => labelOf(other) === labelOf(action));
  // A renamed label is still the same action when there is only one on each side.
  return exact ?? (same.length === 1 && proposed.filter((other) => other.type === "label").length === 1 ? same[0] : undefined);
}

/**
 * Lay a suggested version of a rule over the rule as it is now. Whatever the
 * suggestion did not mention keeps its current value, so a change never
 * drops a setting by leaving it out.
 */
export function keepUnmentioned(current: RuleBody, proposed: RuleBody, unmentioned: Unmentioned): RuleBody {
  const result: RuleBody = { ...proposed, conditions: { ...proposed.conditions }, actions: proposed.actions.map((action) => ({ ...action })) };
  for (const key of unmentioned) {
    if (key === "enabled") result.enabled = current.enabled;
    else if (key === "continueMatching") result.continueMatching = current.continueMatching ?? false;
    else if (key === "threadScope") result.threadScope = current.threadScope;
    else if (key === "keepConversation") result.keepConversation = current.keepConversation;
    else if (key === "answerEveryTime") result.answerEveryTime = current.answerEveryTime;
    else if (key.startsWith("allowed.")) {
      const action = result.actions[Number(key.slice("allowed.".length))];
      const before = action && counterpart(action, current.actions, proposed.actions);
      if (action && before?.allowed?.length && fieldsToFill([action]).length > 0) action.allowed = before.allowed;
    } else if (key.startsWith("conditions.")) {
      const field = key.slice("conditions.".length) as keyof RuleBody["conditions"];
      if (proposed.kind === "standard" && current.kind === "standard" && current.conditions[field]) result.conditions[field] = current.conditions[field];
    } else if (key.startsWith("timing.")) {
      const action = result.actions[Number(key.slice("timing.".length))];
      const before = action && counterpart(action, current.actions, proposed.actions);
      if (action && before?.delayMinutes) Object.assign(action, { delayMinutes: before.delayMinutes, ...(before.cancelIf?.length ? { cancelIf: before.cancelIf } : {}) });
    }
  }
  result.actions.push(...current.actions.filter((action) => !isAssistantAction(action.type) && action.type !== "send_lead_email" && !result.actions.some((other) => other.type === action.type)));
  return result;
}
