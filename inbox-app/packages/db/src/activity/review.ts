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
  rule_id: string | null;
  rule_name: string | null;
  source: string | null;
  confidence: number | null;
  reason: string;
  created_at: string;
};

/** Actions waiting for the user's approval, newest email first. */
export async function listReviewItems(db: Queryable, accountId: string, limit = 300): Promise<ReviewItem[]> {
  const rows = await db.query(
    `select a.id, a.decision_id, a.type, a.tier, a.params, a.policy_reason,
            d.subject, d.from_email, d.rule_id, d.rule_name, d.source, d.confidence, d.reason, d.created_at
     from actions_log a join decisions d on d.id = a.decision_id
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
