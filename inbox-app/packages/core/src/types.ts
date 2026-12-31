/** Shared domain types. This package has no I/O: no network, no database. */
import type { MessageAttachment } from "./attachments";

export type Address = { name?: string; email: string };

/**
 * The few message headers the app reads, already parsed. Every field is
 * absent when the header was not sent. Built by `parseMessageHeaders`.
 */
export type MessageHeaders = {
  /**
   * `List-Unsubscribe`. `url` is the first https link, exactly as sent (http
   * links are dropped). `mailto` is the first "mailto:address?query" entry
   * whose address is well formed. `oneClick` is true when the sender also set
   * `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058).
   * These come from the sender: check `url` with `unsubscribeHost` before showing it.
   */
  listUnsubscribe?: { url?: string; mailto?: string; oneClick?: boolean };
  /** `List-Id`, trimmed. Present on mailing-list mail. */
  listId?: string;
  /** `Precedence`, lower-cased: "bulk", "list", "junk", "auto_reply", ... */
  precedence?: string;
  /** `Auto-Submitted`, lower-cased, without parameters: "auto-replied", "auto-generated", "no", ... */
  autoSubmitted?: string;
};

export type Message = {
  id: string;
  threadId: string;
  from: Address;
  to: string[];
  subject: string;
  bodyText: string;
  receivedAt: Date;
  /** True when the account owner sent it. */
  isOutbound: boolean;
  /** True when the provider reports the sender passed SPF/DKIM/DMARC. */
  authPass: boolean;

  // Everything below is optional: a provider fills in what it knows, and
  // absent means "not reported", never "false".
  /** Cc recipients, lower-cased addresses. */
  cc?: string[];
  /** The user's own label names on this message. State such as inbox, unread and starred is in the flags below, not here. */
  labels?: string[];
  isRead?: boolean;
  /** True when the message is out of the inbox (and not a draft or sent-only mail). */
  isArchived?: boolean;
  isStarred?: boolean;
  /** A short one-line preview of the body. */
  snippet?: string;
  headers?: MessageHeaders;
  /** What is attached: names, types and sizes, never content. An empty list means "none"; absent means "not reported". */
  attachments?: MessageAttachment[];
  /** The user's category for this sender ("Customers"). Filled in by the app from its own records, never by the provider. */
  senderCategory?: string;
  /**
   * Dedicated checks for rules the app manages, by rule id. Called at most
   * once each, and only when the search reaches the rule and its fixed
   * conditions leave it open; the shared model question then skips that rule.
   */
  ruleChecks?: Record<string, () => Promise<RuleCheck>>;
};

/** The answer of a rule's own check. */
export type RuleCheck = {
  /** "undecided": the check may not call a model now (budget used), so the rule is treated like any other that needs one. */
  outcome: "match" | "no" | "undecided";
  source: DecisionSource;
  reason: string;
  confidence: number;
  usage?: ModelUsage;
};

/** Tier 1: reversible. Tier 2: outbound, cannot be undone. */
export type ActionType =
  | "label"
  | "archive"
  | "mark_read"
  | "star"
  | "draft_reply"
  | "reply"
  | "forward"
  | "send_lead_email"
  | "move_folder"
  | "mark_spam"
  | "add_to_digest"
  | "set_category"
  | "notify"
  | "call_tool";

/** What makes a delayed action unnecessary by the time it is due. Checked against the mailbox just before it runs. */
export type CancelCondition = "replied" | "starred" | "read";
export const CANCEL_CONDITIONS: readonly CancelCondition[] = ["replied", "starred", "read"];
/** Longest delay a rule may set: 90 days. */
export const MAX_DELAY_MINUTES = 90 * 24 * 60;

export type RuleAction = {
  type: ActionType;
  /**
   * label: {label}; reply: {body}; forward: {to}; draft_reply: {guidance?};
   * move_folder: {folder}; set_category: {category}; notify: {channelId}; call_tool: {toolId}
   */
  params?: Record<string, string>;
  /** Wait this long after the email is processed (or approved). Absent or 0: at once. */
  delayMinutes?: number;
  /** Delayed actions only: cancel instead of running when one of these is true at that time. */
  cancelIf?: CancelCondition[];
};

