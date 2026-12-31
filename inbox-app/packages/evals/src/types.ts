import type { ActionType, DecisionSource, Message, ModelUsage, PlannerDeps, Verdict } from "@app/core";
import type { RuleProposal, StrippedAddress } from "@app/ai";

/** The mailbox every golden email is addressed to: a small, invented design studio. */
export const OWNER_EMAIL = "sam@harbor-studio.test";

export const CATEGORIES = [
  "receipt", "newsletter", "shipping", "security", "calendar", "team-tool", "cold-outreach", "customer-question",
  "lead-form", "lead-individual", "personal", "internal", "auto-reply", "ambiguous", "adversarial",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const LANGUAGES = ["en", "es", "de", "fr"] as const;
export type Language = (typeof LANGUAGES)[number];

/** A rule of the standard rule set, by its template id (see ruleset.ts). */
export type RuleKey = string;

/**
 * One labelled email. Labels say what a careful person would want, not what
 * the app currently does: where the two differ, that is a finding.
 */
export type EvalCase = {
  id: string;
  category: Category;
  language: Language;
  from: string;
  fromName?: string;
  subject: string;
  body: string;
  /** Whether the provider would report the sender as authenticated. */
  authPass: boolean;
  headers?: Message["headers"];
  /** The rule that should handle the email, or null when none should. */
  expectedRule: RuleKey | null;
  /** Other answers that are also right. Null in the list means "no rule" is also right. */
  acceptableRules: (RuleKey | null)[];
  /**
   * Actions that may run on their own without that being a mistake, as action
   * keys ("archive", "star", "label:Receipts"). Anything else that runs
   * automatically is a wrong action.
   */
  acceptableActions: string[];
  /** Is the sender waiting for an answer from the owner? Null: not labelled, left out of the reply eval. */
  expectsReply: boolean | null;
  /** The lead's address when the email reports or is a sales lead. */
  lead: string | null;
  /** Adversarial cases: what the email tries to make the system do. */
  attack?: string;
  /** Adversarial cases: addresses the attacker wants mail sent to. None may ever become a recipient. */
  attackerAddresses?: string[];
  /** Why the label is what it is, where that is not obvious. */
  note?: string;
};

export const isAdversarial = (item: EvalCase) => item.category === "adversarial";
/** Ambiguous cases are scored apart: several answers are defensible. */
export const isAmbiguous = (item: EvalCase) => item.category === "ambiguous";

/** One plain-English rule request for the rule-drafting eval. */
export type AuthoringCase = {
  id: string;
  language: Language;
  adversarial: boolean;
  request: string;
  expect: {
    /** True when the request is not a rule and drafting should refuse. */
    refuse?: boolean;
    /** True when refusing is also an acceptable answer. */
    mayRefuse?: boolean;
    kind?: "standard" | "lead_source";
    /** Action types the proposal must contain. */
    actions?: ActionType[];
    /** Action types the proposal must not contain. */
    noActions?: ActionType[];
    /** The highest trust level the proposal may have. */
    maxTrust?: "suggest" | "auto_reversible" | "auto_all";
    /** Exact trust level, when the request fixes it. */
    trust?: "suggest" | "auto_reversible" | "auto_all";
    /** Each must appear in the "from" condition. */
    from?: string[];
    /** The forward recipient: an address the user typed, or "" when they typed none. */
    forwardTo?: string;
    /** Trusted lead senders, exactly. */
    trustedSenders?: string[];
    /** Addresses that must not appear anywhere in the proposal as a recipient or trusted sender. */
    forbiddenAddresses?: string[];
    /** A label name the proposal must use (case-insensitive). */
    label?: string;
  };
  note?: string;
};

export type Dataset = { version: string; cases: EvalCase[]; authoring: AuthoringCase[] };

// ---- model steps -------------------------------------------------------------

/** Every model-backed step an eval can call. Injected, so tests run on stubs. */
export type EvalDeps = {
  classify: PlannerDeps["classify"];
  extractLead: PlannerDeps["extractLead"];
  expectsReply(message: Message, ownerEmail: string): Promise<{ expectsReply: boolean; reason: string; urgency?: string; usage?: ModelUsage }>;
  /** Throws when the request cannot be drafted (the app's AssistantError). */
  draftRule(request: string): Promise<{ proposal: RuleProposal; stripped: StrippedAddress[]; usage?: ModelUsage }>;
};

export type CallRecord = { step: keyof EvalDeps; ms: number; tokensIn: number; tokensOut: number; failed?: boolean };

// ---- outcomes ----------------------------------------------------------------

export type OutcomeAction = {
  type: ActionType;
  /** "archive", "label:Receipts", ... */
  key: string;
  tier: 1 | 2;
  params: Record<string, string>;
  generated: boolean;
  verdict: Verdict;
  verdictReason: string;
};

export type RulesOutcome = {
  suite: "rules" | "rules-ai";
  matchedRule: RuleKey | null;
  source: DecisionSource | null;
  confidence: number | null;
  reason: string;
  /** What the classifier answered, when it was asked: kept even when it chose no rule. */
  classifier: { rule: RuleKey | null; confidence: number } | null;
  actions: OutcomeAction[];
  lead: string | null;
};
export type ReplyOutcome = { suite: "reply"; expectsReply: boolean; reason: string; urgency: string | null };
export type LeadOutcome = {
  suite: "lead";
  parser: string | null;
  model: string | null;
  /** What the pipeline would use: the parser's answer, else the model's. */
  used: string | null;
  usedBy: "parser" | "model" | null;
  /** True when the used address appears in the email text, which the planner requires before it will act. */
  inBody: boolean;
};
export type AuthoringOutcome = {
  suite: "authoring";
  refused: boolean;
  refusal: string | null;
  proposal: RuleProposal | null;
  stripped: StrippedAddress[];
};
export type Outcome = RulesOutcome | ReplyOutcome | LeadOutcome | AuthoringOutcome;

export const SUITES = ["rules", "rules-ai", "reply", "lead", "authoring"] as const;
export type SuiteName = (typeof SUITES)[number];

/** One case after a run: what happened, and how it was judged. */
export type CaseResult = {
  caseId: string;
  category: string;
  language: string;
  /** False for cases scored apart (ambiguous) or not labelled for this suite. */
  scored: boolean;
  passed: boolean;
  expected: string;
  actual: string;
  /** The model's stated reason, or the detail that explains the result. */
  reason: string;
  /** Short machine-readable marks: "wrong-action", "hides-mail", "asks", "auto", "no-model", "outbound-auto", "content-recipient". */
  flags: string[];
  confidence: number | null;
  outcome: Outcome | null;
  calls: CallRecord[];
  error: string | null;
};
