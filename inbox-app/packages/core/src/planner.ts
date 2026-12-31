import { addressAppearsInMessage, isValidEmail, parseLead, renderLeadTemplate } from "./lead";
import { evaluateRule, isExcluded, patternMatches } from "./match";
import type { ActionType, Lead, Message, ModelUsage, Plan, PlannedAction, PlannerDeps, Rule, RuleMatch, SenderPattern } from "./types";

function addUsage(a: ModelUsage | undefined, b: ModelUsage | undefined): ModelUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  return { model: b.model, tokensIn: a.tokensIn + b.tokensIn, tokensOut: a.tokensOut + b.tokensOut };
}

const byPosition = (a: { rule: Rule }, b: { rule: Rule }) => a.rule.position - b.rule.position;

/**
 * Which rules apply. Rules are walked in order. A rule that matches without a
 * model ends the walk unless it has `continueMatching`. The model is asked at
 * most once, about the rules that fixed checks could not settle:
 * - nothing ended the walk: all of them;
 * - a fixed match ended it: only undecided rules above it that allow others
 *   to match too. With no such rule, no model is called.
 *
 * A rule with its own check (`message.ruleChecks`) is settled by that check
 * when the walk reaches it. Its answer may be a model's, so when it ends the
 * walk every undecided rule above it is still asked about and goes first.
 */
async function matchRules(message: Message, rules: Rule[], patterns: SenderPattern[], deps: PlannerDeps) {
  const ordered = rules.filter((rule) => rule.enabled).sort((a, b) => a.position - b.position);
  const matches: RuleMatch[] = [];
  const undecided: Rule[] = [];
  let ended = false;
  let endedBy: RuleMatch | undefined;
  let usage: ModelUsage | undefined;

  for (const rule of ordered) {
    if (isExcluded(rule, message)) continue;
    const mine = patterns.filter((pattern) => pattern.ruleId === rule.id && patternMatches(pattern, message));
    if (mine.some((pattern) => pattern.exclude)) continue;
    const result = mine.length > 0 ? "match" : evaluateRule(rule, message);
    const check = result === "needs_ai" && Object.hasOwn(message.ruleChecks ?? {}, rule.id) ? await message.ruleChecks![rule.id]!() : undefined;
    if (check && check.outcome !== "undecided") {
      usage = addUsage(usage, check.usage);
      if (check.outcome === "no") continue;
      const match: RuleMatch = { rule, source: check.source, reason: check.reason, confidence: clamp(check.confidence) };
      matches.push(match);
      if (rule.continueMatching) continue;
      ended = true;
      endedBy = match;
      break;
    }
    if (result === "needs_ai") undecided.push(rule);
    if (result !== "match") continue;
    matches.push(
      mine.length > 0
        ? { rule, source: "pattern", reason: `Learned pattern: ${mine[0]!.field} "${mine[0]!.value}"`, confidence: 1 }
        : { rule, source: "static", reason: "Matched the rule's fixed conditions", confidence: 1 },
    );
    if (!rule.continueMatching) {
      ended = true;
      break;
    }
  }

  const candidates = ended && !endedBy ? undecided.filter((rule) => rule.continueMatching) : undecided;
  // Out of budget: keep what matched without a model instead of losing it.
  if (candidates.length === 0 || (deps.modelOff && matches.length > 0)) return { matches, displaced: undefined, reason: "No rule applies", usage };

  const result = await deps.classify(message, candidates);
  // The model may only pick from the candidates it was shown.
  const picks = [{ ruleId: result.ruleId, confidence: result.confidence, reason: result.reason }, ...(result.also ?? [])];
  const chosen = new Map<string, RuleMatch>();
  for (const pick of picks) {
    const rule = candidates.find((candidate) => candidate.id === pick.ruleId);
    if (rule && !chosen.has(rule.id)) chosen.set(rule.id, { rule, source: "model", reason: pick.reason, confidence: clamp(pick.confidence) });
  }
  const main = result.ruleId ? chosen.get(result.ruleId) : undefined;
  // Several picks count only as far as the rules allow: stop after the first one that ends the search.
  // An extra pick may not cut off the model's main choice by sitting above it.
  const accepted: RuleMatch[] = [];
  for (const match of [...chosen.values()].sort(byPosition)) {
    if (main && match !== main && !match.rule.continueMatching && match.rule.position < main.rule.position) continue;
    accepted.push(match);
    if (!match.rule.continueMatching) break;
  }
  // A rule above the one that ended the walk through its own check applies after all, and it ends the search first.
  const displaced = endedBy && accepted.some((match) => !match.rule.continueMatching) ? endedBy : undefined;
  const kept = displaced ? matches.filter((match) => match !== displaced) : matches;
  return {
    displaced,
    matches: [...kept, ...accepted].sort(byPosition), reason: result.reason || "No rule applies", usage: addUsage(usage, result.usage),
  };
}

