import type { ActionType, Message, Plan, PlannedAction, PolicyContext, Verdict } from "./types";

export const TIER: Record<ActionType, 1 | 2> = {
  label: 1,
  archive: 1,
  mark_read: 1,
  star: 1,
  draft_reply: 1,
  reply: 2,
  forward: 2,
  send_lead_email: 2,
  move_folder: 1,
  mark_spam: 1,
  add_to_digest: 1,
  set_category: 1,
  // Goes only to a channel the user connected for themselves, so it is not mail to a third party.
  notify: 1,
  call_tool: 2,
};

export type PolicyResult = { verdict: Verdict; reason: string };

/**
 * The single place that decides whether a planned action may run on its own.
 *
 * Hard rules:
 * - Reversible actions run automatically unless the rule is in "suggest" mode
 *   or the model was not confident.
 * - Outbound actions never run on a model's say-so alone: the rule must be
 *   "auto_all", the recipient must come from the rule or the trusted source,
 *   and model-written text is never sent without a human.
 */
export function decideAction(
  action: PlannedAction,
  plan: Extract<Plan, { matched: true }>,
  message: Message,
  ctx: PolicyContext,
): PolicyResult {
  // Each action answers to the rule that asked for it, never to a more trusted rule that matched the same email.
  const owner = action.ruleId ? plan.matches?.find((match) => match.rule.id === action.ruleId) : undefined;
  if (action.ruleId && !owner && action.ruleId !== plan.rule.id) return ask("The rule behind this action could not be identified");
  const { rule, source, confidence } = owner ?? plan;

  if (action.dropped) return skip(action.dropped);

  if (rule.trustLevel === "suggest") return ask("Rule is in suggest mode");

  const unsure = source === "model" && confidence < ctx.confidenceThreshold;

  if (TIER[action.type] === 1) {
    return unsure ? ask(`Model confidence ${confidence.toFixed(2)} is below the threshold`) : apply("Reversible action");
  }

  // Tier 2: outbound.
  if (rule.trustLevel !== "auto_all") return ask("Outbound action and the rule does not allow automatic sending");
  if (action.generated) return ask("Text was written by a model");
  if (source === "model") return ask("Rule was chosen by a model, so outbound actions need approval");

  switch (action.type) {
    case "send_lead_email": {
      if (ctx.leadAlreadyContacted) return skip("This lead was already contacted");
      if (source !== "static") return ask("Lead did not come from a trusted sender");
      if (!message.authPass) return ask("Sender failed authentication checks");
      const cap = rule.leadSource?.dailyCap ?? 0;
      if (ctx.leadsSentToday >= cap) return ask(`Daily cap of ${cap} lead emails reached`);
      return apply("Trusted lead source, fixed template, under daily cap");
    }
    case "forward":
      // A forged sender could otherwise have the app pass a fake invoice on under the user's name.
      if (!message.authPass) return ask("Sender failed authentication checks");
      return action.params.to ? apply("Recipient is fixed in the rule") : ask("No fixed recipient");
    case "reply":
      if (!message.authPass) return ask("Sender failed authentication checks");
      return action.params.body ? apply("Fixed reply text to the original sender") : ask("No fixed reply text");
    default:
      return ask("Outbound action");
  }
}

const apply = (reason: string): PolicyResult => ({ verdict: "apply", reason });
const ask = (reason: string): PolicyResult => ({ verdict: "ask", reason });
const skip = (reason: string): PolicyResult => ({ verdict: "skip", reason });
