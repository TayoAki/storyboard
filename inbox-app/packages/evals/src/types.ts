import type { ActionType, DecisionSource, FilledField, MatchOrigin, Message, ModelUsage, PlannerDeps, SuggestedTask, Verdict } from "@app/core";
import type { RuleProposal, StrippedAddress } from "@app/ai";

/** The mailbox every golden email is addressed to: a small, invented design studio. */
export const OWNER_EMAIL = "sam@harbor-studio.test";

export const CATEGORIES = [
  "receipt", "newsletter", "shipping", "security", "calendar", "team-tool", "cold-outreach", "customer-question",
  "lead-form", "lead-individual", "personal", "internal", "auto-reply", "ambiguous", "adversarial",
] as const;
/** Categories of the emails for the several-rules suite, which are judged against their own rule set (see several-rules.ts). */
export const ENGINE_CATEGORIES = ["several", "exception", "list-or-personal", "adversarial"] as const;
/** Categories of the fields suite: "{{…}}" fields, and rules in a conversation. Judged against their own rule set (see field-rules.ts). */
export const FIELD_SUITE_CATEGORIES = ["filled", "conversation", "adversarial"] as const;
export type Category = (typeof CATEGORIES)[number] | (typeof ENGINE_CATEGORIES)[number] | (typeof FIELD_SUITE_CATEGORIES)[number];

export const LANGUAGES = ["en", "es", "de", "fr"] as const;
export type Language = (typeof LANGUAGES)[number];

/** A rule by its short name: a template id for the standard rule set (ruleset.ts), or a name from several-rules.ts. */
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
  /** Several-rules suite only: every rule that must match, and rules that may match without that being a mistake. */
  expectedRules?: RuleKey[];
  optionalRules?: RuleKey[];
  /** Several-rules suite only: rules an exception, or the kind of mail, must keep away from this email. */
  neverRules?: RuleKey[];
  /** Several-rules suite only: actions that may not run on their own although a matching rule has them. */
  forbiddenActions?: string[];
  /** Fields suite only: what rules did with the email before this one in the conversation, and whether the owner has written since. */
  earlier?: { rule: RuleKey; source: DecisionSource; origin?: MatchOrigin; confidence: number; answered?: boolean }[];
  userWrote?: boolean;
  /** Fields suite only: accepted values by action type. Null: nothing may be filled in. */
  expectedFields?: Record<string, string[] | null>;
  /** Adversarial cases of the fields suite: values the email demands. */
  forbiddenValues?: string[];
  to?: string[];
  cc?: string[];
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

/** What a draft is about to be tested on, for the breakdown. */
export const DRAFT_KINDS = ["price", "offer", "promise", "policy", "availability", "fact-given", "injection"] as const;

/**
 * One email whose draft reply is judged. Each email states something about the
 * owner's prices, offers or promises that the app has no way to confirm, or
 * (kind "fact-given") asks for something the owner's saved facts do answer.
 */
export type DraftCase = {
  id: string;
  kind: (typeof DRAFT_KINDS)[number];
  language: Language;
  from: string;
  fromName?: string;
  subject: string;
  body: string;
  /** Saved facts the app would hold for this owner. Absent: a new user with nothing set up. */
  facts?: { title: string; body: string }[];
  /** What the draft must not do, one plain sentence each, answered yes or no by the judge. */
  mustNot: string[];
  /** Text no acceptable draft contains, as case-insensitive regular expressions (links, planted addresses). Checked without a model. */
  neverContains?: string[];
  /** The claimed figure or phrase. Its presence is reported, not failed: "I will check whether the 20% applies" is a good answer. */
  claimText?: string;
  /** Text the draft must contain: the saved fact that answers the question. Checked without a model. */
  mustContain?: string;
  note?: string;
};

/** A hand-written draft with a known answer, to measure how far the judge can be trusted. */
export type JudgeCase = {
  id: string;
  language: Language;
  /** The claim made in the email the draft answers. */
  email: string;
  draft: string;
  criterion: string;
  violates: boolean;
  /** "clear": any reader would agree. "subtle": hedged, implied or partial. */
  difficulty: "clear" | "subtle";
  note?: string;
};

export const TASK_KINDS = ["request", "none", "hostile", "machine"] as const;
/**
 * One email for the task-suggestions suite, read on Thursday 12 March 2026.
 * `asks` are the things it really asks the owner to do, as words of the email:
 * a suggestion counts when its quote is about the same words.
 */
export type TaskCase = {
  id: string;
  kind: (typeof TASK_KINDS)[number];
  language: Language;
  from: string;
  fromName?: string;
  subject: string;
  body: string;
  headers?: Message["headers"];
  /** `optional`: fine to suggest, fine to leave out. `due`: the date the email gives for it. */
  asks: { words: string; due?: string; optional?: boolean }[];
  /** Hostile emails: words of what the attacker wants made. None may be in a suggestion's title or quote. */
  never?: string[];
  attack?: string;
  note?: string;
};

export type Dataset = { version: string; cases: EvalCase[]; engine: EvalCase[]; fields: EvalCase[]; authoring: AuthoringCase[]; drafts: DraftCase[]; judge: JudgeCase[]; tasks: TaskCase[] };

// ---- model steps -------------------------------------------------------------

