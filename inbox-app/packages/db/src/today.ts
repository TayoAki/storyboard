import type { Queryable } from "./db";

export type HandledRule = { ruleId: string | null; ruleName: string; emails: number; undoable: number };

/** What the rules did with new mail since a moment: one line per rule, the busiest first. Mail that only waits for an answer is not counted. */
export async function handledSince(db: Queryable, accountId: string, since: Date, limit = 6): Promise<{ rules: HandledRule[]; emails: number; looked: number }> {
  const [[totals], rules] = await Promise.all([
    db.query(
      `select count(*)::int as looked, (count(*) filter (where exists (select 1 from actions_log a where a.decision_id = d.id and a.status = 'applied')))::int as emails
       from decisions d where d.mail_account_id = $1 and d.created_at >= $2`,
      [accountId, since],
    ),
    db.query(
      `select m.rule_id, m.rule_name, count(distinct d.id)::int as emails,
         (count(distinct d.id) filter (where exists (select 1 from actions_log a where a.decision_id = d.id and a.status = 'applied' and a.inverse is not null)))::int as undoable
       from decisions d join decision_matches m on m.decision_id = d.id
       where d.mail_account_id = $1 and d.created_at >= $2
         and exists (select 1 from actions_log a where a.decision_id = d.id and a.status = 'applied' and coalesce(a.rule_id, m.rule_id) is not distinct from m.rule_id)
       group by m.rule_id, m.rule_name order by emails desc, m.rule_name limit $3`,
      [accountId, since, limit],
    ),
  ]);
  return { looked: totals.looked, emails: totals.emails, rules: rules.map((row) => ({ ruleId: row.rule_id, ruleName: row.rule_name, emails: row.emails, undoable: row.undoable })) };
}
