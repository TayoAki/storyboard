import { may, type AccessPolicy } from "@app/core";
import type { Actor } from "../actor";
import { listReviewItems, type ReviewItem } from "../activity/review";
import type { Queryable } from "../db";
import { fittingRule, listApprovalRules, type ApprovalRule } from "./approval-rules";
import { approverWords, countsFor } from "./approvals";

/** What waits for approval, seen as a team: who has to decide, and who already did. */
export type RoutedItem = {
  item: ReviewItem;
  rule: ApprovalRule | null;
  /** "Dana", "two admins"; null when anyone who may approve can. */
  waitsFor: string | null;
  given: { userId: string | null; name: string; at: string }[];
  /** This person's approval would count and has not been given yet. */
  yours: boolean;
};

export async function listRoutedItems(db: Queryable, accountId: string, me: Actor): Promise<RoutedItem[]> {
  const [items, rules, given] = await Promise.all([
    listReviewItems(db, accountId),
    listApprovalRules(db, accountId),
    db.query("select t.action_id, t.user_id, t.user_name, t.at from team_approvals t join actions_log a on a.id = t.action_id where t.mail_account_id = $1 and t.decision = 'approve' and a.status = 'awaiting_approval' order by t.id", [accountId]),
  ]);
  const policy: AccessPolicy = me.policy;
  return items.map((item) => {
    const rule = fittingRule(rules, { ruleId: item.rule_id, tier: item.tier });
    const mine = given.filter((row) => row.action_id === item.id).map((row) => ({ userId: row.user_id, name: row.user_name, at: new Date(row.at).toISOString() }));
    const yours = may({ role: me.role, policy }, "approve") && (item.tier < 2 || may({ role: me.role, policy }, "send")) && countsFor(rule, me) && !mine.some((row) => row.userId === me.userId);
    return { item, rule, waitsFor: rule ? approverWords(rule) : null, given: mine, yours };
  });
}

export type DecisionRecord = { id: string; actionId: string; decisionId: string; type: string; params: Record<string, string>; subject: string; from: string; name: string; userId: string | null; decision: "approve" | "reject"; final: boolean; via: string; at: string; status: string };
/** Who approved or rejected what, newest first. */
export async function listDecisionRecords(db: Queryable, accountId: string, options: { personId?: string; decision?: "approve" | "reject"; before?: string | null; limit?: number } = {}): Promise<{ records: DecisionRecord[]; next: string | null }> {
  const limit = options.limit ?? 50;
  const before = options.before && /^\d{1,18}$/.test(options.before) ? options.before : null;
  const rows = await db.query(
    `select t.id, t.action_id, t.user_id, t.user_name, t.decision, t.final, t.via, t.at, a.type, a.params, a.status, a.decision_id, d.subject, d.from_email
     from team_approvals t join actions_log a on a.id = t.action_id join decisions d on d.id = a.decision_id
     where t.mail_account_id = $1 and ($2::text is null or t.user_id = $2) and ($3::text is null or t.decision = $3) and ($4::bigint is null or t.id < $4) order by t.id desc limit $5`,
    [accountId, options.personId ?? null, options.decision ?? null, before, limit + 1],
  );
  const records = rows.slice(0, limit).map((row): DecisionRecord => ({
    id: String(row.id), actionId: row.action_id, decisionId: row.decision_id, type: row.type, params: row.params ?? {}, subject: row.subject, from: row.from_email, name: row.user_name,
    userId: row.user_id, decision: row.decision, final: row.final, via: row.via, at: new Date(row.at).toISOString(), status: row.status,
  }));
  return { records, next: rows.length > limit ? records.at(-1)!.id : null };
}
