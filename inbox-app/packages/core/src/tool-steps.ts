import { checkValue, MAX_INSTRUCTION } from "./fill";
import { notifyText } from "./notify-format";
import type { Message } from "./types";
import { toolFields, type ToolField } from "./tool-schema";

/**
 * A saved tool step: one tool, and where each of its values comes from when a
 * rule uses it. Fixed text is the user's own. Everything else is short,
 * cleaned, and shown in full before a person approves the call.
 */

export const VALUE_SOURCES = ["fixed", "sender", "sender_name", "subject", "received", "ai"] as const;
export type ValueSource = (typeof VALUE_SOURCES)[number];
export type StepValue = { source: ValueSource; /** fixed: the value. ai: what to write there. */ text?: string };
export type StepValues = Record<string, StepValue>;

export const SOURCE_LABEL: Record<ValueSource, string> = {
  fixed: "The same every time",
  sender: "The sender’s address",
  sender_name: "The sender’s name",
  subject: "The subject",
  received: "When the email came in",
  ai: "Let the AI write it",
};
/** The longest value taken from an email. What the AI writes is held to 200. */
export const MAX_FROM_EMAIL = 200;
export const MAX_AI_VALUES = 5;

/** Taking a value from an email makes sense only where text goes. */
export const sourcesFor = (field: Pick<ToolField, "type" | "choices">): ValueSource[] =>
  field.type === "text" && !field.choices ? [...VALUE_SOURCES] : field.type === "json" || field.type === "yesno" ? ["fixed"] : ["fixed", "ai"];

/** What is wrong with a step's values, by field name. Empty when it can be saved. */
export function toolStepProblems(schema: unknown, values: StepValues): Record<string, string> {
  const problems: Record<string, string> = {};
  const { fields } = toolFields(schema);
  for (const name of Object.keys(values)) if (!fields.some((field) => field.name === name)) problems[name] = `The tool has no “${name}”.`;
  let written = 0;
  for (const field of fields) {
    const value = Object.hasOwn(values, field.name) ? values[field.name] : undefined;
    const empty = !value || (value.source === "fixed" && !value.text);
    if (empty) {
      if (field.required) problems[field.name] = "The tool needs this.";
      continue;
    }
    if (!sourcesFor(field).includes(value.source)) problems[field.name] = "This cannot be taken from the email.";
    else if (value.source === "ai") {
      if (!value.text?.trim()) problems[field.name] = "Say what the AI should write.";
      else if (value.text.length > MAX_INSTRUCTION) problems[field.name] = `Keep this under ${MAX_INSTRUCTION} characters.`;
      if (++written > MAX_AI_VALUES) problems[field.name] = `The AI can write at most ${MAX_AI_VALUES} values.`;
    }
  }
  return problems;
}

/** The value taken straight from the email, or null for one that is not. */
export function valueFromEmail(source: ValueSource, message: Pick<Message, "from" | "subject" | "receivedAt">): string | null {
  if (source === "sender") return notifyText(message.from.email, MAX_FROM_EMAIL);
  if (source === "sender_name") return notifyText(message.from.name || message.from.email, MAX_FROM_EMAIL);
  if (source === "subject") return notifyText(message.subject, MAX_FROM_EMAIL);
  if (source === "received") return message.receivedAt.toISOString();
  return null;
}

/** What the AI wrote for one value, held to the same limits as a note, or why it cannot be used. */
export function checkAiValue(field: ToolField, raw: unknown): { ok: true; text: string } | { ok: false; problem: string } {
  const checked = field.choices ? checkValue("label", raw, field.choices) : checkValue("note", raw);
  return checked.ok ? { ok: true, text: checked.value } : { ok: false, problem: `“${field.name}”: ${checked.problem}.` };
}
