import { randomUUID } from "node:crypto";
import type { Rule } from "@app/core";
import type { Db, Queryable } from "./db";
import { conversationColumns, rowToRule } from "./repo";

/** Everything about a rule the user can edit. Position is changed only by reordering. */
export type RuleInput = Omit<Rule, "id" | "position">;

export async function getRule(db: Queryable, accountId: string, id: string): Promise<Rule | null> {
  const row = (await db.query("select * from rules where id = $1 and mail_account_id = $2", [id, accountId]))[0];
  return row ? rowToRule(row) : null;
}

/** Replace every editable field of a rule. Returns false when the rule is not in this account. */
export async function updateRule(db: Queryable, accountId: string, id: string, rule: RuleInput): Promise<boolean> {
  const rows = await db.query(
    `update rules set name = $3, enabled = $4, kind = $5, instructions = $6, conditions = $7, match_mode = $8,
       trust_level = $9, actions = $10, lead_source = $11, continue_matching = $12,
       thread_scope = $13, keep_conversation = $14, answer_every_time = $15
     where id = $1 and mail_account_id = $2 returning id`,
    [
      id, accountId, rule.name, rule.enabled, rule.kind, rule.instructions ?? null, JSON.stringify(rule.conditions),
      rule.matchMode, rule.trustLevel, JSON.stringify(rule.actions), rule.leadSource ? JSON.stringify(rule.leadSource) : null,
      rule.continueMatching ?? false, ...conversationColumns(rule),
    ],
  );
  return rows.length > 0;
}

/**
 * Tell the history (migration 180) which rules the user moved, with the place
 * each had. Everything else that is renumbered along the way is not a move.
 */
export const noteMoves = (tx: Queryable, previousPlace: Record<string, number>) => tx.query("select set_config('app.rule_moves', $1, true)", [JSON.stringify(previousPlace)]);

/** Give the account's rules the positions 0, 1, 2… in this order. Call `noteMoves` first. */
export const writeRuleOrder = (tx: Queryable, accountId: string, ids: string[]) =>
  tx.query(
    `update rules r set position = o.ord - 1 from unnest($2::text[]) with ordinality as o(id, ord)
     where r.id = o.id and r.mail_account_id = $1 and r.position <> o.ord - 1`,
    [accountId, ids],
  );

/**
 * Set the order rules are checked in. `ids` must name every rule of the
 * account exactly once; anything else is refused so a stale screen cannot
 * scramble the order.
 */
export async function reorderRules(db: Db, accountId: string, ids: string[]): Promise<boolean> {
  return db.tx(async (tx) => {
    const current = (await tx.query<{ id: string }>("select id from rules where mail_account_id = $1 order by position, created_at for update", [accountId])).map((row) => row.id);
    const wanted = new Set(ids);
    if (wanted.size !== ids.length || ids.length !== current.length || current.some((id) => !wanted.has(id))) return false;
    await noteMoves(tx, Object.fromEntries(current.flatMap((id, index) => (ids[index] === id ? [] : [[id, index + 1]]))));
    await writeRuleOrder(tx, accountId, ids);
    return true;
  });
}

/**
 * Copy a rule. The copy sits directly below the original, is switched off so
 * it cannot act before the user has looked at it, and has no learned patterns.
 */
