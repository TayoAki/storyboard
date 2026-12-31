import { splitList } from "../../lib/rule-schema";
import { actionPhrase, type ActionLike } from "./actions";

/** The parts of a rule the summary reads. A saved rule and a draft both fit. */
export type RuleLike = {
  kind?: "standard" | "lead_source";
  instructions?: string | null;
  conditions?: { from?: string; to?: string; subject?: string; body?: string; cc?: string; category?: string; mailType?: string; notFrom?: string; notSubject?: string };
  matchMode?: "all" | "any";
  trustLevel?: "suggest" | "auto_reversible" | "auto_all";
  continueMatching?: boolean;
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
    quoted(conditions.subject).length && `has ${or(quoted(conditions.subject))} in the subject`,
    quoted(conditions.body).length && `has ${or(quoted(conditions.body))} in the text`,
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

export const CONTINUES = "Rules below this one are checked too, even when this one matches";

export function describeRule(rule: RuleLike): { when: string; then: string; trust: string; also?: string } {
  return {
    when: describeWhen(rule), then: describeThen(rule), trust: TRUST_LABEL[rule.trustLevel ?? "auto_reversible"] ?? "",
    ...(rule.continueMatching ? { also: CONTINUES } : {}),
  };
}

/** Every setting of a rule, one per line, in a fixed order, so two versions can be compared line by line. */
export function ruleLines(rule: RuleLike & { name?: string; enabled?: boolean; leadSource?: { trustedSenders: string[]; dailyCap: number; template?: { subject: string; body: string } } | null }): string {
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
    list("Subject contains", conditions.subject);
    list("Text contains", conditions.body);
    if (rule.instructions?.trim()) lines.push(`The AI decides: ${rule.instructions.trim().replace(/\s*\n\s*/g, " / ")}`);
    lines.push(`Conditions: ${rule.matchMode === "any" ? "one is enough" : "all must hold"}`);
    list("Never from", conditions.notFrom);
    list("Never with this in the subject", conditions.notSubject);
  }
  for (const action of rule.actions ?? []) {
    const written = action.type === "reply" ? `: ${action.params?.body ?? ""}` : action.type === "draft_reply" && action.params?.guidance ? `, guidance: ${action.params.guidance}` : "";
    lines.push(`Then: ${(actionPhrase(action) + written).replace(/\s*\n\s*/g, " / ")}`);
  }
  lines.push(`Also check the rules below: ${rule.continueMatching ? "yes" : "no"}`);
  lines.push(`Trust: ${TRUST_LABEL[rule.trustLevel ?? "auto_reversible"] ?? rule.trustLevel}`);
  return lines.join("\n");
}
