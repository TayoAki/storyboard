import type { RuleDraft } from "@app/db";

/** Helpers shared by the rule proposal editor and the chat cards. No React, no I/O. */

export type DraftAction = RuleDraft["actions"][number];
export type DraftActionType = "label" | "archive" | "mark_read" | "star" | "draft_reply" | "reply" | "forward";

export const ACTION_CHOICES: { type: DraftActionType; label: string; sends?: boolean }[] = [
  { type: "label", label: "Add a label" },
  { type: "archive", label: "Archive" },
  { type: "mark_read", label: "Mark as read" },
  { type: "star", label: "Star" },
  { type: "draft_reply", label: "Draft a reply for me to review" },
  { type: "reply", label: "Send a fixed reply", sends: true },
  { type: "forward", label: "Forward to an address", sends: true },
];

export const TRUST_CHOICES = [
  { value: "suggest", label: "Ask me before every action" },
  { value: "auto_reversible", label: "Do reversible things by itself; ask before sending" },
  { value: "auto_all", label: "Also send by itself when the safety checks pass" },
];

export const splitList = (value?: string | null): string[] => (value ?? "").split(/[,|]/).map((item) => item.trim()).filter(Boolean);
export const joinList = (items: string[]): string => items.join(", ");

const EMAIL = /^\S+@\S+\.\S+$/;
export const isSenderPattern = (value: string): boolean => /^[^\s@]*@[^\s@]+\.[^\s@]+$/.test(value.trim());
export const senderProblem = (value: string): string | null => (isSenderPattern(value) ? null : "Enter an address (name@shop.com) or a domain (@shop.com).");

const or = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);
const and = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const quote = (items: string[]) => items.map((item) => `“${item}”`);

function actionPhrase(action: DraftAction): string {
  const params = action.params ?? {};
  switch (action.type) {
    case "label": return `label it “${params.label || "…"}”`;
    case "archive": return "archive it";
    case "mark_read": return "mark it as read";
    case "star": return "star it";
    case "draft_reply": return "draft a reply for you to review";
    case "reply": return "send your fixed reply to the sender";
    case "forward": return `forward it to ${params.to || "(no address yet)"}`;
    default: return action.type;
  }
}

/** The rule as one or two plain sentences, kept in step with the form as it is edited. */
export function summarize(rule: RuleDraft): string {
  const then = rule.actions.map(actionPhrase);
  if (rule.kind === "lead_source") {
    const senders = rule.leadSource?.trustedSenders ?? [];
    const who = senders.length ? `When ${or(senders)} reports a new lead` : "When your form tool (no sender added yet) reports a new lead";
    const also = rule.instructions ? ` Leads the AI spots in other emails (“${rule.instructions}”) always wait for your approval.` : "";
    const cap = rule.leadSource ? ` At most ${rule.leadSource.dailyCap} a day.` : "";
    return `${who}, email that lead your message${then.length ? `, and ${and(then)}` : ""}.${cap}${also} ${trustSentence(rule)}`;
  }
  const when: string[] = [];
  const from = splitList(rule.conditions.from);
  const to = splitList(rule.conditions.to);
  const subject = splitList(rule.conditions.subject);
  const body = splitList(rule.conditions.body);
  if (from.length) when.push(`is from ${or(from)}`);
  if (to.length) when.push(`was sent to ${or(to)}`);
  if (subject.length) when.push(`has ${or(quote(subject))} in the subject`);
  if (body.length) when.push(`has ${or(quote(body))} in its text`);
  const fixed = when.join(rule.matchMode === "any" ? ", or " : ", and ");
  let condition: string;
  if (fixed && rule.instructions) condition = rule.matchMode === "any" ? `${fixed}, or the AI judges it to be “${rule.instructions}”` : `${fixed}, and the AI agrees it is “${rule.instructions}”`;
  else if (fixed) condition = fixed;
  else if (rule.instructions) condition = `is judged by the AI to be “${rule.instructions}”`;
  else condition = "(no condition yet)";
  return `When an email ${condition}, ${then.length ? and(then) : "(no action yet)"}. ${trustSentence(rule)}`;
}

export const sendsMail = (rule: RuleDraft): boolean => rule.kind === "lead_source" || rule.actions.some((action) => action.type === "forward" || action.type === "reply");

