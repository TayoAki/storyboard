import { EACH_ON_ITS_OWN, hasParts, MAX_DELAY_MINUTES, NEW_RULE_CONVERSATION, type ThreadScope } from "@app/core";
import { paramOf } from "../../lib/rule-actions";
import { parseRule, splitList, type RulePayload } from "../../lib/rule-schema";
import { fieldFor, OFFERED, valueOf } from "./actions";

export type Timing = { delayMinutes: number; cancelIf: ("replied" | "starred" | "read")[] };
type MailType = "bulk" | "personal";

/** The rule as the builder edits it: one flat object, lists as lists. */
export type RuleDraft = {
  name: string;
  enabled: boolean;
  kind: "standard" | "lead_source";
  instructions: string;
  from: string[];
  to: string[];
  subject: string[];
  body: string[];
  matchMode: "all" | "any";
  trustLevel: "suggest" | "auto_reversible" | "auto_all";
  labels: string[];
  /** The other actions that are chosen, by type, with the value of their one parameter ("" when they have none). */
  chosen: Record<string, string>;
  cc: string[];
  category: string[];
  mailType: MailType | "";
  notFrom: string[];
  notSubject: string[];
  continueMatching: boolean;
  /** Kinds of calendar mail. */
  calendar: string[];
  /** "any", kinds of file and extensions. */
  attachment: string[];
  threadScope: ThreadScope;
  keepConversation: boolean;
  answerEveryTime: boolean;
  /** Text above a forwarded email. */
  note: string;
  /** The only values the AI may use in a "{{…}}" part, by `timingKey`. */
  allowed: Record<string, string[]>;
  /** Actions this version of the app does not offer. Kept exactly as saved, so editing a rule never drops one. */
  otherActions: SavedRule["actions"];
  /** Delays by `timingKey`. An action with no entry runs at once. */
  timing: Record<string, Timing>;
  trustedSenders: string[];
  templateSubject: string;
  templateBody: string;
  dailyCap: number;
};

/** Each label can have a delay and a list of its own; every other action is in a rule once. */
export const timingKey = (type: string, value = "") => (type === "label" ? `label:${value.trim().toLowerCase()}` : type);

const isOffered = (type: string) => (OFFERED as string[]).includes(type);

/** A saved rule, as the API and the database return it. */
export type SavedRule = {
  name: string;
  enabled: boolean;
  kind: "standard" | "lead_source";
  instructions?: string | null;
  conditions: { from?: string; to?: string; subject?: string; body?: string; cc?: string; category?: string; mailType?: string; calendar?: string; attachment?: string; notFrom?: string; notSubject?: string };
  continueMatching?: boolean;
  threadScope?: ThreadScope;
  keepConversation?: boolean;
  answerEveryTime?: boolean;
  matchMode: "all" | "any";
  trustLevel: "suggest" | "auto_reversible" | "auto_all";
  actions: { type: string; params?: Record<string, string>; allowed?: string[]; delayMinutes?: number; cancelIf?: Timing["cancelIf"] }[];
  leadSource?: { trustedSenders: string[]; template: { subject: string; body: string }; dailyCap: number } | null;
};

/** A new rule starts by asking first, so it cannot act before the user has seen it work. */
export function emptyDraft(): RuleDraft {
  return {
    name: "", enabled: true, kind: "standard", instructions: "", from: [], to: [], subject: [], body: [], matchMode: "all",
    trustLevel: "suggest", labels: [], chosen: {}, cc: [], category: [], mailType: "", notFrom: [], notSubject: [],
    continueMatching: false, calendar: [], attachment: [], ...NEW_RULE_CONVERSATION, note: "", allowed: {}, timing: {}, otherActions: [], trustedSenders: [],
    templateSubject: "Thanks for getting in touch, {{first_name}}",
    templateBody: "Hi {{first_name}},\n\nThanks for reaching out. I will be in touch shortly.",
    dailyCap: 20,
  };
}

