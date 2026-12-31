import { addressAppearsInMessage, isValidEmail, parseLead, renderLeadTemplate } from "./lead";
import { evaluateRule, patternMatches } from "./match";
import type {
  DecisionSource,
  Lead,
  Message,
  ModelUsage,
  Plan,
  PlannedAction,
  PlannerDeps,
  Rule,
  SenderPattern,
} from "./types";

function addUsage(a: ModelUsage | undefined, b: ModelUsage | undefined): ModelUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  return { model: b.model, tokensIn: a.tokensIn + b.tokensIn, tokensOut: a.tokensOut + b.tokensOut };
}

/**
 * Turn a message into a plan. Deterministic checks run first; the model is
 * called once, and only for rules that static checks could not settle.
 * Produces no side effects: the executor decides what actually runs.
 */
export async function planMessage(
  message: Message,
  rules: Rule[],
  patterns: SenderPattern[],
  deps: PlannerDeps,
): Promise<Plan> {
  const ordered = rules.filter((rule) => rule.enabled).sort((a, b) => a.position - b.position);
  const candidates: Rule[] = [];
  let usage: ModelUsage | undefined;
  let chosen: { rule: Rule; source: DecisionSource; reason: string; confidence: number } | undefined;

  for (const rule of ordered) {
    const mine = patterns.filter((pattern) => pattern.ruleId === rule.id && patternMatches(pattern, message));
    if (mine.some((pattern) => pattern.exclude)) continue;
    if (mine.length > 0) {
      chosen = { rule, source: "pattern", reason: `Learned pattern: ${mine[0]!.field} "${mine[0]!.value}"`, confidence: 1 };
      break;
    }
    const result = evaluateRule(rule, message);
    if (result === "match") {
      chosen = { rule, source: "static", reason: "Matched the rule's fixed conditions", confidence: 1 };
      break;
    }
    if (result === "needs_ai") candidates.push(rule);
  }

  if (!chosen && candidates.length > 0) {
    const result = await deps.classify(message, candidates);
    usage = addUsage(usage, result.usage);
    // The model may only pick from the candidates it was shown.
    const rule = candidates.find((candidate) => candidate.id === result.ruleId);
    if (rule) chosen = { rule, source: "model", reason: result.reason, confidence: clamp(result.confidence) };
    else return { matched: false, reason: result.reason || "No rule applies", usage };
  }

  if (!chosen) return { matched: false, reason: "No rule applies", usage };

  const { rule } = chosen;
  const actions: PlannedAction[] = [];
  let lead: Lead | undefined;

  if (rule.kind === "lead_source" && rule.leadSource) {
    lead = parseLead(message) ?? undefined;
    if (!lead) {
      const extracted = await deps.extractLead(message);
      usage = addUsage(usage, extracted.usage);
      lead = extracted.lead ?? undefined;
    }
    if (!lead || !isValidEmail(lead.email) || !addressAppearsInMessage(lead.email, message)) {
      return { matched: false, reason: "Lead rule matched but no lead address was found in the email", usage };
    }
    const rendered = renderLeadTemplate(rule.leadSource.template, lead);
    actions.push({ type: "send_lead_email", params: { to: lead.email, ...rendered }, generated: false });
  }

  for (const action of rule.actions) {
    if (action.type === "send_lead_email") continue; // only produced by lead rules, above
    if (action.type === "draft_reply") {
      const draft = await deps.draftReply(message, action.params?.guidance);
      usage = addUsage(usage, draft.usage);
      actions.push({ type: "draft_reply", params: { body: draft.body }, generated: true });
    } else {
      actions.push({ type: action.type, params: { ...(action.params ?? {}) }, generated: false });
    }
  }

  return { matched: true, ...chosen, actions, lead, usage };
}

function clamp(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