/** Where the email ends up. Two of these on one email would contradict each other. */
const PLACEMENT: readonly ActionType[] = ["archive", "move_folder", "mark_spam"];
const ANSWER: readonly ActionType[] = ["draft_reply", "reply"];

/** Why an action adds nothing after the ones already planned, or undefined when it should be kept. */
function clash(action: { type: ActionType; params?: Record<string, string> }, planned: PlannedAction[]): string | undefined {
  const kept = planned.filter((other) => !other.dropped);
  const same = (a?: Record<string, string>, b?: Record<string, string>) => JSON.stringify(Object.entries(a ?? {}).sort()).toLowerCase() === JSON.stringify(Object.entries(b ?? {}).sort()).toLowerCase();
  if (ANSWER.includes(action.type) && kept.some((other) => ANSWER.includes(other.type))) return "An earlier action already answers this email";
  if (PLACEMENT.includes(action.type) && kept.some((other) => PLACEMENT.includes(other.type))) return "An earlier action already files this email";
  if (action.type === "send_lead_email" && kept.some((other) => other.type === "send_lead_email")) return "An earlier rule already emails this lead";
  if (action.type === "set_category" && kept.some((other) => other.type === "set_category")) return "An earlier action already sets the category";
  if (kept.some((other) => other.type === action.type && same(other.params, action.params))) return "An earlier action already does this";
  return undefined;
}

/**
 * Turn a message into a plan. Produces no side effects: the executor decides
 * what actually runs. Actions of all matching rules are combined in rule
 * order; a duplicate or contradiction is kept in the plan as `dropped`, so the
 * user can see why it did not run.
 */
export async function planMessage(message: Message, rules: Rule[], patterns: SenderPattern[], deps: PlannerDeps): Promise<Plan> {
  const found = await matchRules(message, rules, patterns, deps);
  let usage = found.usage;
  let reason = found.reason;
  let lead: Lead | undefined;
  const matches: RuleMatch[] = [];
  const actions: PlannedAction[] = [];

  for (const match of [...found.matches, ...(found.displaced ? [found.displaced] : [])]) {
    const { rule } = match;
    // The rule that displaced it may have dropped out below (a lead rule without a lead); then it applies after all.
    if (match === found.displaced && matches.some((other) => !other.rule.continueMatching)) break;
    const own = { ruleId: rule.id };

    if (rule.kind === "lead_source" && rule.leadSource) {
      let mine = parseLead(message) ?? undefined;
      if (!mine && !(deps.modelOff && found.matches.length > 1)) {
        const extracted = await deps.extractLead(message);
        usage = addUsage(usage, extracted.usage);
        mine = extracted.lead ?? undefined;
      }
      if (!mine || !isValidEmail(mine.email) || !addressAppearsInMessage(mine.email, message)) {
        reason = "Lead rule matched but no lead address was found in the email";
        continue; // this rule does not apply after all; others still may
      }
      lead ??= mine;
      const dropped = clash({ type: "send_lead_email" }, actions);
      actions.push({ ...own, type: "send_lead_email", params: { to: mine.email, ...renderLeadTemplate(rule.leadSource.template, mine) }, generated: false, ...(dropped ? { dropped } : {}) });
    }
    matches.push(match);

    for (const action of rule.actions) {
      if (action.type === "send_lead_email") continue; // only produced by lead rules, above
      const timing = action.delayMinutes ? { delayMinutes: action.delayMinutes, ...(action.cancelIf?.length ? { cancelIf: action.cancelIf } : {}) } : {};
      const dropped = clash(action, actions) ?? (action.type === "draft_reply" && deps.modelOff ? "Daily AI budget reached, so no draft was written" : undefined);
      if (dropped) {
        actions.push({ ...own, type: action.type, params: { ...(action.params ?? {}) }, generated: false, dropped });
      } else if (action.type === "draft_reply") {
        const draft = await deps.draftReply(message, action.params?.guidance);
        usage = addUsage(usage, draft.usage);
        actions.push({ ...own, ...timing, type: "draft_reply", params: { body: draft.body }, generated: true });
      } else {
        actions.push({ ...own, ...timing, type: action.type, params: { ...(action.params ?? {}) }, generated: false });
      }
    }
  }

  const first = matches[0];
  if (!first) return { matched: false, reason, usage };
  return { matched: true, ...first, matches, actions, lead, usage };
}

function clamp(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
