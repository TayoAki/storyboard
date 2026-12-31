import { z } from "zod";
import { ACTION_TYPES, paramOf } from "./rule-actions";

/**
 * The one definition of a valid rule. The API validates with it on create and
 * update, and the rule builder runs the same checks in the browser so problems
 * show next to the field that caused them. No imports from the app, so it can
 * be tested on its own.
 */

const ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const DOMAIN = /^@[a-z0-9.-]+\.[a-z]{2,}$/i;

export const isEmail = (value: string) => ADDRESS.test(value.trim()) && value.trim().length <= 254;
/** A full address, or "@domain" for everyone at a domain. */
export const isSenderPattern = (value: string) => isEmail(value) || DOMAIN.test(value.trim());
/** Conditions hold alternatives separated by commas (or |), as the matcher reads them. */
export const splitList = (text: string | null | undefined) => (text ?? "").split(/[,|]/).map((part) => part.trim()).filter(Boolean);

export const SENDER_HELP = "Use a full address like name@example.com, or @example.com for a whole domain.";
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
});

const condition = z.string().max(500, "Keep this under 500 characters.").optional();

export const ruleSchema = z
  .object({
    name: z.string().trim().min(1, "Give the rule a name.").max(80, "Keep the name under 80 characters."),
    enabled: z.boolean().default(true),
    kind: z.enum(["standard", "lead_source"]).default("standard"),
    instructions: z.string().trim().max(2000, "Keep the instructions under 2,000 characters.").nullish(),
    conditions: z.object({ from: condition, to: condition, subject: condition, body: condition, cc: condition, category: condition, mailType: z.enum(["bulk", "personal"]).optional(), notFrom: condition, notSubject: condition }).default({}),
    matchMode: z.enum(["all", "any"]).default("all"),
    continueMatching: z.boolean().default(false),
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
      if (action.type === "label" && !value) issue(["actions", index, "params", "label"], "Enter the label to add.");
      if (action.type === "label" && value.length > 60) issue(["actions", index, "params", "label"], "Keep a label under 60 characters.");
      if (action.type === "set_category" && !value) issue(["actions", index, "params", "category"], "Choose the category to set.");
      if (action.type === "notify" && !value) issue(["actions", index, "params", "channelId"], "Choose which channel to notify.");
      if (action.type === "move_folder" && !value) issue(["actions", index, "params", "folder"], "Enter the folder to move it to.");
      if (action.type === "move_folder" && value.length > 60) issue(["actions", index, "params", "folder"], "Keep a folder name under 60 characters.");
      if (action.cancelIf?.length && !action.delayMinutes) issue(["actions", index, "cancelIf"], "Only a delayed action can be cancelled by what you do.");
      if (action.type === "forward" && !isEmail(value)) issue(["actions", index, "params", "to"], "Enter the one address to forward to, like books@yourcompany.com.");
      if (action.type === "reply" && !value) issue(["actions", index, "params", "body"], "Write the reply to send.");
      if (action.type === "draft_reply" && value.length > 1000) issue(["actions", index, "params", "guidance"], "Keep the guidance under 1,000 characters.");
    });
    const placing = rule.actions.flatMap((action, index) => (["archive", "move_folder", "mark_spam"].includes(action.type) ? [index] : []));
    if (new Set(placing.map((index) => rule.actions[index]!.type)).size > 1) issue(["actions", placing[1]!], "Choose one place for the email: archive it, move it to a folder, or mark it as spam.");
  });

/** What the builder and the API send. */
export type RulePayload = z.input<typeof ruleSchema>;
export type ParsedRule = z.output<typeof ruleSchema>;
export type RuleIssue = { path: string; message: string };

/**
 * The parsed rule in the shape the database stores: only the parameter each
 * action uses, no empty conditions, and no lead settings on a standard rule
 * (or fixed conditions on a lead rule, which never reads them).
 */
export function toRuleInput(rule: ParsedRule) {
  const lead = rule.kind === "lead_source";
  const conditions: Record<string, string> = {};
  if (!lead) for (const [field, value] of Object.entries(rule.conditions)) if (splitList(value).length) conditions[field] = splitList(value).join(", ");
  return {
    name: rule.name,
    enabled: rule.enabled,
    kind: rule.kind,
    instructions: rule.instructions || null,
    conditions,
    matchMode: rule.matchMode,
    trustLevel: rule.trustLevel,
    continueMatching: rule.continueMatching,
    actions: rule.actions.map((action) => {
      const name = paramOf(action.type);
      const timing = action.delayMinutes ? { delayMinutes: action.delayMinutes, ...(action.cancelIf?.length ? { cancelIf: [...new Set(action.cancelIf)] } : {}) } : {};
      const value = name ? action.params?.[name]?.trim() : undefined;
      return name && value ? { type: action.type, params: { [name]: value }, ...timing } : { type: action.type, ...timing };
    }),
    leadSource: lead && rule.leadSource ? { ...rule.leadSource, trustedSenders: rule.leadSource.trustedSenders.map((sender) => sender.toLowerCase()) } : null,
  };
}

/** Validate a payload. On failure: one sentence for a toast, and each problem with the path of its field. */
export function parseRule(input: unknown): { ok: true; rule: ReturnType<typeof toRuleInput> } | { ok: false; error: string; issues: RuleIssue[] } {
  const parsed = ruleSchema.safeParse(input);
  if (parsed.success) return { ok: true, rule: toRuleInput(parsed.data) };
  const issues = parsed.error.issues.map((entry) => ({ path: entry.path.join("."), message: entry.message }));
  return { ok: false, error: [...new Set(issues.map((entry) => entry.message))].join(" "), issues };
}