export function draftFromRule(rule: SavedRule): RuleDraft {
  const base = emptyDraft();
  return {
    ...base,
    name: rule.name,
    enabled: rule.enabled,
    kind: rule.kind,
    instructions: rule.instructions ?? "",
    from: splitList(rule.conditions.from),
    to: splitList(rule.conditions.to),
    subject: splitList(rule.conditions.subject),
    body: splitList(rule.conditions.body),
    matchMode: rule.matchMode,
    trustLevel: rule.trustLevel,
    labels: rule.actions.filter((action) => action.type === "label").map(valueOf).filter(Boolean),
    chosen: Object.fromEntries(rule.actions.filter((action) => action.type !== "label" && isOffered(action.type)).map((action) => [action.type, valueOf(action)])),
    cc: splitList(rule.conditions.cc),
    category: splitList(rule.conditions.category),
    mailType: (rule.conditions.mailType as MailType | undefined) ?? "",
    notFrom: splitList(rule.conditions.notFrom),
    notSubject: splitList(rule.conditions.notSubject),
    continueMatching: rule.continueMatching ?? false,
    calendar: splitList(rule.conditions.calendar),
    attachment: splitList(rule.conditions.attachment),
    threadScope: rule.threadScope ?? EACH_ON_ITS_OWN.threadScope,
    keepConversation: rule.keepConversation ?? EACH_ON_ITS_OWN.keepConversation,
    answerEveryTime: rule.answerEveryTime ?? EACH_ON_ITS_OWN.answerEveryTime,
    note: rule.actions.find((action) => action.type === "forward")?.params?.note ?? "",
    allowed: Object.fromEntries(rule.actions.flatMap((action) => (action.allowed?.length ? [[timingKey(action.type, valueOf(action)), action.allowed]] : []))),
    otherActions: rule.actions.filter((action) => !isOffered(action.type)),
    timing: Object.fromEntries(rule.actions.flatMap((action) => (action.delayMinutes ? [[timingKey(action.type, valueOf(action)), { delayMinutes: action.delayMinutes, cancelIf: action.cancelIf ?? [] }]] : []))),
    trustedSenders: rule.leadSource?.trustedSenders ?? [],
    templateSubject: rule.leadSource?.template.subject ?? base.templateSubject,
    templateBody: rule.leadSource?.template.body ?? base.templateBody,
    dailyCap: rule.leadSource?.dailyCap ?? base.dailyCap,
  };
}

/** Actions run in the order of action-fields.ts: labels first, then tidying, then anything that writes or sends. */
export function payloadFromDraft(draft: RuleDraft): RulePayload {
  const lead = draft.kind === "lead_source";
  const actions: NonNullable<RulePayload["actions"]> = [];
  const add = (type: (typeof OFFERED)[number], value: string) => {
    const param = paramOf(type);
    // A parameter that must be filled in is sent even when empty, so the check names it.
    const text = fieldFor(type).input?.kind === "longtext" ? value : value.trim();
    const params = param && (value.trim() || fieldFor(type).input?.required) ? { params: { [param]: text } } : {};
    if (type === "forward" && draft.note.trim()) Object.assign((params as { params?: Record<string, string> }).params ?? {}, { note: draft.note.trim() });
    const timing = draft.timing[timingKey(type, value)];
    const allowed = hasParts(value) ? draft.allowed[timingKey(type, value)] : undefined;
    actions.push({ type, ...params, ...(allowed?.length ? { allowed } : {}), ...(timing ? { delayMinutes: timing.delayMinutes, ...(timing.cancelIf.length ? { cancelIf: timing.cancelIf } : {}) } : {}) });
  };
  for (const type of OFFERED) {
    if (type === "label") for (const label of draft.labels) add(type, label);
    else if (draft.chosen[type] !== undefined) add(type, draft.chosen[type]);
  }

  const join = (list: string[]) => (list.length ? list.join(", ") : undefined);
  return {
    name: draft.name,
    enabled: draft.enabled,
    kind: draft.kind,
    instructions: draft.instructions.trim() || null,
    conditions: lead ? {} : {
      from: join(draft.from), to: join(draft.to), subject: join(draft.subject), body: join(draft.body), cc: join(draft.cc), category: join(draft.category),
      mailType: draft.mailType || undefined, calendar: join(draft.calendar), attachment: join(draft.attachment), notFrom: join(draft.notFrom), notSubject: join(draft.notSubject),
    },
    matchMode: draft.matchMode,
    trustLevel: draft.trustLevel,
    continueMatching: draft.continueMatching,
    threadScope: draft.threadScope, keepConversation: draft.keepConversation, answerEveryTime: draft.answerEveryTime,
    actions: [...actions, ...(draft.otherActions as typeof actions)],
    leadSource: lead
      ? { trustedSenders: draft.trustedSenders, template: { subject: draft.templateSubject, body: draft.templateBody }, dailyCap: draft.dailyCap }
      : null,
  };
}

/**
 * Field keys the builder shows errors under. An issue on an action is filed
 * under the action's type ("action.forward"), since the builder has one
 * control per action type; everything else keeps its path ("name",
 * "conditions.from", "leadSource.template.body").
 */
export function fieldErrors(payload: RulePayload, issues: { path: string; message: string }[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const match = issue.path.match(/^actions\.(\d+)/);
    const key = match ? `action.${payload.actions?.[Number(match[1])]?.type ?? "unknown"}` : issue.path || "form";
    errors[key] ??= issue.message;
  }
  return errors;
}

export function validateDraft(draft: RuleDraft): Record<string, string> {
  const payload = payloadFromDraft(draft);
  const result = parseRule(payload);
  const errors = result.ok ? {} : fieldErrors(payload, result.issues);
  for (const action of payload.actions ?? []) {
    const wait = action.delayMinutes;
    // An emptied box must not quietly turn into "at once".
    if (wait !== undefined && !(wait >= 1)) errors[`action.${action.type}`] = "Enter how long to wait, or choose “Do it at once”.";
    else if (wait !== undefined && wait > MAX_DELAY_MINUTES) errors[`action.${action.type}`] = "The longest wait is 90 days.";
  }
  return errors;
}