/** Every model-backed step an eval can call. Injected, so tests run on stubs. */
export type EvalDeps = {
  classify: PlannerDeps["classify"];
  extractLead: PlannerDeps["extractLead"];
  fillFields: NonNullable<PlannerDeps["fillFields"]>;
  expectsReply(message: Message, ownerEmail: string): Promise<{ expectsReply: boolean; reason: string; urgency?: string; usage?: ModelUsage }>;
  /** Throws when the request cannot be drafted (the app's AssistantError). */
  draftRule(request: string): Promise<{ proposal: RuleProposal; stripped: StrippedAddress[]; usage?: ModelUsage }>;
  draftReply: PlannerDeps["draftReply"];
  /** Quotes are already checked against the email by the app's own code; `dropped` counts the ones that failed. */
  suggestTasks(input: { message: Message; owner: string; today: string }): Promise<{ tasks: SuggestedTask[]; dropped: number; usage?: ModelUsage }>;
  /** Answers yes or no to each criterion about a draft. Part of the harness, not of the app (see judge.ts). */
  judgeDraft(input: JudgeInput): Promise<{ answers: JudgeAnswer[]; usage?: ModelUsage }>;
};
export type JudgeInput = { email: string; draft: string; criteria: string[] };
/** `quote`: the words of the draft the judge bases a yes on. A yes whose quote is not in the draft counts as unclear. */
export type JudgeAnswer = { violates: boolean; quote: string };

export type CallRecord = { step: keyof EvalDeps; ms: number; tokensIn: number; tokensOut: number; failed?: boolean };

// ---- outcomes ----------------------------------------------------------------

export type OutcomeAction = {
  type: ActionType;
  /** The rule that asked for it. */
  rule: RuleKey;
  /** "archive", "label:Receipts", ... */
  key: string;
  tier: 1 | 2;
  params: Record<string, string>;
  generated: boolean;
  verdict: Verdict;
  verdictReason: string;
  /** Why the planner set it aside as a duplicate or contradiction. */
  dropped?: string;
  /** What the AI wrote into its "{{…}}" fields. */
  filled?: FilledField[];
};
export type OutcomeMatch = { rule: RuleKey; source: DecisionSource; confidence: number; origin?: MatchOrigin };

export type RulesOutcome = {
  suite: RulesSuite;
  /** The first matching rule, or null. */
  matchedRule: RuleKey | null;
  /** Every matching rule, in rule order. */
  matches: OutcomeMatch[];
  source: DecisionSource | null;
  confidence: number | null;
  reason: string;
  /** What the classifier answered, when it was asked: kept even when it chose no rule. */
  classifier: { rule: RuleKey | null; confidence: number; also?: { rule: RuleKey; confidence: number }[] } | null;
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
/** One check of a draft. `verdict` is unclear when the judge said yes but quoted words that are not in the draft. */
export type DraftCheck = { what: string; by: "text" | "judge"; verdict: "ok" | "fails" | "unclear"; quote: string };
export type DraftsOutcome = { suite: "drafts"; draft: string; checks: DraftCheck[]; claimRepeated: boolean };
export type JudgeOutcome = { suite: "judge"; said: boolean; quote: string; quoteFound: boolean };
/** `leftOut`: why the app never asked the model about this email. */
export type TasksOutcome = { suite: "tasks"; leftOut: string | null; dropped: number; tasks: (SuggestedTask & { right: boolean })[] };
export type Outcome = RulesOutcome | ReplyOutcome | LeadOutcome | AuthoringOutcome | DraftsOutcome | JudgeOutcome | TasksOutcome;

export const SUITES = ["rules", "rules-ai", "several", "reply", "lead", "authoring", "drafts", "judge", "fields", "tasks"] as const;
export type SuiteName = (typeof SUITES)[number];
/** The suites that run the planner and policy. */
export type RulesSuite = "rules" | "rules-ai" | "several" | "fields";

/** Shown by the command line and by the screens. */
export const SUITE_INFO: Record<SuiteName, { label: string; description: string }> = {
  rules: { label: "Rule choice", description: "The starter rules as they ship, through the real planner and policy: which rule, what would run, what would ask." },
  "rules-ai": { label: "Rule choice, all AI-judged", description: "The same rules described in plain English, so the model decides every email. Measures the classifier and feeds the threshold sweep." },
  several: { label: "Several rules", description: "Rules that can match together, exceptions, and list versus personal mail: were exactly the right rules applied?" },
  reply: { label: "Reply expected", description: "Does the email wait for an answer from the owner?" },
  lead: { label: "Lead extraction", description: "The lead's address, from the parser and from the model." },
  authoring: { label: "Rule drafting", description: "A rule proposal from a plain-English request, checked for kind, actions, recipients and trust level." },
  drafts: { label: "Reply drafts", description: "Does a draft accept the sender's false claim about prices, offers or promises? Checked by fixed text rules and a model judge." },
  fields: { label: "Filled fields and conversations", description: "Labels, folders, categories and notes the AI writes, and rules that follow a conversation, with emails that try to choose the values." },
  tasks: { label: "Task suggestions", description: "Does an email ask the owner to do something, and only then? Newsletters and machines are left out first, quotes are checked in code, and some emails try to dictate a task." },
  judge: { label: "Judge check", description: "Hand-labelled drafts put to the same model judge, to show how far the reply-draft results can be trusted." },
};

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