function trustSentence(rule: RuleDraft): string {
  if (rule.trustLevel === "suggest") return "Every action waits for your approval.";
  if (!sendsMail(rule)) return "It runs by itself, and each action can be undone.";
  if (rule.trustLevel === "auto_all") return "It sends by itself when the safety checks pass; sent mail cannot be undone.";
  return "Anything it sends waits for your approval; the rest runs by itself and can be undone.";
}

const TRUST_LABEL: Record<string, string> = Object.fromEntries(TRUST_CHOICES.map((choice) => [choice.value, choice.label]));

/**
 * Every setting of a rule, one per line, in a fixed order. Two rules written
 * this way can be compared line by line to show exactly what a change touches.
 */
export function ruleLines(rule: RuleDraft): string {
  const lines = [`Name: ${rule.name.trim()}`, `Type: ${rule.kind === "lead_source" ? "Lead source" : "Standard rule"}`, `On: ${rule.enabled ? "yes" : "no"}`];
  if (rule.kind === "lead_source") {
    lines.push(`Trusted senders: ${rule.leadSource?.trustedSenders.join(", ") || "(none)"}`);
    if (rule.instructions?.trim()) lines.push(`Also catch leads described as: ${rule.instructions.trim()}`);
    lines.push(`Email subject: ${rule.leadSource?.template.subject ?? ""}`);
    for (const line of (rule.leadSource?.template.body ?? "").split("\n")) lines.push(`Email text: ${line}`);
    lines.push(`Daily cap: ${rule.leadSource?.dailyCap ?? ""}`);
  } else {
    const list = (label: string, value?: string | null) => splitList(value).length && lines.push(`${label}: ${splitList(value).join(", ")}`);
    list("From", rule.conditions.from);
    list("Sent to", rule.conditions.to);
    list("Subject contains", rule.conditions.subject);
    list("Text contains", rule.conditions.body);
    if (rule.instructions?.trim()) lines.push(`The AI decides: ${rule.instructions.trim()}`);
    lines.push(`Conditions: ${rule.matchMode === "any" ? "one is enough" : "all must hold"}`);
  }
  for (const action of rule.actions) {
    const text = action.type === "reply" ? `send this reply: ${action.params?.body ?? ""}` : actionPhrase(action);
    lines.push(`Then: ${text.replace(/\s*\n\s*/g, " / ")}`);
  }
  lines.push(`Trust: ${TRUST_LABEL[rule.trustLevel] ?? rule.trustLevel}`);
  return lines.join("\n");
}

/** What still has to be fixed before the rules API will accept this rule. Empty when it is ready. */
export function problems(rule: RuleDraft): string[] {
  const found: string[] = [];
  if (!rule.name.trim()) found.push("Give the rule a name.");
  if (rule.kind === "lead_source") {
    if (!rule.leadSource?.trustedSenders.length) found.push("Add the address your form tool sends lead notifications from.");
    if (!rule.leadSource?.template.subject.trim()) found.push("Write a subject for the email to the lead.");
    if (!rule.leadSource?.template.body.trim()) found.push("Write the email to the lead.");
  } else {
    if (!rule.actions.length) found.push("Add at least one thing to do.");
    if (!Object.values(rule.conditions).some((value) => value?.trim()) && !rule.instructions?.trim()) found.push("Say which emails the rule is for: a sender, subject words, or a description.");
  }
  for (const action of rule.actions) {
    if (action.type === "label" && !action.params?.label?.trim()) found.push("Give the label a name.");
    if (action.type === "forward" && !EMAIL.test(action.params?.to?.trim() ?? "")) found.push("Add the address to forward to.");
    if (action.type === "reply" && !action.params?.body?.trim()) found.push("Write the reply text.");
  }
  return [...new Set(found)];
}

/** The body for POST /api/rules (create) and PUT /api/rules/[id] (change in place). */
export function toPayload(rule: RuleDraft) {
  const conditions: Record<string, string> = {};
  if (rule.kind === "standard") for (const [key, value] of Object.entries(rule.conditions)) if (value?.trim()) conditions[key] = value.trim();
  return {
    name: rule.name.trim(),
    enabled: rule.enabled,
    kind: rule.kind,
    instructions: rule.instructions?.trim() || null,
    conditions,
    matchMode: rule.matchMode,
    trustLevel: rule.trustLevel,
    actions: rule.actions.map((action) => (action.params && Object.keys(action.params).length ? { type: action.type, params: action.params } : { type: action.type })),
    leadSource: rule.kind === "lead_source" ? rule.leadSource : null,
  };
}

export const EMPTY_LEAD = { trustedSenders: [], template: { subject: "", body: "" }, dailyCap: 20 };
