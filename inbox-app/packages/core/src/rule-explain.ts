import { evaluateRule, isBulkMail, isExcluded, patternMatches, type StaticResult } from "./match";
import type { Conditions, Message, Rule, SenderPattern } from "./types";

/** What a rule was checked against. `sender` is the trusted-sender list of a lead rule. */
export type CheckField = keyof Conditions | "sender";
export type ConditionCheck = {
  field: CheckField;
  /** What the rule asks for, as stored. */
  wanted: string;
  /** What the email has. Never the body text. */
  found: string;
  /** Null: this part of the email could not be read, so it was not checked. */
  ok: boolean | null;
};

export type RuleStep = {
  rule: Rule;
  /**
   * match: fixed conditions or a learned pattern decide it. no: they rule it out.
   * ai: only the AI can say. off: the rule is off. unknown: depends on something that could not be read.
   */
  outcome: "match" | "no" | "ai" | "off" | "unknown";
  /** Why, when it is not plainly the conditions below. */
  by?: "exclusion" | "learned_never" | "learned_always";
  pattern?: SenderPattern;
  checks: ConditionCheck[];
  /**
   * reached: the rule is looked at. stopped: an earlier rule's fixed match ended the search.
   * skipped_ai: only the AI could decide it, and a rule further down matched by fixed conditions first.
   */
  walk: "reached" | "stopped" | "skipped_ai";
  /** The rule whose match ended the search, for the last two. */
  endedBy?: string;
};

const PICKING = ["from", "to", "cc", "subject", "body", "category", "mailType"] as const;

function found(field: CheckField, message: Message): string {
  switch (field) {
    case "from": case "notFrom": case "sender": return message.from.email;
    case "to": return message.to.join(", ") || "(nobody)";
    case "cc": return (message.cc ?? []).join(", ") || "(nobody)";
    case "subject": case "notSubject": return message.subject || "(no subject)";
    case "category": return message.senderCategory ?? "(no category)";
    case "mailType": return isBulkMail(message) ? "bulk" : "personal";
    case "body": return "";
  }
}

/** One condition on its own, judged by the matcher itself so the two can never disagree. */
const alone = (rule: Rule, conditions: Conditions, message: Message) =>
  evaluateRule({ ...rule, kind: "standard", leadSource: null, instructions: null, matchMode: "all", conditions }, message) === "match";

function checksFor(rule: Rule, message: Message, unreadable: ReadonlySet<CheckField>): ConditionCheck[] {
  const { conditions } = rule;
  const check = (field: CheckField, wanted: string, ok: () => boolean): ConditionCheck =>
    unreadable.has(field) ? { field, wanted, found: "", ok: null } : { field, wanted, found: found(field, message), ok: ok() };
  const checks: ConditionCheck[] = [];
  if (conditions.notFrom) checks.push(check("notFrom", conditions.notFrom, () => !isExcluded({ ...rule, conditions: { notFrom: conditions.notFrom } }, message)));
  if (conditions.notSubject) checks.push(check("notSubject", conditions.notSubject, () => !isExcluded({ ...rule, conditions: { notSubject: conditions.notSubject } }, message)));
  if (rule.kind === "lead_source" && rule.leadSource) {
    const wanted = rule.leadSource.trustedSenders.join(", ");
    checks.push(check("sender", wanted, () => alone(rule, { from: wanted }, message)));
    return checks;
  }
  for (const field of PICKING) {
    const wanted = conditions[field];
    if (wanted) checks.push(check(field, wanted, () => alone(rule, { [field]: wanted }, message)));
  }
  return checks;
}

/** The rule's own logic over already-judged checks. Kept equal to `evaluateRule` by a test. */
function combine(rule: Rule, checks: ConditionCheck[], unknownAs: boolean): StaticResult {
  const passes = (check: ConditionCheck) => check.ok ?? unknownAs;
  if (checks.some((check) => (check.field === "notFrom" || check.field === "notSubject") && !passes(check))) return "no";
  const picking = checks.filter((check) => check.field !== "notFrom" && check.field !== "notSubject").map(passes);
  const ai = Boolean(rule.instructions?.trim());
  if (picking.length === 0) return ai ? "needs_ai" : "no";
  if (rule.kind === "lead_source" && rule.leadSource) return picking[0] ? "match" : ai ? "needs_ai" : "no";
  const passed = rule.matchMode === "all" ? picking.every(Boolean) : picking.some(Boolean);
  if (!ai) return passed ? "match" : "no";
  return rule.matchMode === "all" ? (passed ? "needs_ai" : "no") : passed ? "match" : "needs_ai";
}

function judge(rule: Rule, message: Message, patterns: SenderPattern[], unreadable: ReadonlySet<CheckField>): Pick<RuleStep, "outcome" | "by" | "pattern" | "checks"> {
  const checks = checksFor(rule, message, unreadable);
  if (!rule.enabled) return { outcome: "off", checks };
  if (checks.some((check) => (check.field === "notFrom" || check.field === "notSubject") && check.ok === false)) return { outcome: "no", by: "exclusion", checks };
  const mine = patterns.filter((pattern) => pattern.ruleId === rule.id && patternMatches(pattern, message));
  const never = mine.find((pattern) => pattern.exclude);
  if (never) return { outcome: "no", by: "learned_never", pattern: never, checks };
  if (mine[0]) return { outcome: "match", by: "learned_always", pattern: mine[0], checks };
  const result = combine(rule, checks, true);
  if (result !== combine(rule, checks, false)) return { outcome: "unknown", checks };
  return { outcome: result === "needs_ai" ? "ai" : result, checks };
}

/**
 * Walk the rules in order for one email, as the planner would, without asking
 * a model: what each fixed check found, and where the search ended.
 * `unreadable` names what could not be loaded; a rule that depends on it is
 * "unknown" rather than guessed. `ownCheck` lists rules the app settles with a
 * check of their own when the search reaches them.
 */
export function explainRules(message: Message, rules: Rule[], patterns: SenderPattern[], unreadable: Iterable<CheckField> = [], ownCheck: string[] = []): RuleStep[] {
  const missing = new Set(unreadable);
  const steps: RuleStep[] = [...rules].sort((a, b) => a.position - b.position).map((rule) => ({ rule, ...judge(rule, message, patterns, missing), walk: "reached" as const }));
  const end = steps.findIndex((step) => step.outcome === "match" && !step.rule.continueMatching);
  if (end < 0) return steps;
  const endedBy = steps[end]!.rule.id;
  return steps.map((step, index) => {
    if (step.outcome === "off") return step;
    if (index > end) return { ...step, walk: "stopped", endedBy };
    if (index < end && step.outcome === "ai" && !step.rule.continueMatching && !ownCheck.includes(step.rule.id)) return { ...step, walk: "skipped_ai", endedBy };
    return step;
  });
}
