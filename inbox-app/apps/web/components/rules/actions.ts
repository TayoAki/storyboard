import { TIER, describeTiming, hasParts, type ActionType } from "@app/core";
import { ACTION_LABEL, showParts } from "../../lib/labels";
import { ACTION_TYPES, paramOf, paramsOf, type RuleActionType } from "../../lib/rule-actions";
import { ACTION_FIELDS, type ActionField } from "./action-fields";

/** Reads action-fields.ts. No React, no I/O. */

export type ActionLike = { type: string; params?: Record<string, string>; allowed?: readonly string[]; delayMinutes?: number; cancelIf?: readonly string[] };

const plainName = (type: string) => ACTION_LABEL[type] ?? type.replaceAll("_", " ");

/** The words and control for an action. One that nobody described yet gets its plain name, and a text box when it has a parameter. */
export function fieldFor(type: string): ActionField {
  const known = ACTION_FIELDS[type];
  if (known) return known;
  const name = plainName(type);
  const param = (ACTION_TYPES as string[]).includes(type) ? paramOf(type as RuleActionType) : null;
  return { label: name, phrase: name.charAt(0).toLowerCase() + name.slice(1), ...(param ? { input: { kind: "text", label: name } } : {}) };
}

/** Every action a rule may use, described ones first and in the order of action-fields.ts. */
export const OFFERED: RuleActionType[] = [
  ...(Object.keys(ACTION_FIELDS).filter((type) => (ACTION_TYPES as string[]).includes(type)) as RuleActionType[]),
  ...ACTION_TYPES.filter((type) => !(type in ACTION_FIELDS)),
];

export const valueOf = (action: ActionLike): string => {
  const param = (ACTION_TYPES as string[]).includes(action.type) ? paramOf(action.type as RuleActionType) : null;
  return (param && action.params?.[param]) || "";
};
/** An action of tier 2 leaves the mailbox, so it cannot be undone. */
export const cannotBeUndone = (type: string): boolean => TIER[type as ActionType] === 2;

/** Does the AI write a part of this action for each email? */
export const isFilled = (action: ActionLike): boolean => (ACTION_TYPES as string[]).includes(action.type) && paramsOf(action.type as RuleActionType).some((name) => hasParts(action.params?.[name]));

/** The value as words, and what the text of the action leaves out: the list the AI must choose from, and a forward's note. */
const fill = (text: string, action: ActionLike) => {
  const note = action.type === "forward" && action.params?.note?.trim() ? `, with ${hasParts(action.params.note) ? "a note the AI helps write" : "your note"}` : "";
  const list = action.allowed?.length && isFilled(action) ? ` (one of ${action.allowed.map((value) => `“${value}”`).join(", ")})` : "";
  const files = action.type === "attach_files" ? ` (${valueOf(action).split(",").filter((id) => id.trim()).length || "no"} chosen)` : "";
  return text.replaceAll("{value}", showParts(valueOf(action).trim()) || "…") + list + note + files;
};

/** "archive it after 3 days, unless you replied to it by then". */
export const actionPhrase = (action: ActionLike): string => fill(fieldFor(action.type).phrase, action) + describeTiming(action);

/** "Archive the email after 3 days". For the trust explanation. */
export function actionSentence(action: ActionLike): string {
  const field = fieldFor(action.type);
  return fill(field.does ?? field.phrase.charAt(0).toUpperCase() + field.phrase.slice(1), action) + describeTiming(action);
}

export type Choice = { value: string; label: string };
/** The choices in an API answer: `{ choices: [{ value, label }] }`, or a list of things with an id and a name under `key`. Null when it is neither. */
export function choicesIn(data: Record<string, unknown> | null | undefined, key?: string): Choice[] | null {
  const list = data?.[key ?? "choices"];
  if (!Array.isArray(list)) return null;
  return key ? list.map((entry) => ({ value: String(entry.id), label: String(entry.name) })) : (list as Choice[]);
}
