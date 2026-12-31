import { CANCELLED_BY_USER } from "./commands";
import type { Queryable } from "./db";
import type { InsightRange } from "./insights";

/** Insights about several rules on one email, and about delayed actions. Counted for emails received in the period. */
export type MatchInsights = {
  /** Emails at least one rule matched, and of those, the ones two or more matched. */
  matched: number;
  several: number;
  /** Rules that matched the same emails, most often first. */
  pairs: { first: string; second: string; emails: number }[];
  /** Actions left out because an earlier one already covers or contradicts them, by rule and reason. */
  leftOut: { ruleName: string; type: string; reason: string; count: number }[];
  delayed: { total: number; waiting: number; ran: number; cancelledByCondition: number; cancelledByUser: number; failed: number };
};

/** What the planner writes on an action it leaves out (packages/core/src/planner.ts, `clash`). */
const LEFT_OUT = "a.status = 'skipped' and a.policy_reason like 'An earlier %'";

export async function matchInsights(db: Queryable, range: InsightRange): Promise<MatchInsights> {
  const params = [range.accountId, range.start, range.end];
  const PERIOD = "d.mail_account_id = $1 and d.created_at >= $2 and d.created_at < $3";
  const [counts] = await db.query(
    `select count(*)::int as matched, count(*) filter (where n > 1)::int as several from (
       select count(*) as n from decision_matches m join decisions d on d.id = m.decision_id where ${PERIOD} group by d.id) per_email`,
    params,
  );
  const pairs = await db.query(
    `select m.rule_name as first, o.rule_name as second, count(*)::int as emails
     from decision_matches m join decision_matches o on o.decision_id = m.decision_id and o.position > m.position join decisions d on d.id = m.decision_id
     where ${PERIOD} group by 1, 2 order by 3 desc, 1, 2 limit 10`,
    params,
  );
  const leftOut = await db.query(
    `select coalesce(a.rule_name, d.rule_name, 'Deleted rule') as "ruleName", a.type, a.policy_reason as reason, count(*)::int as count
     from actions_log a join decisions d on d.id = a.decision_id where ${PERIOD} and ${LEFT_OUT} group by 1, 2, 3 order by 4 desc, 1, 2 limit 10`,
    params,
  );
  const [delayed] = await db.query(
    `select count(*)::int as total, count(*) filter (where a.status = 'scheduled')::int as waiting, count(*) filter (where a.status in ('applied', 'undone'))::int as ran,
       count(*) filter (where a.status = 'cancelled' and a.policy_reason <> '${CANCELLED_BY_USER}')::int as "cancelledByCondition",
       count(*) filter (where a.status = 'cancelled' and a.policy_reason = '${CANCELLED_BY_USER}')::int as "cancelledByUser",
       count(*) filter (where a.status in ('failed', 'unknown'))::int as failed
     from actions_log a join decisions d on d.id = a.decision_id where ${PERIOD} and a.run_at is not null`,
    params,
  );
  return { matched: counts.matched, several: counts.several, pairs, leftOut, delayed };
}
