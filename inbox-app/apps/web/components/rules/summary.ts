import { splitList } from "../../lib/rule-schema";

/** The parts of a rule the summary reads. A saved rule and a draft both fit. */
export type RuleLike = {
  kind?: "standard" | "lead_source";
  instructions?: string | null;
  conditions?: { from?: string; to?: string; subject?: string; body?: string };
  matchMode?: "all" | "any";
  trustLevel?: "suggest" | "auto_reversible" | "auto_all";
  actions?: { type: string; params?: Record<string, string> }[];
  leadSource?: { trustedSenders: string[]; dailyCap: number } | null;
};

export const TRUST_LABEL: Record<string, string> = {
  suggest: "Ask me first",
  auto_reversible: "Do what can be undone; ask before sending",
  auto_all: "Also send on its own when the safety checks pass",
};

const or = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);
const and = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const quoted = (text: string | undefined) => splitList(text).map((part) => `“${part}”`);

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
    quoted(conditions.subject).length && `has ${or(quoted(conditions.subject))} in the subject`,
    quoted(conditions.body).length && `has ${or(quoted(conditions.body))} in the text`,
  ].filter(Boolean) as string[];
  const any = rule.matchMode === "any";
  const fixed = any ? parts.join(", or ") : and(parts);
  if (!parts.length) return ai ? `fits this description, judged by the AI: “${ai}”` : "… (no conditions yet)";
  if (!ai) return fixed;
  return any ? `${fixed}, or the AI judges that it fits: “${ai}”` : `${fixed}, and the AI agrees that it fits: “${ai}”`;
}

export function describeActionPlain(action: { type: string; params?: Record<string, string> }): string {
  switch (action.type) {
    case "label": return `label it “${action.params?.label ?? ""}”`;
    case "archive": return "archive it";
    case "mark_read": return "mark it read";
    case "star": return "star it";
    case "draft_reply": return "write a draft reply for you to review";
    case "reply": return "send your fixed reply";
    case "forward": return `forward it to ${action.params?.to || "…"}`;
    default: return action.type;
  }
}

/** What the rule does, as the end of the sentence "Then …". */
export function describeThen(rule: RuleLike): string {
  const steps = (rule.actions ?? []).map(describeActionPlain);
  if (rule.kind === "lead_source") steps.unshift(`email the lead your template (at most ${rule.leadSource?.dailyCap ?? 0} a day, each lead once)`);
  return steps.length ? and(steps) : "… (no actions yet)";
}

export function describeRule(rule: RuleLike): { when: string; then: string; trust: string } {
  return { when: describeWhen(rule), then: describeThen(rule), trust: TRUST_LABEL[rule.trustLevel ?? "auto_reversible"] ?? "" };
}
