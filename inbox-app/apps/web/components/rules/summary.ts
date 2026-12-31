import type { ThreadScope } from "@app/core";
import { splitList } from "../../lib/rule-schema";
import { actionPhrase, type ActionLike } from "./actions";

/** The parts of a rule the summary reads. A saved rule and a draft both fit. */
export type RuleLike = {
  kind?: "standard" | "lead_source";
  instructions?: string | null;
  conditions?: { from?: string; to?: string; subject?: string; body?: string; cc?: string; category?: string; mailType?: string; calendar?: string; attachment?: string; notFrom?: string; notSubject?: string };
  matchMode?: "all" | "any";
  trustLevel?: "suggest" | "auto_reversible" | "auto_all";
  continueMatching?: boolean;
  threadScope?: ThreadScope;
  keepConversation?: boolean;
  answerEveryTime?: boolean;
  actions?: ActionLike[];
  leadSource?: { trustedSenders: string[]; dailyCap: number } | null;
};

export const TRUST_LABEL: Record<string, string> = {
  suggest: "Ask me first",
  auto_reversible: "Do what can be undone; ask before sending",
  auto_all: "Also send on its own when the safety checks pass",
};

export const MAIL_TYPE_TEXT: Record<string, string> = {
  bulk: "is from a mailing list or sent automatically",
  personal: "is not from a mailing list or sent automatically",
};

export const or = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);
export const and = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const quoted = (text: string | undefined) => splitList(text).map((part) => `“${part}”`);
const SHOWN_WORDS = 8;
/** Starter rules list words in four languages: name the first few. */
const someOf = (items: string[]) => (items.length <= SHOWN_WORDS + 2 ? items : [...items.slice(0, SHOWN_WORDS), `${items.length - SHOWN_WORDS} other words`]);

export const CALENDAR_TEXT: Record<string, string> = { invite: "a calendar invitation", update: "a change to a meeting", cancellation: "a cancelled meeting", reply: "a reply to an invitation", any: "any calendar mail" };
export const FILE_TEXT: Record<string, string> = {
  any: "a file", pdf: "a PDF", document: "a document", spreadsheet: "a spreadsheet", presentation: "a presentation", image: "an image", archive: "an archive (zip)", calendar: "a calendar file", audio: "an audio file", video: "a video",
  other: "another kind of file",
};
export const fileNames = (text: string | undefined) => splitList(text).map((part) => FILE_TEXT[part.toLowerCase()] ?? `a ${part} file`);
const calendarNames = (text: string | undefined) => splitList(text).map((part) => CALENDAR_TEXT[part.toLowerCase()] ?? part);

/** " (but never when it is from … )", or nothing. Exceptions beat every kind of match, the AI's included. */
export function describeExceptions(rule: RuleLike): string {
  const { notFrom, notSubject } = rule.conditions ?? {};
  const parts = [
    splitList(notFrom).length && `is from ${or(splitList(notFrom))}`,
    quoted(notSubject).length && `has ${or(quoted(notSubject))} in the subject`,
  ].filter(Boolean) as string[];
  return parts.length ? `, but never when it ${parts.join(" or ")}` : "";
}

/** Which emails the rule is for, as the end of the sentence "When an email …". */
export function describeWhen(rule: RuleLike): string {
  const ai = rule.instructions?.trim();
  if (rule.kind === "lead_source") {
    const senders = rule.leadSource?.trustedSenders ?? [];
    const trusted = senders.length ? `comes from ${or(senders)}` : "comes from a trusted sender (none added yet)";
    return ai ? `${trusted}, or the AI finds a lead in an email from someone else (“${ai}”)` : trusted;
  }
  const conditions = rule.conditions ?? {};
  const parts = [
    splitList(conditions.from).length && `is from ${or(splitList(conditions.from))}`,
    splitList(conditions.to).length && `was sent to ${or(splitList(conditions.to))}`,
    splitList(conditions.cc).length && `was copied to ${or(splitList(conditions.cc))}`,
    quoted(conditions.category).length && `is from a sender in your category ${or(quoted(conditions.category))}`,
    conditions.mailType && MAIL_TYPE_TEXT[conditions.mailType],
    calendarNames(conditions.calendar).length && `is ${or(calendarNames(conditions.calendar))}`,
    fileNames(conditions.attachment).length && `has ${or(fileNames(conditions.attachment))} attached`,
    quoted(conditions.subject).length && `has ${or(someOf(quoted(conditions.subject)))} in the subject`,
    quoted(conditions.body).length && `has ${or(someOf(quoted(conditions.body)))} in the text`,
  ].filter(Boolean) as string[];
  const any = rule.matchMode === "any";
  const fixed = any ? parts.join(", or ") : and(parts);
  const except = describeExceptions(rule);
  if (!parts.length) return ai ? `fits this description, judged by the AI: “${ai}”${except}` : `… (no conditions yet)${except}`;
  if (!ai) return fixed + except;
  return (any ? `${fixed}, or the AI judges that it fits: “${ai}”` : `${fixed}, and the AI agrees that it fits: “${ai}”`) + except;
}

/** What the rule does, as the end of the sentence "Then …". Steps with a delay are kept apart, so it is clear what waits. */
export function describeThen(rule: RuleLike): string {
  const actions = rule.actions ?? [];
  const steps = actions.map(actionPhrase);
  if (rule.kind === "lead_source") steps.unshift(`email the lead your template (at most ${rule.leadSource?.dailyCap ?? 0} a day, each lead once)`);
  if (!steps.length) return "… (no actions yet)";
  return actions.some((action) => action.delayMinutes) ? steps.join("; ") : and(steps);
}

