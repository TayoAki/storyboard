import { notifyText } from "./notify-format";
import type { ActionType, RuleAction } from "./types";

/**
 * "{{…}}" fields: parts of a rule's text that the AI writes for each email.
 * What it writes comes from an email anybody can send, so this file decides
 * where it may be used at all and what may be in it.
 */

export type FieldKind = "label" | "folder" | "category" | "note" | "guidance";

/**
 * The only parameters the AI may ever fill in. Recipients, addresses,
 * channels, tools and the text of a reply are not here, and never may be:
 * everything here is either reversible or waits for a person (policy.ts).
 */
export const FILLABLE: Partial<Record<ActionType, Record<string, FieldKind>>> = {
  label: { label: "label" },
  move_folder: { folder: "folder" },
  set_category: { category: "category" },
  forward: { note: "note" },
  draft_reply: { guidance: "guidance" },
};
export const fieldKind = (type: string, param: string): FieldKind | null => {
  const params = Object.hasOwn(FILLABLE, type) ? FILLABLE[type as ActionType]! : {};
  return Object.hasOwn(params, param) ? params[param]! : null;
};
/** Fields whose AI values can be limited to a list. */
export const canLimit = (kind: FieldKind | null) => kind === "label" || kind === "folder" || kind === "category";

export const MAX_INSTRUCTION = 200;
/** Most "{{…}}" parts in one field. A label, folder or category takes one. */
export const maxParts = (kind: FieldKind) => (canLimit(kind) ? 1 : 3);
/** Longest text the AI may put in one part. */
export const MAX_VALUE: Record<FieldKind, number> = { label: 40, folder: 40, category: 60, note: 200, guidance: 200 };
/** Longest whole field, fixed text included. */
export const MAX_FIELD: Record<FieldKind, number> = { label: 60, folder: 60, category: 60, note: 1000, guidance: 1600 };
export const MAX_ALLOWED = 50;
/** New label and folder names the AI may bring into a mailbox in one day. */
export const NEW_NAMES_PER_DAY = 10;

const PART = /\{\{([\s\S]*?)\}\}/g;
/** True when the text holds a "{{…}}" part. */
export const hasParts = (text: string | null | undefined): boolean => /\{\{[\s\S]*?\}\}/.test(text ?? "");
/** Every instruction in the text, in order. */
export const partsOf = (text: string): string[] => [...text.matchAll(PART)].map((match) => match[1]!.replace(/\s+/g, " ").trim());
/** Braces that do not form a pair: somebody meant a field, and would get the text as it stands. */
export const hasBrokenParts = (text: string): boolean => /\{\{|\}\}/.test(text.replace(PART, ""));
/** Put one value in place of each part. */
export function render(template: string, values: readonly string[]): string {
  let index = 0;
  return template.replace(PART, () => values[index++] ?? "").replace(/[^\S\n]+/g, " ").trim();
}

export type FieldRequest = { key: string; kind: FieldKind; instruction: string; /** Choose one of these, exactly. */ allowed?: string[] };
/** By request key. Null: the AI found nothing to put there. */
export type FieldValues = Record<string, string | null>;

/** One field the AI filled in, as it is kept with the action. */
export type FilledField = {
  param: string;
  kind: FieldKind;
  /** The rule's own text, with its "{{…}}" parts. */
  template: string;
  parts: { instruction: string; value: string | null }[];
  /** The whole text as filled in. Null: it could not be, and `problem` says why. */
  result: string | null;
  problem?: string;
  /** What the rule limits it to. */
  allowed?: string[];
  /** The AI brought this label or folder name into the mailbox. */
  newName?: boolean;
};

/** What the app knows for checking values, supplied by the worker. */
export type FieldSupport = {
  /** The user's sender categories. */
  categories(): Promise<string[]>;
  /** The name as the mailbox already has it (it may differ in capitals), or null when it has no such label or folder. */
  existingName(name: string): Promise<string | null>;
  /** How many new names the AI may still bring in today. */
  newNamesLeft(): Promise<number>;
};

const NOTHING = /^(?:|-+|none(?: of (?:these|them))?|n\/?a|null|undefined|unknown|unclear|not (?:known|given|found|available|stated|specified|mentioned|applicable)|\?+)$/i;
/** Names a mailbox keeps for itself. As a label they would fail, or make mail look like something it is not. */
const RESERVED = new Set(["inbox", "spam", "junk", "trash", "bin", "deleted", "sent", "draft", "drafts", "outbox", "archive", "all mail", "starred", "important", "unread", "chat", "chats", "snoozed", "scheduled"]);
const LINK = /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:https?|mailto|javascript|data):|[\w-]+\.[a-z]{2,}\/\S/i;
const ADDRESS = /\S+@\S+/;
const DOMAIN = /(?<![\p{L}\p{N}.-])([\p{L}\p{N}-]{2,})(?:\.[a-z]{2,6}){1,2}(?![\p{L}\p{N}-]|\.[a-z])/gu;
const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'’.,()#+_-]*$/u;

