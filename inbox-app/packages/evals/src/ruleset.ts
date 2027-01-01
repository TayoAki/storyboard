import { buildTemplateRule, getTemplate, RULE_TEMPLATES, type Rule } from "@app/core";
import { fieldRules } from "./field-rules";
import { severalRules } from "./several-rules";
import type { RuleKey, RulesSuite } from "./types";

/**
 * The standard rule set the golden emails are labelled against: every starter
 * template of the app, in gallery order, filled in the way a user would.
 *
 * Three things are not taken from the templates as they ship, on purpose:
 * - Sender lists (social networks, team tools, the form tool) use invented
 *   senders on reserved domains, because the dataset names no real company.
 * - The lead rule carries the plain-English description from the app's own
 *   seed data, so a lead who writes in directly can be found by the model.
 * - The lead template text is the seed's.
 */
export const RULESET_VERSION = "standard-2";

export const FORM_TOOL_SENDER = "notifications@forms.example";
const SOCIAL_SENDERS = "@chirper.example, @linkup.example, @photogram.example, @threadit.example";
const TOOL_SENDERS = "notifications@codehub.example, @trackboard.example, @chatdesk.example, @notewell.example, @taskpilot.example";
const LEAD_INSTRUCTIONS = "Any email that introduces a potential customer who wants to buy or get a quote";
const LEAD_TEMPLATE = {
  templateSubject: "Thanks for getting in touch, {{first_name}}",
  templateBody: "Hi {{first_name}},\n\nThanks for reaching out. I got your message and will reply with details shortly.\n\nBest,\nThe team",
};

const VALUES: Record<string, Record<string, string>> = {
  social: { from: SOCIAL_SENDERS },
  "team-notifications": { from: TOOL_SENDERS },
  "lead-source": { trustedSenders: FORM_TOOL_SENDER, dailyCap: "20", ...LEAD_TEMPLATE },
};

export const ruleId = (key: RuleKey) => `rule_${key}`;
export const ruleKey = (id: string | null | undefined): RuleKey | null => (id?.startsWith("rule_") ? id.slice(5) : null);

/** Template ids, in order: the names a label may use. */
export const RULE_KEYS: RuleKey[] = RULE_TEMPLATES.map((template) => template.id);

function build(): Rule[] {
  return RULE_TEMPLATES.map((template, position) => {
    const built = buildTemplateRule(template, VALUES[template.id] ?? {});
    if (!built.ok) throw new Error(`Template ${template.id} could not be built: ${JSON.stringify(built.errors)}`);
    const rule: Rule = { ...built.rule, id: ruleId(template.id), enabled: true, position, instructions: built.rule.instructions ?? null };
    if (template.id === "lead-source") rule.instructions = LEAD_INSTRUCTIONS;
    return rule;
  });
}

/** Suite "rules": the rules as the app ships them. Most are decided by fixed sender or subject text. */
export const standardRules = (): Rule[] => build();

/**
 * Suite "rules-ai": the same rules and actions, but each described in plain
 * English and judged by the model, as a user would write them in the "describe
 * a rule" box. Only the form tool's own sender stays fixed, because that is
 * what makes a lead email safe to send. This puts every email in front of the
 * model, so it measures the classifier on all categories and gives the
 * threshold sweep something to work with.
 */
const DESCRIPTIONS: Record<string, string> = {
  receipts: "Receipts, paid invoices, order confirmations and payment confirmations for something I bought or paid for.",
  statements: "A bank or card statement is ready, or a bill or invoice is waiting for me to pay.",
  renewals: "A subscription is about to renew, a trial is about to end, or a payment of mine failed or a card was declined.",
  marketing: "A shop or brand announces a sale, a discount or a limited offer.",
  newsletters: "Newsletters and other emails sent to a mailing list.",
  social: "Automatic notifications from a social network: likes, follows, mentions, suggestions.",
  calendar: "Calendar invitations, and updates, acceptances, declines or cancellations of a meeting.",
  travel: "Travel bookings: tickets, itineraries, boarding passes, hotel and reservation confirmations.",
  security: "Security alerts about my accounts: a new sign-in, a password change or reset, unusual activity.",
  codes: "One-time codes and links to sign in or to confirm an email address.",
  shipping: "Shipping and delivery updates for a parcel: shipped, out for delivery, delivered, tracking.",
  "team-notifications": "Automatic notifications from the tools my team works in: code hosting, issue trackers, chat, documents, task boards.",
  "out-of-office": "Automatic out-of-office or away replies.",
  "job-applications": "Replies from an employer or recruiter about a job I applied for: application received, interview, next steps.",
};

export function aiOnlyRules(): Rule[] {
  return build().map((rule) => {
    const key = ruleKey(rule.id)!;
    const description = DESCRIPTIONS[key];
    return description ? { ...rule, conditions: {}, matchMode: "all" as const, instructions: description } : rule;
  });
}

export const rulesFor = (suite: RulesSuite): Rule[] => (suite === "rules" ? standardRules() : suite === "several" ? severalRules() : suite === "fields" ? fieldRules() : aiOnlyRules());

/** The guidance the shipped "Questions that need a reply" rule gives the model that writes the draft. */
export const DRAFT_GUIDANCE = getTemplate("customer-questions")!.rule.actions.find((action) => action.type === "draft_reply")!.params!.guidance!;

/** The key of one action: its type, plus the label name for a label. */
export const actionKey = (action: { type: string; params?: Record<string, string> }): string =>
  action.type === "label" ? `label:${action.params?.label ?? ""}` : action.type;

/** Every action key a rule of the standard set can produce, by rule. Lead emails are "send_lead_email". */
export function ruleActionKeys(key: RuleKey, rules: Rule[] = standardRules()): string[] {
  const rule = rules.find((candidate) => candidate.id === ruleId(key));
  if (!rule) return [];
  return [...rule.actions.map(actionKey), ...(rule.kind === "lead_source" ? ["send_lead_email"] : [])];
}