export type TrustLevel =
  /** Every action waits for approval. */
  | "suggest"
  /** Reversible actions run; outbound actions wait for approval. */
  | "auto_reversible"
  /** Outbound actions may run too, within the hard rules in policy.ts. */
  | "auto_all";

export type Conditions = {
  from?: string;
  to?: string;
  subject?: string;
  body?: string;
  cc?: string;
  /** The user's sender category, by name. Alternatives separated by commas. */
  category?: string;
  /** "bulk": list and automated mail only. "personal": everything else. Judged from headers. */
  mailType?: string;
  /** Exclusions. They always win: over matchMode "any", over the model and over learned patterns. */
  notFrom?: string;
  notSubject?: string;
};

export type LeadSourceConfig = {
  /** Sender addresses or "@domain" suffixes of the form tool that reports leads. */
  trustedSenders: string[];
  template: { subject: string; body: string };
  dailyCap: number;
};

export type Rule = {
  id: string;
  name: string;
  enabled: boolean;
  kind: "standard" | "lead_source";
  /** Plain-English condition judged by the model when static conditions cannot decide. */
  instructions?: string | null;
  conditions: Conditions;
  /** "all": every static condition must hold. "any": one is enough. */
  matchMode: "all" | "any";
  trustLevel: TrustLevel;
  actions: RuleAction[];
  leadSource?: LeadSourceConfig | null;
  position: number;
  /** After this rule matches, keep checking the rules below it. Default false: the first match ends the search. */
  continueMatching?: boolean;
};

export type SenderPattern = {
  ruleId: string;
  field: "from" | "subject";
  value: string;
  /** An exclude pattern stops the rule matching, even through the model. */
  exclude: boolean;
};

export type DecisionSource = "static" | "pattern" | "model";

export type Lead = {
  email: string;
  name?: string;
  company?: string;
  /** How the address was found. */
  extractedBy: "parser" | "model";
};

export type PlannedAction = {
  type: ActionType;
  params: Record<string, string>;
  /** True when a model wrote text in params (a draft or reply body). */
  generated: boolean;
  /** The rule that asked for this action. Its trust level decides. Absent: the plan's first rule. */
  ruleId?: string;
  delayMinutes?: number;
  cancelIf?: CancelCondition[];
  /** Set when an earlier action already covers or contradicts this one. It is recorded as skipped with this reason and never runs. */
  dropped?: string;
};

export type RuleMatch = { rule: Rule; source: DecisionSource; reason: string; /** 1 for deterministic matches, the model's score otherwise. */ confidence: number };

export type Plan =
  | { matched: false; reason: string; usage?: ModelUsage }
  | {
      matched: true;
      rule: Rule;
      source: DecisionSource;
      reason: string;
      /** 1 for deterministic matches, the model's score otherwise. */
      confidence: number;
      /** Every rule that matched, in rule order. The first is the same as `rule` above. Always set by `planMessage`. */
      matches?: RuleMatch[];
      actions: PlannedAction[];
      lead?: Lead;
      usage?: ModelUsage;
    };

export type ModelUsage = { model: string; tokensIn: number; tokensOut: number };

export type ClassifyResult = {
  ruleId: string | null;
  confidence: number;
  reason: string;
  /** Further rules that also apply. Read only when a rule allows several matches. */
  also?: { ruleId: string; confidence: number; reason: string }[];
  usage?: ModelUsage;
};

/** Model-backed steps, injected so the planner stays pure and testable. */
export type PlannerDeps = {
  /** True when no model may be called now (budget used). Rules already matched without a model still run. */
  modelOff?: boolean;
  classify(message: Message, candidates: Rule[]): Promise<ClassifyResult>;
  extractLead(message: Message): Promise<{ lead: Lead | null; usage?: ModelUsage }>;
  /**
   * `context` is extra guidance about how the user writes (their style, saved
   * snippets), supplied by the app from the user's own settings. It is never
   * email content, and implementations must keep it apart from the email block.
   */
  draftReply(message: Message, guidance: string | undefined, context?: string): Promise<{ body: string; usage?: ModelUsage }>;
};

export type Verdict = "apply" | "ask" | "skip";

export type PolicyContext = {
  confidenceThreshold: number;
  /** Lead emails already sent today for this account. */
  leadsSentToday: number;
  /** True when this lead address was contacted before. */
  leadAlreadyContacted: boolean;
};