export type FieldCheck = { ok: true; value: string } | { ok: false; problem: string };
const refuse = (problem: string): FieldCheck => ({ ok: false, problem });
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** What the AI wrote, short enough to quote in a reason. */
const quote = (value: string) => `“${notifyText(value, 60)}”`;

/**
 * What the AI wrote for one part, cleaned, or why it cannot be used. `options`
 * are the only values it may be; for a category they must be given.
 */
export function checkValue(kind: FieldKind, raw: unknown, options?: readonly string[]): FieldCheck {
  if (raw !== null && raw !== undefined && typeof raw !== "string" && typeof raw !== "number") return refuse("The AI’s answer could not be used");
  const text = notifyText(String(raw ?? "").normalize("NFKC"), 2000).replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "").trim();
  if (NOTHING.test(text)) return refuse("The AI found nothing in the email to put here");
  if (options || kind === "category") {
    const hit = options?.find((option) => same(option, text));
    if (hit !== undefined) return { ok: true, value: hit.trim() };
    return refuse(kind === "category" && !options?.length ? "You have no sender categories to choose from" : `The AI chose ${quote(text)}, which is not one of the allowed values`);
  }
  if (LINK.test(text)) return refuse("The AI’s text had a link in it");
  if (ADDRESS.test(text)) return refuse("The AI’s text had an email address in it");
  if (kind === "note" || kind === "guidance") {
    const safe = text.replace(/[<>«»{}]+/g, " ").replace(/\s+/g, " ").trim();
    if (!safe) return refuse("The AI found nothing in the email to put here");
    return [...safe].length > MAX_VALUE[kind] ? refuse(`The AI’s text was longer than ${MAX_VALUE[kind]} characters`) : { ok: true, value: safe };
  }
  // "booking.com" is a company to the reader and a link to a mail app: keep the name.
  return checkName(kind, text.replace(DOMAIN, "$1"), MAX_VALUE[kind]);
}

function checkName(kind: "label" | "folder", text: string, max: number, separators = false): FieldCheck {
  if ([...text].length > max) return refuse(`${quote(text)} is longer than ${max} characters`);
  if (!(separators ? text.split("/").every((part) => NAME.test(part.trim())) : NAME.test(text))) return refuse(`${quote(text)} has characters a ${kind} name may not have`);
  if (RESERVED.has(text.toLowerCase())) return refuse(`${quote(text)} is a name the mailbox uses itself`);
  return { ok: true, value: text };
}

/**
 * A person's change to a filled field before approving. The same limits hold
 * as for the AI, so an approval cannot put in what the rule rules out.
 */
export function checkEdit(field: FilledField, raw: string, categories: readonly string[]): FieldCheck {
  const text = raw.normalize("NFKC").trim();
  if (field.kind === "guidance") return refuse("Edit the draft itself instead.");
  if (field.kind === "note") {
    if ([...text].length > MAX_FIELD.note) return refuse(`Keep the note under ${MAX_FIELD.note} characters.`);
    return text.split("\n").some((line) => notifyText(line, 5000) !== line.replace(/\s+/g, " ").trim()) ? refuse("The note has invisible characters in it. Type it again.") : { ok: true, value: text };
  }
  if (!text) return refuse("Enter a value, or reject the action.");
  if (field.kind === "category") {
    const hit = categories.find((name) => same(name, text));
    if (!hit || (field.allowed && !field.allowed.some((name) => same(name, hit)))) return refuse(`${quote(text)} is not one of the categories this rule may use.`);
    return { ok: true, value: hit };
  }
  if (field.allowed) {
    const hit = field.allowed.map((value) => render(field.template, [value])).find((value) => same(value, text));
    return hit ? { ok: true, value: hit } : refuse(`${quote(text)} is not one of the values this rule allows.`);
  }
  if (LINK.test(text) || ADDRESS.test(text)) return refuse(`A ${field.kind} name cannot have a link or an address in it.`);
  const checked = checkName(field.kind, text, MAX_FIELD[field.kind], field.template.includes("/"));
  return checked.ok ? checked : refuse(`${checked.problem}.`);
}

export type FillIn = { action: number; param: string; kind: FieldKind | null; template: string; allowed?: string[] };
/** Every field of a rule's actions with a "{{…}}" part. `kind` null: one the AI may not touch. */
export function fieldsToFill(actions: readonly RuleAction[]): FillIn[] {
  return actions.flatMap((action, index) =>
    Object.entries(action.params ?? {}).flatMap(([param, template]) =>
      hasParts(template) ? [{ action: index, param, kind: fieldKind(action.type, param), template, ...(action.allowed?.length ? { allowed: action.allowed } : {}) }] : [],
    ),
  );
}
/** Shown when a rule somehow holds a "{{…}}" part where none may be. */
export const NOT_FILLABLE = "The AI may never write a recipient, a channel or the text of a reply, so this was not done";
