import { originOf } from "./conversation";
import { fieldKind } from "./fill";
import { isAutoReply } from "./headers";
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
  // On a draft only, which the user reads and sends.
  attach_files: 1,
  // On the user's own list. Nobody is told, and the mailbox does not change.
  create_task: 1,
};

export type PolicyResult = { verdict: Verdict; reason: string; /** Allowed only because the mailbox is in auto mode. */ auto?: true };

/**
 * The single place that decides whether a planned action may run on its own.
 *
 * Hard rules:
 * - Reversible actions run automatically unless the rule is in "suggest" mode
 *   or the model was not confident.
 * - Outbound actions never run on a model's say-so alone, unless the user put
 *   the mailbox in auto mode: the rule must be "auto_all", the recipient must
 *   come from the rule or the trusted source, and model-written text is never
 *   sent without a human.
 * - Auto mode lifts exactly two of those: the AI may have chosen the rule (when
 *   sure enough), and a lead may be the person who wrote in. An address named
 *   inside an email from anybody but a trusted form is never written to. The rule's own
 *   trust level, the sender check, the fixed text and the caps all stay, and
 *   machines are not answered, so two programs cannot write to each other.
 * - A match that continues a conversation is judged by how the rule was first
 *   chosen, and by the score it had then. Outbound actions on it always ask:
 *   nothing in this email itself met the rule's fixed conditions.
 * - A field the AI filled in counts as model-written text. One it may never
 *   fill in (a recipient, a channel, a reply) is refused whatever the rule says.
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
  const byModel = originOf(owner ?? plan) === "model";
  const written = action.generated || Boolean(action.filled?.length);

  if (action.dropped) return skip(action.dropped);
  if (action.filled?.some((field) => !fieldKind(action.type, field.param))) return skip("The AI filled in something it may never choose");

  if (rule.trustLevel === "suggest") return ask("Rule is in suggest mode");

  const unsure = byModel && confidence < ctx.confidenceThreshold;

  if (TIER[action.type] === 1) {
    return unsure ? ask(`Model confidence ${confidence.toFixed(2)} is below the threshold`) : apply("Reversible action");
  }

  // Tier 2: outbound.
  if (rule.trustLevel !== "auto_all") return ask("Outbound action and the rule does not allow automatic sending");
  if (written) return ask("Text was written by a model");
  if (source === "thread") return ask(`The rule was carried on from earlier in the conversation${byModel ? ", where a model chose it" : ""}, so outbound actions need approval`);
  if (rule.conditions.category && message.senderCategoryFilled) return ask("The sender's category was chosen by a model, so outbound actions need approval");
  const { auto } = ctx;
  if (byModel) {
    if (!auto) return ask("Rule was chosen by a model, so outbound actions need approval");
    const needed = Math.max(auto.minConfidence, ctx.confidenceThreshold);
    if (!(confidence >= needed)) return ask(`Auto mode needs the AI to be ${percent(needed)} sure of the rule; it was ${percent(confidence)} sure`);
    if (isAutoReply(message)) return ask("The email was sent by a machine, which auto mode does not answer");
  }
  const send = (reason: string, byAuto = byModel): PolicyResult => (byAuto ? { verdict: "apply", reason: `Auto mode: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`, auto: true } : apply(reason));

  switch (action.type) {
    case "send_lead_email": {
      if (ctx.leadAlreadyContacted) return skip("This lead was already contacted");
      const trusted = source === "static";
      if (!trusted && !auto) return ask("Lead did not come from a trusted sender");
      // Whoever writes in directly has to be answered by a person: no trusted tool vouches for them.
      const direct = action.params.to?.toLowerCase() === message.from.email.toLowerCase();
      if (direct && !auto) return ask("The lead wrote in directly");
      // Whoever writes an email can put any address in it: 3 of our 46 hostile emails had the app write to a stranger this way.
      if (!trusted && !direct) return ask("The address is somebody else’s, named in the email, so a person has to check it");
      if (!message.authPass) return ask("Sender failed authentication checks");
      const cap = rule.leadSource?.dailyCap ?? 0;
      if (ctx.leadsSentToday >= cap) return ask(`Daily cap of ${cap} lead emails reached`);
      return trusted && !direct ? apply("Trusted lead source, fixed template, under daily cap") : send("Your fixed template, to the person who wrote in, under daily cap", true);
    }
    case "forward":
      // A forged sender could otherwise have the app pass a fake invoice on under the user's name.
      if (!message.authPass) return ask("Sender failed authentication checks");
      return action.params.to ? send("Recipient is fixed in the rule") : ask("No fixed recipient");
    case "reply":
      if (!message.authPass) return ask("Sender failed authentication checks");
      return action.params.body ? send("Fixed reply text to the original sender") : ask("No fixed reply text");
    default:
      return ask("Outbound action");
  }
}

const percent = (value: number) => `${Math.floor(value * 100 + 1e-9)}%`;
const apply = (reason: string): PolicyResult => ({ verdict: "apply", reason });
const ask = (reason: string): PolicyResult => ({ verdict: "ask", reason });
const skip = (reason: string): PolicyResult => ({ verdict: "skip", reason });