export async function duplicateRule(db: Db, accountId: string, id: string): Promise<Rule | null> {
  return db.tx(async (tx) => {
    const rows = (await tx.query("select * from rules where mail_account_id = $1 order by position, created_at for update", [accountId])).map(rowToRule);
    const original = rows.find((rule) => rule.id === id);
    if (!original) return null;

    const taken = new Set(rows.map((rule) => rule.name.toLowerCase()));
    const stem = original.name.replace(/ \(copy(?: \d+)?\)$/, "").slice(0, 68);
    let name = `${stem} (copy)`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (copy ${n})`;

    const copyId = `rule_${randomUUID()}`;
    await tx.query(
      `insert into rules (id, mail_account_id, name, enabled, kind, instructions, conditions, match_mode, trust_level, actions, lead_source, position, continue_matching, thread_scope, keep_conversation, answer_every_time)
       select $3, mail_account_id, $4, false, kind, instructions, conditions, match_mode, trust_level, actions, lead_source, position, continue_matching, thread_scope, keep_conversation, answer_every_time
       from rules where id = $1 and mail_account_id = $2`,
      [id, accountId, copyId, name],
    );
    const order = rows.map((rule) => rule.id);
    order.splice(order.indexOf(id) + 1, 0, copyId);
    await noteMoves(tx, {});
    await writeRuleOrder(tx, accountId, order);
    return { ...original, id: copyId, name, enabled: false, position: order.indexOf(copyId) };
  });
}

export type RuleStats = {
  /** Emails this rule handled in the period. */
  matches: number;
  /** Of those, how many had an action wait for a person (still waiting, approved or rejected). */
  neededApproval: number;
  /** Of those, how many had an action undone or rejected. */
  undoneOrRejected: number;
};

/** Per-rule counts over the last `days` days, keyed by rule id. Rules with no matches are absent. */
export async function ruleStats(db: Queryable, accountId: string, days = 7): Promise<Record<string, RuleStats>> {
  const rows = await db.query(
    // An email that several rules matched counts for each of them, with only that rule's own actions.
    `select r.rule_id,
       count(*)::int as matches,
       count(*) filter (where exists (
         select 1 from actions_log a where a.decision_id = d.id
           and coalesce(a.rule_id, r.rule_id) = r.rule_id and a.asked))::int as needed_approval,
       count(*) filter (where exists (
         select 1 from actions_log a where a.decision_id = d.id and coalesce(a.rule_id, r.rule_id) = r.rule_id and a.status in ('undone', 'rejected')))::int as undone_or_rejected
     from decision_matches r join decisions d on d.id = r.decision_id
     where d.mail_account_id = $1 and r.rule_id is not null and d.created_at >= now() - make_interval(days => $2::int)
     group by r.rule_id`,
    [accountId, days],
  );
  return Object.fromEntries(rows.map((row) => [row.rule_id, { matches: row.matches, neededApproval: row.needed_approval, undoneOrRejected: row.undone_or_rejected }]));
}

export type RuleDecision = {
  id: string;
  messageId: string;
  fromEmail: string;
  subject: string;
  source: string | null;
  /** For source "thread": how the match it continues was made. */
  origin: string | null;
  reason: string;
  confidence: number | null;
  status: string;
  createdAt: Date;
  actions: { type: string; status: string; label: string | null; to: string | null }[];
};

/** The latest emails a rule handled, newest first, with what was done to each. No message text. */
export async function recentRuleDecisions(db: Queryable, accountId: string, ruleId: string, limit = 25): Promise<RuleDecision[]> {
  const rows = await db.query(
    `select d.id, d.message_id, d.from_email, d.subject, r.source, r.origin, r.reason, r.confidence, d.status, d.created_at,
       coalesce((
         select json_agg(json_build_object('type', a.type, 'status', a.status, 'label', a.params->>'label', 'to', a.params->>'to') order by a.position)
         from actions_log a where a.decision_id = d.id and coalesce(a.rule_id, $2) = $2), '[]'::json) as actions
     from decision_matches r join decisions d on d.id = r.decision_id
     where d.mail_account_id = $1 and r.rule_id = $2
     order by d.created_at desc limit $3`,
    [accountId, ruleId, limit],
  );
  return rows.map((row) => ({
    id: row.id, messageId: row.message_id, fromEmail: row.from_email, subject: row.subject, source: row.source, origin: row.origin, reason: row.reason,
    confidence: row.confidence, status: row.status, createdAt: row.created_at, actions: row.actions,
  }));
}
