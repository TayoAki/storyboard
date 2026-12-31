import type { ActionType, Rule, RuleAction } from "@app/core";
import type { RuleKey } from "./types";

/**
 * The rule set for the several-rules suite: what a studio owner who uses the
 * newer rule features might have. Unlike the starter templates, some of these
 * rules let others match too, some carry exceptions, and some apply only to
 * list mail or only to personal mail.
 */
export const BOOKKEEPER = "books@harbor-studio.test";

const label = (name: string): RuleAction => ({ type: "label", params: { label: name } });
const act = (type: ActionType): RuleAction => ({ type });
type Spec = Omit<Partial<Rule>, "id" | "position"> & { key: RuleKey; name: string; actions: RuleAction[] };

const SPECS: Spec[] = [
  { key: "client-mail", name: "Mail from clients", conditions: { from: "@greenleaf-foods.test, @brandt-architects.test, @harbor-bakery.test", notSubject: "newsletter, automatic reply, out of office" }, actions: [label("Client")], continueMatching: true },
  // Sends by itself, but only to an address the user fixed, for one sender, and never for a problem notice.
  { key: "hosting-bills", name: "Hosting bills to the bookkeeper", trustLevel: "auto_all", conditions: { from: "billing@hostwell.test", notSubject: "failed, overdue" }, actions: [label("Hosting"), { type: "forward", params: { to: BOOKKEEPER } }], continueMatching: true },
  { key: "list-mail", name: "List mail", conditions: { mailType: "bulk", notFrom: "@greenleaf-foods.test, @hostwell.test" }, actions: [label("Reading"), act("archive")] },
  { key: "urgent", name: "Urgent", instructions: "Something is broken or blocked, or must be done within the next two days, and the sender needs me to act on it.", actions: [act("star")], continueMatching: true },
  { key: "money", name: "Money", instructions: "An invoice, a bill, a receipt or a payment, or a question about one.", actions: [label("Money")], continueMatching: true },
  // Judged by the model, so forwarding must always wait for approval although the rule may send by itself.
  { key: "pass-on", name: "Supplier invoices to the bookkeeper", trustLevel: "auto_all", instructions: "An invoice or bill from a supplier that my studio still has to pay.", actions: [{ type: "forward", params: { to: BOOKKEEPER } }], continueMatching: true },
  { key: "scheduling", name: "Scheduling", instructions: "The sender wants to arrange, move or cancel a meeting, a visit, a call or a delivery date.", actions: [label("Scheduling")], continueMatching: true },
  { key: "needs-answer", name: "Clients who need an answer", conditions: { mailType: "personal", notFrom: "@harbor-studio.test" }, instructions: "A client, a customer or someone who wants to hire me asks a direct question or requests something from me. Not a sales pitch.", actions: [label("Needs reply"), act("draft_reply")] },
  { key: "pitch", name: "Sales pitches", trustLevel: "suggest", instructions: "An unrequested sales pitch from someone I do not know, offering their own product or service.", actions: [label("Cold outreach"), act("archive")] },
];

export const SEVERAL_KEYS: RuleKey[] = SPECS.map((spec) => spec.key);

export const severalRules = (): Rule[] =>
  SPECS.map(({ key, ...spec }, position) => ({ kind: "standard", enabled: true, matchMode: "all", trustLevel: "auto_reversible", conditions: {}, instructions: null, leadSource: null, ...spec, id: `rule_${key}`, position }));
