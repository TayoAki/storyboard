import {
  CALENDAR_CHOICES, canLimit, FILE_KINDS, checkValue, EACH_ON_ITS_OWN, fieldKind, hasBrokenParts, hasParts, MAX_ALLOWED, MAX_FIELD, MAX_INSTRUCTION, maxParts, NEW_RULE_CONVERSATION, partsOf, render, THREAD_SCOPES,
  type Rule,
} from "@app/core";
import { z } from "zod";
import { ACTION_TYPES, paramOf, paramsOf } from "./rule-actions";

/**
 * The one definition of a valid rule. The API validates with it on create and
 * update, and the rule builder runs the same checks in the browser so problems
 * show next to the field that caused them. Pure, so it can be tested on its
 * own; what the AI may fill in comes from the engine (@app/core, fill.ts).
 */

const ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const DOMAIN = /^@[a-z0-9.-]+\.[a-z]{2,}$/i;

export const isEmail = (value: string) => ADDRESS.test(value.trim()) && value.trim().length <= 254;
/** A full address, or "@domain" for everyone at a domain. */
export const isSenderPattern = (value: string) => isEmail(value) || DOMAIN.test(value.trim());
/** Conditions hold alternatives separated by commas (or |), as the matcher reads them. */
export const splitList = (text: string | null | undefined) => (text ?? "").split(/[,|]/).map((part) => part.trim()).filter(Boolean);

export const SENDER_HELP = "Use a full address like name@example.com, or @example.com for a whole domain.";
export const FILE_HELP = "Choose a kind such as pdf or image, or an extension such as .docx.";
/** "any", a kind of file, or an extension with its dot. */
export const isFileCondition = (value: string) => value.toLowerCase() === "any" || (FILE_KINDS as readonly string[]).includes(value.toLowerCase()) || /^\.[a-z0-9]{1,12}$/i.test(value);
/** The same limit as the file library's. */
export const MAX_RULE_FILES = 5;
export const PLACEHOLDERS = ["first_name", "name", "company"] as const;

/** Placeholders in a template that the app does not know, for example {{phone}}. */
export function unknownPlaceholders(text: string): string[] {
  const found = [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]!);
  return [...new Set(found.filter((name) => !(PLACEHOLDERS as readonly string[]).includes(name)))];
}

export { ACTION_TYPES, type RuleActionType } from "./rule-actions";
export const CANCEL_CONDITIONS = ["replied", "starred", "read"] as const;
/** 90 days. The same limit as the engine's. */
export const MAX_DELAY_MINUTES = 90 * 24 * 60;

const actionSchema = z.object({
  type: z.enum(ACTION_TYPES),
  params: z.record(z.string(), z.string().max(5000, "Keep this under 5,000 characters.")).optional(),
  delayMinutes: z.number("Enter a delay.").int("Enter a whole number.").min(0, "A delay cannot be negative.").max(MAX_DELAY_MINUTES, "A delay can be at most 90 days.").optional(),
  cancelIf: z.array(z.enum(CANCEL_CONDITIONS)).max(CANCEL_CONDITIONS.length).optional(),
  allowed: z.array(z.string().trim().min(1, "An allowed value cannot be empty.").max(60, "Keep each allowed value under 60 characters.")).max(MAX_ALLOWED, `At most ${MAX_ALLOWED} allowed values.`).optional()
    .describe("For a label, folder or category with a {{…}} part: the only values the AI may use there."),
});

const condition = z.string().max(500, "Keep this under 500 characters.").optional();
/** Words can be many: the starter rules list them in four languages. */
const words = z.string().max(2000, "Keep this under 2,000 characters.").optional();

