import { MAX_ALLOWED, NEW_NAMES_PER_DAY, type FilledField } from "@app/core";
import { APPROVED_REASON, CANCELLED_BY_USER } from "./commands";
import type { Queryable } from "./db";

/** "{{…}}" fields: the names the AI brought into a mailbox, and what it has written so far. */

/** How many new label and folder names the AI may still add today (UTC, like the other daily limits). */
export async function newNamesLeft(db: Queryable, accountId: string): Promise<number> {
  const [row] = await db.query<{ n: number }>("select count(*)::int as n from ai_new_names where mail_account_id = $1 and created_at >= date_trunc('day', now())", [accountId]);
  return Math.max(0, NEW_NAMES_PER_DAY - row!.n);
}

/** A name the AI added before, as it was written then. */
export async function knownNewName(db: Queryable, accountId: string, name: string): Promise<string | null> {
  return (await db.query<{ name: string }>("select name from ai_new_names where mail_account_id = $1 and name_key = $2", [accountId, name.toLowerCase()]))[0]?.name ?? null;
}

/**
 * Record a new name, in the transaction that records the action using it.
 * False when the day's limit was reached in the meantime. Counting and adding
 * hold the account's lock, so emails handled side by side cannot pass the limit.
 */
export async function claimNewName(tx: Queryable, input: { accountId: string; name: string; kind: string; ruleName: string; decisionId: string }): Promise<boolean> {
  await tx.query("select pg_advisory_xact_lock(hashtext('ai-new-names:' || $1))", [input.accountId]);
  if (await knownNewName(tx, input.accountId, input.name)) return true;
  if ((await newNamesLeft(tx, input.accountId)) <= 0) return false;
  await tx.query(
    "insert into ai_new_names (mail_account_id, name_key, name, kind, rule_name, decision_id) values ($1,$2,$3,$4,$5,$6)",
    [input.accountId, input.name.toLowerCase(), input.name, input.kind, input.ruleName, input.decisionId],
  );
  return true;
}

export type NewName = { name: string; kind: string; ruleName: string; decisionId: string | null; at: Date };
export async function listNewNames(db: Queryable, accountId: string, limit = 100): Promise<NewName[]> {
  const rows = await db.query("select name, kind, rule_name, decision_id, created_at from ai_new_names where mail_account_id = $1 order by created_at desc limit $2", [accountId, limit]);
  return rows.map((row) => ({ name: row.name, kind: row.kind, ruleName: row.rule_name, decisionId: row.decision_id, at: row.created_at }));
}

export type FieldValueRow = {
  /** The AI's part, or null when nothing usable came back. */
  value: string | null;
  used: number;
  /** Changed before approving, rejected, undone or cancelled by a person. */
  corrected: number;
  /** What people put instead, most often first. */
  changedTo: string[];
  /** The last reason it was refused, for a value that could not be used. */
  problem: string | null;
  lastAt: Date;
  lastDecisionId: string;
};
export type FieldReport = {
  ruleId: string | null;
  ruleName: string;
  type: string;
  param: string;
  kind: string;
  template: string;
  /** The rule still has this field as it was. */
  current: boolean;
  /** The list the rule has now. Empty: the AI may write anything that passes the checks. */
  allowed: string[];
  values: FieldValueRow[];
  total: number;
  corrected: number;
};

/** What the AI wrote per rule and field, most used field first. Reads the last `limit` filled fields. */
export async function fieldReport(db: Queryable, accountId: string, limit = 5000): Promise<FieldReport[]> {
  const rows = await db.query(
    `select a.type, a.params, a.status, a.policy_reason, a.filled, coalesce(a.rule_name, d.rule_name, 'Deleted rule') as rule_name, r.id as rule_id, r.name as current_name, r.actions, d.id as decision_id, d.created_at
     from actions_log a join decisions d on d.id = a.decision_id left join rules r on r.id = a.rule_id
     where d.mail_account_id = $1 and a.filled is not null order by d.created_at desc, a.position limit $2`,
    [accountId, limit],
  );
  const reports = new Map<string, FieldReport>();
  for (const row of rows) {
    for (const field of row.filled as FilledField[]) {
      const key = JSON.stringify([row.rule_id ?? `deleted:${row.rule_name}`, row.type, field.param, field.template]);
      const now = (row.actions as { type: string; params?: Record<string, string>; allowed?: string[] }[] | null)?.find((action) => action.type === row.type && action.params?.[field.param] === field.template);
      const report: FieldReport = reports.get(key) ?? {
        ruleId: row.rule_id, ruleName: row.current_name ?? row.rule_name, type: row.type, param: field.param, kind: field.kind, template: field.template, current: Boolean(now),
        allowed: now?.allowed ?? [], values: [], total: 0, corrected: 0,
      };
      reports.set(key, report);
      const value = field.result === null ? null : field.parts.map((part) => part.value).filter(Boolean).join(", ");
      const edited = field.result !== null && field.kind !== "guidance" && row.params?.[field.param] !== field.result && row.policy_reason === APPROVED_REASON ? String(row.params?.[field.param] ?? "") : null;
      const corrected = field.result !== null && (edited !== null || ["rejected", "undone"].includes(row.status) || (row.status === "cancelled" && row.policy_reason === CANCELLED_BY_USER));
      let entry = report.values.find((other) => other.value === value);
      if (!entry) report.values.push((entry = { value, used: 0, corrected: 0, changedTo: [], problem: field.problem ?? null, lastAt: row.created_at, lastDecisionId: row.decision_id }));
      entry.used++;
      report.total++;
      if (corrected) {
        entry.corrected++;
        report.corrected++;
      }
      if (edited && !entry.changedTo.includes(edited)) entry.changedTo.push(edited);
    }
  }
  for (const report of reports.values()) report.values.sort((a, b) => Number(a.value === null) - Number(b.value === null) || b.used - a.used);
  return [...reports.values()].sort((a, b) => b.total - a.total);
}

/** The rule's actions with one field limited to `allowed` ([] lifts the limit), or why that cannot be done. */
export function limitField<A extends { type: string; params?: Record<string, string>; allowed?: string[] }>(
  actions: A[], field: { type: string; param: string; template: string }, allowed: string[],
): { ok: true; actions: A[] } | { ok: false; code: "gone" | "too_many"; message: string } {
  const index = actions.findIndex((action) => action.type === field.type && action.params?.[field.param] === field.template);
  if (index < 0) return { ok: false, code: "gone", message: "The rule was changed and no longer has this field. Edit the rule instead." };
  const values = allowed.filter((value, at) => allowed.findIndex((other) => other.toLowerCase() === value.toLowerCase()) === at);
  if (values.length > MAX_ALLOWED) return { ok: false, code: "too_many", message: `A list can have at most ${MAX_ALLOWED} values.` };
  const { allowed: _before, ...rest } = actions[index]!;
  return { ok: true, actions: actions.with(index, (values.length ? { ...rest, allowed: values } : rest) as A) };
}
