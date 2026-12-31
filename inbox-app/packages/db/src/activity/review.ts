import type { FilledField } from "@app/core";
import type { Queryable } from "../db";

export type ReviewItem = {
  id: string;
  decision_id: string;
  type: string;
  tier: number;
  params: Record<string, string>;
  /** Why policy asked instead of running it. */
  policy_reason: string;
  subject: string;
  from_email: string;
  /** The rule that asked for the action, and how that rule matched. */
  rule_id: string | null;
  rule_name: string | null;
  source: string | null;
  confidence: number | null;
  reason: string;
  created_at: string;
  /** Other rules that matched the same email. */
  other_rules: string[];
  /** Once approved, it waits this long before it runs. */
  delay_minutes: number;
  cancel_if: string[];
  /** For source "thread": how the match it continues was made. */
  origin?: string | null;
  /** The fields the AI filled in. Null when there are none. */
  filled: FilledField[] | null;
  /** The key of another AI tool that proposed this. Null when a rule asked. */
  proposed_by?: string | null;
};

/** Actions waiting for the user's approval, newest email first. */
export async function listReviewItems(db: Queryable, accountId: string, limit = 300): Promise<ReviewItem[]> {
  const rows = await db.query(
    `select a.id, a.decision_id, a.type, a.tier, a.params, a.policy_reason,
            a.delay_minutes, a.cancel_if, a.filled, m.origin, p.key_name as proposed_by, d.subject, d.from_email, d.created_at,
            coalesce(a.rule_id, d.rule_id) as rule_id, coalesce(a.rule_name, d.rule_name) as rule_name,
            coalesce(m.source, d.source) as source, coalesce(m.confidence, d.confidence) as confidence, coalesce(m.reason, d.reason) as reason,
            (select coalesce(json_agg(o.rule_name order by o.position), '[]'::json) from decision_matches o
              where o.decision_id = d.id and o.rule_name <> coalesce(a.rule_name, d.rule_name)) as other_rules
     from actions_log a join decisions d on d.id = a.decision_id
       left join lateral (select source, confidence, reason, origin from decision_matches m where m.decision_id = d.id and m.rule_name = a.rule_name order by m.position limit 1) m on true
       left join tool_proposals p on p.action_id = a.id
     where d.mail_account_id = $1 and a.status = 'awaiting_approval'
     order by d.created_at desc, d.id desc, a.position limit $2`,
    [accountId, limit],
  );
  return rows.map((row) => ({
    ...row,
    confidence: row.confidence == null ? null : Number(row.confidence),
    created_at: new Date(row.created_at).toISOString(),
  }));
}