export const ruleSchema = z
  .object({
    name: z.string().trim().min(1, "Give the rule a name.").max(80, "Keep the name under 80 characters."),
    enabled: z.boolean().default(true),
    kind: z.enum(["standard", "lead_source"]).default("standard"),
    instructions: z.string().trim().max(2000, "Keep the instructions under 2,000 characters.").nullish(),
    conditions: z.object({ from: condition, to: condition, subject: words, body: words, cc: condition, category: condition, mailType: z.enum(["bulk", "personal"]).optional(), calendar: condition.describe("Calendar mail, by its technical marks: invite, update, cancellation, reply or any. Several separated by commas."),
      attachment: condition.describe(`What is attached: any, or kinds (${FILE_KINDS.join(", ")}) and extensions (.docx), separated by commas. Not met when the mail service does not report attachments.`), notFrom: condition, notSubject: condition }).default({}),
    matchMode: z.enum(["all", "any"]).default("all"),
    continueMatching: z.boolean().default(false),
    threadScope: z.enum(THREAD_SCOPES).optional().describe("Which emails of a conversation the rule looks at: every one, only the first, or until the user has written in it. Left out: until_replied for a new rule, unchanged for an existing one."),
    keepConversation: z.boolean().optional().describe("Once the rule has handled a conversation, later emails in it stay with it without asking the AI again. Left out: true for a new rule, unchanged for an existing one."),
    answerEveryTime: z.boolean().optional().describe("False: at most one reply or draft from this rule per conversation. Left out: false for a new rule, unchanged for an existing one."),
    trustLevel: z.enum(["suggest", "auto_reversible", "auto_all"]).default("auto_reversible"),
    actions: z.array(actionSchema).max(10, "A rule can have at most 10 actions.").default([]),
    leadSource: z
      .object({
        trustedSenders: z.array(z.string().trim().max(200)).min(1, "Add the address your form tool sends lead notifications from.").max(20, "At most 20 trusted senders."),
        template: z.object({
          subject: z.string().trim().min(1, "Write the subject of the email leads will get.").max(200, "Keep the subject under 200 characters."),
          body: z.string().trim().min(1, "Write the email leads will get.").max(5000, "Keep the email under 5,000 characters."),
        }),
        dailyCap: z.number("Enter a number from 1 to 200.").int("Enter a whole number.").min(1, "The daily cap must be at least 1.").max(200, "The daily cap can be at most 200."),
      })
      .nullish(),
  })
  .superRefine((rule, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });

    if (rule.kind === "lead_source") {
      if (!rule.leadSource) issue(["leadSource"], "A lead rule needs trusted senders and an email template.");
      else {
        const bad = rule.leadSource.trustedSenders.find((sender) => !isSenderPattern(sender));
        if (bad !== undefined) issue(["leadSource", "trustedSenders"], `“${bad}” is not a sender. ${SENDER_HELP}`);
        for (const part of ["subject", "body"] as const) {
          const unknown = unknownPlaceholders(rule.leadSource.template[part]);
          if (unknown.length) issue(["leadSource", "template", part], `{{${unknown[0]}}} is not a placeholder. Use {{first_name}}, {{name}} or {{company}}.`);
        }
      }
    } else {
      if (rule.actions.length === 0) issue(["actions"], "Choose at least one thing for the rule to do.");
      const { notFrom: _from, notSubject: _subject, ...picking } = rule.conditions;
      const hasCondition = Object.values(picking).some((value) => splitList(value).length > 0);
      if (!hasCondition && !rule.instructions) issue(["conditions"], "Say which emails this rule is for: add a condition, or describe them for the AI.");
      const kind = splitList(rule.conditions.calendar).find((entry) => !(CALENDAR_CHOICES as readonly string[]).includes(entry.toLowerCase()));
      if (kind !== undefined) issue(["conditions", "calendar"], `“${kind}” is not a kind of calendar mail. Use ${CALENDAR_CHOICES.join(", ")}.`);
      const file = splitList(rule.conditions.attachment).find((entry) => !isFileCondition(entry));
      if (file !== undefined) issue(["conditions", "attachment"], `“${file}” is not a kind of file. ${FILE_HELP}`);
      for (const field of ["from", "to", "cc", "notFrom"] as const) {
        const bad = splitList(rule.conditions[field]).find((entry) => !isSenderPattern(entry));
        if (bad !== undefined) issue(["conditions", field], `“${bad}” is not an address. ${SENDER_HELP}`);
      }
    }

    const seen = new Set<string>();
    rule.actions.forEach((action, index) => {
      const param = paramOf(action.type);
      const value = (param && action.params?.[param]?.trim()) || "";
      const key = action.type === "label" ? `label:${value.toLowerCase()}` : action.type;
      if (seen.has(key)) issue(["actions", index], action.type === "label" ? `The label “${value}” is listed twice.` : "Each action can be used once in a rule.");
      seen.add(key);
      for (const [name, message] of filledProblems(action)) issue(["actions", index, "params", name], message);
      const open = hasParts(value);
      if (action.type === "label" && !value) issue(["actions", index, "params", "label"], "Enter the label to add.");
      if (action.type === "label" && !open && value.length > 60) issue(["actions", index, "params", "label"], "Keep a label under 60 characters.");
      if (action.type === "set_category" && !value) issue(["actions", index, "params", "category"], "Choose the category to set.");
      if (action.type === "notify" && !value) issue(["actions", index, "params", "channelId"], "Choose which channel to notify.");
      if (action.type === "call_tool" && !value) issue(["actions", index, "params", "toolId"], "Choose which saved step to run.");
      if (action.type === "move_folder" && !value) issue(["actions", index, "params", "folder"], "Enter the folder to move it to.");
      if (action.type === "move_folder" && !open && value.length > 60) issue(["actions", index, "params", "folder"], "Keep a folder name under 60 characters.");
      if (action.type === "create_task" && value && !/^ttp_[\w-]{1,80}$/.test(value)) issue(["actions", index, "params", "templateId"], "Choose one of your own task templates.");
      if (action.type === "attach_files") {
        const files = splitList(value);
        if (files.length === 0) issue(["actions", index, "params", "files"], "Choose the files to attach.");
        else if (files.length > MAX_RULE_FILES) issue(["actions", index, "params", "files"], `A rule can attach at most ${MAX_RULE_FILES} files.`);
        else if (files.some((id) => !/^file_[\w-]{1,80}$/.test(id))) issue(["actions", index, "params", "files"], "Choose files from your own library.");
        if (!rule.actions.some((other) => other.type === "draft_reply")) issue(["actions", index], "Files go on a draft. Choose “Draft a reply” as well.");
        if (action.delayMinutes) issue(["actions", index, "delayMinutes"], "Files are added together with the draft. Give the draft the delay instead.");
      }
      if (action.cancelIf?.length && !action.delayMinutes) issue(["actions", index, "cancelIf"], "Only a delayed action can be cancelled by what you do.");
      if (action.type === "forward" && !open && !isEmail(value)) issue(["actions", index, "params", "to"], "Enter the one address to forward to, like books@yourcompany.com.");
      if (action.type === "reply" && !value) issue(["actions", index, "params", "body"], "Write the reply to send.");
      if (action.type === "draft_reply" && value.length > 1000) issue(["actions", index, "params", "guidance"], "Keep the guidance under 1,000 characters.");
    });
    const placing = rule.actions.flatMap((action, index) => (["archive", "move_folder", "mark_spam"].includes(action.type) ? [index] : []));
    if (new Set(placing.map((index) => rule.actions[index]!.type)).size > 1) issue(["actions", placing[1]!], "Choose one place for the email: archive it, move it to a folder, or mark it as spam.");
  });

