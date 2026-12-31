/** Shared domain types. This package has no I/O: no network, no database. */

export type Address = { name?: string; email: string };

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
  | "send_lead_email";

export type RuleAction = {
  type: ActionType;
  /** label: {label}; reply: {body}; forward: {to}; draft_reply: {guidance?} */
  params?: Record<string, string>;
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
};

export type Plan =
  | { matched: false; reason: string; usage?: ModelUsage }
  | {
      matched: true;
      rule: Rule;
      source: DecisionSource;
      reason: string;
      /** 1 for deterministic matches, the model's score otherwise. */
      confidence: number;
      actions: PlannedAction[];
      lead?: Lead;
      usage?: ModelUsage;
    };

export type ModelUsage = { model: string; tokensIn: number; tokensOut: number };

export type ClassifyResult = {
  ruleId: string | null;
  confidence: number;
  reason: string;
  usage?: ModelUsage;
};

/** Model-backed steps, injected so the planner stays pure and testable. */
export type PlannerDeps = {
  classify(message: Message, candidates: Rule[]): Promise<ClassifyResult>;
  extractLead(message: Message): Promise<{ lead: Lead | null; usage?: ModelUsage }>;
  draftReply(message: Message, guidance: string | undefined): Promise<{ body: string; usage?: ModelUsage }>;
};

export type Verdict = "apply" | "ask" | "skip";

export type PolicyContext = {
  confidenceThreshold: number;
  /** Lead emails already sent today for this account. */
  leadsSentToday: number;
  /** True when this lead address was contacted before. */
  leadAlreadyContacted: boolean;
};
