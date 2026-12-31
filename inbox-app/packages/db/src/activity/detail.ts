import type { FilledField, HeldBack } from "@app/core";
import type { Queryable } from "../db";

export type DetailAction = {
  id: string;
  position: number;
  type: string;
  tier: number;
  params: Record<string, string>;
  status: string;
  /** Why the action is in its present state. "Approved by user" or "Rejected by user" once a person decided it. */
  policy_reason: string;
  /** True when policy said "ask" for this action, whatever became of it. */
  asked: boolean;
  /** Policy's reason for asking. Null when it did not ask, and for actions decided before this was recorded. */
  ask_reason: string | null;
  error: string | null;
  has_inverse: boolean;
  result: Record<string, unknown> | null;
  applied_at: string | null;
  undone_at: string | null;
  /** The rule that asked for it. */
  rule_id: string | null;
  rule_name: string | null;
  delay_minutes: number;
  cancel_if: string[];
  /** When a delayed action is due, or was. */
  run_at: string | null;
  /** The fields the AI filled in. Null when there are none. */
  filled: FilledField[] | null;
};

export type DetailMatch = {
  position: number;
  rule_id: string | null;
  rule_name: string;
  /** static | pattern | model | thread */
  source: string;
  reason: string;
  confidence: number | null;
  /** For "thread": how the match it continues was first made. */
  origin: string | null;
};

export type DetailEvent = {
  id: string;
  action_id: string | null;
  kind: string;
  actor: string | null;
  detail: Record<string, unknown>;
  created_at: string;
};

export type DetailJob = {
  id: string;
  type: string;
  /** What the job was for: reading the email, running one action, or undoing one. */
  purpose: "message" | "action" | "undo" | "other";
  action_id: string | null;
  status: string;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  created_at: string;
  finished_at: string | null;
  run_at: string;
};

export type DecisionDetail = {
  decision: {
    id: string;
    message_id: string;
    thread_id: string;
    from_email: string;
    subject: string;
    rule_id: string | null;
    rule_name: string | null;
    /** False when the rule that matched has since been deleted. */
    rule_exists: boolean;
    source: string | null;
    reason: string;
    confidence: number | null;
    model: string | null;
    tokens_in: number;
    tokens_out: number;
    status: string;
    created_at: string;
  };
  /** Every rule that matched, in rule order. */
  matches: DetailMatch[];
  /** Rules left out because of where the email stands in its conversation. */
  held_back: HeldBack[];
  /** When the provider's push for this email was stored, if it is still on record. */
  received_at: string | null;
  actions: DetailAction[];
  events: DetailEvent[];
  jobs: DetailJob[];
};

const iso = (value: unknown): string | null => (value == null ? null : new Date(value as string).toISOString());

/** Everything recorded about one email: the decision, its actions, what the user did, and the jobs that ran. */
export async function getDecisionDetail(db: Queryable, accountId: string, decisionId: string): Promise<DecisionDetail | null> {
  const [d] = await db.query(
    `select d.*, (r.id is not null) as rule_exists from decisions d left join rules r on r.id = d.rule_id
     where d.id = $1 and d.mail_account_id = $2`,
    [decisionId, accountId],
  );
  if (!d) return null;

  const actions = await db.query(
    `select id, position, type, tier, params, status, policy_reason, asked, ask_reason, error, (inverse is not null) as has_inverse, result, applied_at, undone_at,
       rule_id, rule_name, delay_minutes, cancel_if, run_at, filled
     from actions_log where decision_id = $1 order by position`,
    [decisionId],
  );
  const matches = await db.query("select position, rule_id, rule_name, source, reason, confidence, origin from decision_matches where decision_id = $1 order by position", [decisionId]);
  const events = await db.query(
    "select id, action_id, kind, actor, detail, created_at from action_events where decision_id = $1 order by created_at, id",
    [decisionId],
  );
  const jobs = await db.query(
    `select j.id, j.type, j.key, j.payload->>'actionId' as action_id, j.status, j.attempts, j.max_attempts, j.last_error,
            j.created_at, j.finished_at, j.run_at
     from jobs j
     where j.key = $1 or j.payload->>'actionId' = any($2)
     order by j.created_at, j.id`,
    [`msg:${accountId}:${d.message_id}`, actions.map((action) => action.id)],
  );
  const [received] = await db.query(
    `select min(received_at) as at from inbound_events
     where mail_account_id = $1 and (message_id = $2 or payload->>'messageId' = $2 or provider_event_id = $3)`,
    [accountId, d.message_id, `evt_${d.message_id}`],
  );

  return {
    decision: {
      id: d.id, message_id: d.message_id, thread_id: d.thread_id, from_email: d.from_email, subject: d.subject,
      rule_id: d.rule_id, rule_name: d.rule_name, rule_exists: d.rule_exists, source: d.source, reason: d.reason,
      confidence: d.confidence == null ? null : Number(d.confidence), model: d.model,
      tokens_in: d.tokens_in, tokens_out: d.tokens_out, status: d.status, created_at: iso(d.created_at)!,
    },
    matches: matches.map((m) => ({ ...m, confidence: m.confidence == null ? null : Number(m.confidence) })),
    held_back: d.held_back ?? [],
    received_at: iso(received?.at),
    actions: actions.map((a) => ({ ...a, applied_at: iso(a.applied_at), undone_at: iso(a.undone_at), run_at: iso(a.run_at), rule_name: a.rule_name ?? d.rule_name })),
    events: events.map((e) => ({ ...e, id: String(e.id), created_at: iso(e.created_at)! })),
    jobs: jobs.map(({ key, ...j }) => ({
      ...j,
      id: String(j.id),
      purpose: key.startsWith("msg:") ? "message" : key.startsWith("undo:") ? "undo" : key.startsWith("exec:") || key.startsWith("sched:") ? "action" : "other",
      created_at: iso(j.created_at)!, finished_at: iso(j.finished_at), run_at: iso(j.run_at)!,
    })),
  };
}