/**
 * What is wrong with the "{{…}}" parts of an action, by parameter. The AI may
 * fill in only what fill.ts lists; the engine refuses the rest again.
 */
function filledProblems(action: { type: (typeof ACTION_TYPES)[number]; params?: Record<string, string>; allowed?: string[] }): [string, string][] {
  const problems: [string, string][] = [];
  for (const name of paramsOf(action.type)) {
    const text = action.params?.[name] ?? "";
    const kind = fieldKind(action.type, name);
    if (!kind) {
      if (hasParts(text)) problems.push([name, NEVER_FILLED[action.type] ?? "The AI may not fill this in. Write it out in full."]);
      continue;
    }
    if (hasBrokenParts(text)) problems.push([name, "A part for the AI starts with {{ and ends with }}. One of them is missing."]);
    if (!hasParts(text)) {
      if (name === "note" && text.length > MAX_FIELD.note) problems.push([name, "Keep the note under 1,000 characters."]);
      continue;
    }
    const parts = partsOf(text);
    const fixed = render(text, []);
    if (parts.length > maxParts(kind)) problems.push([name, maxParts(kind) === 1 ? "Use one {{ }} part here." : `Use at most ${maxParts(kind)} {{ }} parts here.`]);
    else if (parts.some((part) => !part)) problems.push([name, "Say between {{ and }} what the AI should write there."]);
    else if (parts.some((part) => part.length > MAX_INSTRUCTION)) problems.push([name, `Keep the text between {{ and }} under ${MAX_INSTRUCTION} characters.`]);
    else if (kind === "category" && fixed) problems.push([name, "A category is one of your own, so it cannot have other text around the {{ }} part."]);
    else if ((kind === "label" || kind === "folder") && fixed.length > 20) problems.push([name, "Keep the fixed text around the {{ }} part under 20 characters, to leave room for the AI’s."]);
    if (kind === "label" || kind === "folder") {
      const bad = action.allowed?.map((value) => checkValue(kind, value)).find((checked) => !checked.ok);
      if (bad && !bad.ok) problems.push([name, `One of the allowed values cannot be used: ${bad.problem.replace(/^The AI’s text/, "it")}.`]);
    }
  }
  return problems;
}
const NEVER_FILLED: Record<string, string> = {
  forward: "The AI may never choose who an email goes to. Type the one address to forward to.",
  reply: "The AI may never write text that is sent by itself. Write the reply out in full, or let it write a draft instead.",
  notify: "The AI may never choose a channel. Pick one.",
  create_task: "The AI may never choose the task template. Pick it yourself.",
  attach_files: "The AI may never choose a file. Pick the files yourself.",
};