export const SCOPE_TEXT: Record<ThreadScope, string> = {
  every: "Looks at every email of a conversation",
  first: "Only looks at the first email of a conversation",
  until_replied: "Stops looking at a conversation once you have written in it",
};
export const answers = (rule: RuleLike) => (rule.actions ?? []).some((action) => action.type === "reply" || action.type === "draft_reply");

/** How the rule treats a conversation, or nothing when every email is taken on its own. */
export function describeConversation(rule: RuleLike): string | undefined {
  if (rule.kind === "lead_source") return undefined;
  const parts = [
    rule.threadScope && rule.threadScope !== "every" && SCOPE_TEXT[rule.threadScope],
    rule.keepConversation && rule.instructions?.trim() && rule.threadScope !== "first" && "Once it has handled a conversation, later emails in it stay with this rule without asking the AI again",
    rule.answerEveryTime === false && answers(rule) && "Answers at most once per conversation",
  ].filter(Boolean) as string[];
  return parts.length ? parts.join(". ") : undefined;
}

export const CONTINUES = "Rules below this one are checked too, even when this one matches";

export function describeRule(rule: RuleLike): { when: string; then: string; trust: string; also?: string; conversation?: string } {
  const conversation = describeConversation(rule);
  return {
    when: describeWhen(rule), then: describeThen(rule), trust: TRUST_LABEL[rule.trustLevel ?? "auto_reversible"] ?? "",
    ...(rule.continueMatching ? { also: CONTINUES } : {}),
    ...(conversation ? { conversation } : {}),
  };
}

/** Every setting of a rule, one per line, in a fixed order, so two versions can be compared line by line. */
export function ruleLines(rule: RuleLike & { name?: string; enabled?: boolean; leadSource?: { trustedSenders: string[]; dailyCap: number; template?: { subject: string; body: string } } | null }, files?: Record<string, string>): string {
  const lead = rule.kind === "lead_source";
  const conditions = rule.conditions ?? {};
  const lines = [`Name: ${(rule.name ?? "").trim()}`, `Type: ${lead ? "Lead source" : "Standard rule"}`, `On: ${rule.enabled ? "yes" : "no"}`];
  const list = (label: string, value?: string | null) => void (splitList(value).length && lines.push(`${label}: ${splitList(value).join(", ")}`));
  if (lead) {
    lines.push(`Trusted senders: ${rule.leadSource?.trustedSenders.join(", ") || "(none)"}`);
    if (rule.instructions?.trim()) lines.push(`Also catch leads described as: ${rule.instructions.trim()}`);
    lines.push(`Email subject: ${rule.leadSource?.template?.subject ?? ""}`);
    for (const line of (rule.leadSource?.template?.body ?? "").split("\n")) lines.push(`Email text: ${line}`);
    lines.push(`Daily cap: ${rule.leadSource?.dailyCap ?? ""}`);
  } else {
    list("From", conditions.from);
    list("Sent to", conditions.to);
    list("Copied to", conditions.cc);
    list("Sender category", conditions.category);
    if (conditions.mailType) lines.push(`Kind of mail: ${conditions.mailType === "bulk" ? "mailing lists and automatic mail only" : "no mailing lists or automatic mail"}`);
    if (splitList(conditions.calendar).length) lines.push(`Calendar mail: ${calendarNames(conditions.calendar).join(", ")}`);
    if (splitList(conditions.attachment).length) lines.push(`Attached: ${fileNames(conditions.attachment).join(", ")}`);
    list("Subject contains", conditions.subject);
    list("Text contains", conditions.body);
    if (rule.instructions?.trim()) lines.push(`The AI decides: ${rule.instructions.trim().replace(/\s*\n\s*/g, " / ")}`);
    lines.push(`Conditions: ${rule.matchMode === "any" ? "one is enough" : "all must hold"}`);
    list("Never from", conditions.notFrom);
    list("Never with this in the subject", conditions.notSubject);
  }
  for (const action of rule.actions ?? []) {
    const written = action.type === "reply" ? `: ${action.params?.body ?? ""}` : action.type === "draft_reply" && action.params?.guidance ? `, guidance: ${action.params.guidance}` : action.params?.note ? `: ${action.params.note}` : action.type === "attach_files" ? `: ${splitList(action.params?.files).map((id) => (files ? (files[id] ?? "a deleted file") : id)).join(", ")}` : "";
    lines.push(`Then: ${(actionPhrase(action) + written).replace(/\s*\n\s*/g, " / ")}`);
  }
  if (!lead) {
    lines.push(`Emails of a conversation: ${rule.threadScope === "first" ? "only the first" : rule.threadScope === "until_replied" ? "until you have written in it" : "every one"}`);
    lines.push(`Keeps a conversation without asking the AI again: ${rule.keepConversation ? "yes" : "no"}`);
    if (answers(rule)) lines.push(`Replies and drafts: ${rule.answerEveryTime === false ? "once per conversation" : "for every email"}`);
  }
  lines.push(`Also check the rules below: ${rule.continueMatching ? "yes" : "no"}`);
  lines.push(`Trust: ${TRUST_LABEL[rule.trustLevel ?? "auto_reversible"] ?? rule.trustLevel}`);
  return lines.join("\n");
}