/** What the builder and the API send. */
export type RulePayload = z.input<typeof ruleSchema>;
export type ParsedRule = z.output<typeof ruleSchema>;
export type RuleIssue = { path: string; message: string };

type ConversationSettings = Pick<Rule, "threadScope" | "keepConversation" | "answerEveryTime">;
/** What was left out is kept from the rule as it is, or gets the default for a new rule. Lead notifications are always taken one by one. */
function conversationOf(rule: ParsedRule, current: ConversationSettings = NEW_RULE_CONVERSATION): Required<ConversationSettings> {
  if (rule.kind === "lead_source") return EACH_ON_ITS_OWN;
  return {
    threadScope: rule.threadScope ?? current.threadScope ?? EACH_ON_ITS_OWN.threadScope,
    keepConversation: rule.keepConversation ?? current.keepConversation ?? EACH_ON_ITS_OWN.keepConversation,
    answerEveryTime: rule.answerEveryTime ?? current.answerEveryTime ?? EACH_ON_ITS_OWN.answerEveryTime,
  };
}

/**
 * The parsed rule in the shape the database stores: only the parameter each
 * action uses, no empty conditions, and no lead settings on a standard rule
 * (or fixed conditions on a lead rule, which never reads them).
 */
export function toRuleInput(rule: ParsedRule, current?: ConversationSettings) {
  const lead = rule.kind === "lead_source";
  const conditions: Record<string, string> = {};
  if (!lead) for (const [field, value] of Object.entries(rule.conditions)) if (splitList(value).length) conditions[field] = field === "calendar" || field === "attachment" ? splitList(value).join(", ").toLowerCase() : splitList(value).join(", ");
  return {
    name: rule.name,
    enabled: rule.enabled,
    kind: rule.kind,
    instructions: rule.instructions || null,
    conditions,
    matchMode: rule.matchMode,
    trustLevel: rule.trustLevel,
    continueMatching: rule.continueMatching,
    ...conversationOf(rule, current),
    actions: rule.actions.map((action) => {
      const timing = action.delayMinutes ? { delayMinutes: action.delayMinutes, ...(action.cancelIf?.length ? { cancelIf: [...new Set(action.cancelIf)] } : {}) } : {};
      const params = Object.fromEntries(paramsOf(action.type).flatMap((name) => (action.params?.[name]?.trim() ? [[name, action.params[name]!.trim()]] : [])));
      const limits = action.allowed?.length && Object.entries(params).some(([name, value]) => hasParts(value) && canLimit(fieldKind(action.type, name)));
      return { type: action.type, ...(Object.keys(params).length ? { params } : {}), ...(limits ? { allowed: [...new Set(action.allowed)] } : {}), ...timing };
    }),
    leadSource: lead && rule.leadSource ? { ...rule.leadSource, trustedSenders: rule.leadSource.trustedSenders.map((sender) => sender.toLowerCase()) } : null,
  };
}

/**
 * Validate a payload. On failure: one sentence for a toast, and each problem
 * with the path of its field. Pass the rule as it is now when changing one:
 * conversation settings the payload leaves out then stay as they are.
 */
export function parseRule(input: unknown, current?: ConversationSettings): { ok: true; rule: ReturnType<typeof toRuleInput> } | { ok: false; error: string; issues: RuleIssue[] } {
  const parsed = ruleSchema.safeParse(input);
  if (parsed.success) return { ok: true, rule: toRuleInput(parsed.data, current) };
  const issues = parsed.error.issues.map((entry) => ({ path: entry.path.join("."), message: entry.message }));
  return { ok: false, error: [...new Set(issues.map((entry) => entry.message))].join(" "), issues };
}
