import { randomUUID } from "node:crypto";
import { nextScheduleChange, ruleSetState, type Rule, type RuleSetSchedule, type RuleSetState } from "@app/core";
import type { Db, Queryable } from "./db";
import { listRules } from "./repo";
import { getAccountSettings } from "./settings";
import { assertMayChangeRules } from "./team/locks";

/** Named groups of rules, turned on and off together. A rule is in at most one set. */
export type RuleSet = {
  id: string;
  name: string;
  enabled: boolean;
  schedule: RuleSetSchedule | null;
  /** In list order. */
  rules: { id: string; name: string; enabled: boolean }[];
  /** Whether its rules may match at the moment asked about. */
  state: RuleSetState;
  /** When the schedule next turns the set on or off. Null when it never does, or the set is switched off. */
  nextChange: Date | null;
};
export type RuleSetInput = { name: string; enabled: boolean; schedule: RuleSetSchedule | null; ruleIds: string[] };

export async function listRuleSets(db: Queryable, accountId: string, now = new Date()): Promise<{ sets: RuleSet[]; timezone: string }> {
  const { timezone } = await getAccountSettings(db, accountId);
  const rows = await db.query(
    `select s.id, s.name, s.enabled, s.schedule,
       coalesce((select json_agg(json_build_object('id', r.id, 'name', r.name, 'enabled', r.enabled) order by r.position, r.created_at)
                 from rule_set_rules m join rules r on r.id = m.rule_id where m.set_id = s.id), '[]'::json) as rules
     from rule_sets s where s.mail_account_id = $1 order by lower(s.name)`,
    [accountId],
  );
  const sets = rows.map((row): RuleSet => ({
    id: row.id, name: row.name, enabled: row.enabled, schedule: row.schedule, rules: row.rules, state: ruleSetState(row, now, timezone),
    nextChange: row.enabled && row.schedule ? nextScheduleChange(row.schedule, now, timezone) : null,
  }));
  return { sets, timezone };
}

export async function getRuleSet(db: Queryable, accountId: string, id: string, now = new Date()): Promise<RuleSet | null> {
  return (await listRuleSets(db, accountId, now)).sets.find((set) => set.id === id) ?? null;
}

/** Put exactly these rules in the set. A rule that was in another set moves. False when a rule is not the account's. */
async function writeMembers(tx: Queryable, accountId: string, setId: string, ruleIds: string[]): Promise<boolean> {
  const wanted = [...new Set(ruleIds)];
  const owned = await tx.query("select id from rules where mail_account_id = $1 and id = any($2)", [accountId, wanted]);
  if (owned.length !== wanted.length) return false;
  await tx.query("delete from rule_set_rules where set_id = $1 and rule_id <> all($2)", [setId, wanted]);
  await tx.query("insert into rule_set_rules (rule_id, set_id) select unnest($2::text[]), $1 on conflict (rule_id) do update set set_id = excluded.set_id", [setId, wanted]);
  return true;
}

/** Being in a set decides when a rule runs, so whoever changes one must be allowed to change the rules in it. */
async function checkMembers(db: Queryable, accountId: string, setId: string | null, ruleIds: string[] = []): Promise<void> {
  const now = setId ? await db.query("select m.rule_id from rule_set_rules m join rule_sets s on s.id = m.set_id where s.id = $1 and s.mail_account_id = $2", [setId, accountId]) : [];
  await assertMayChangeRules(db, accountId, [...now.map((row) => row.rule_id as string), ...ruleIds]);
}

class UnknownRule extends Error {}
const orUnknownRule = (error: unknown) => {
  if (error instanceof UnknownRule) return "unknown_rule" as const;
  throw error;
};

/** Throws the unique violation (23505) when the account already has a set with that name. */
export async function createRuleSet(db: Db, accountId: string, input: RuleSetInput): Promise<string | "unknown_rule"> {
  return db
    .tx(async (tx) => {
      await checkMembers(tx, accountId, null, input.ruleIds);
      const id = `set_${randomUUID()}`;
      await tx.query("insert into rule_sets (id, mail_account_id, name, enabled, schedule) values ($1,$2,$3,$4,$5)", [id, accountId, input.name, input.enabled, input.schedule ? JSON.stringify(input.schedule) : null]);
      if (!(await writeMembers(tx, accountId, id, input.ruleIds))) throw new UnknownRule();
      return id;
    })
    .catch(orUnknownRule);
}

export async function updateRuleSet(db: Db, accountId: string, id: string, input: RuleSetInput): Promise<boolean | "unknown_rule"> {
  return db
    .tx(async (tx) => {
      await checkMembers(tx, accountId, id, input.ruleIds);
      const rows = await tx.query("update rule_sets set name = $3, enabled = $4, schedule = $5, updated_at = now() where id = $1 and mail_account_id = $2 returning id", [
        id, accountId, input.name, input.enabled, input.schedule ? JSON.stringify(input.schedule) : null,
      ]);
      if (!rows.length) return false;
      if (!(await writeMembers(tx, accountId, id, input.ruleIds))) throw new UnknownRule();
      return true;
    })
    .catch(orUnknownRule);
}

export async function setRuleSetEnabled(db: Queryable, accountId: string, id: string, enabled: boolean): Promise<boolean> {
  if (enabled) await checkMembers(db, accountId, id);
  return (await db.query("update rule_sets set enabled = $3, updated_at = now() where id = $1 and mail_account_id = $2 returning id", [id, accountId, enabled])).length > 0;
}

/** Delete the set. Its rules stay, and from then on only their own on/off switch counts. */
export async function deleteRuleSet(db: Queryable, accountId: string, id: string): Promise<boolean> {
  await checkMembers(db, accountId, id);
  return (await db.query("delete from rule_sets where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

/**
 * The account's rules as they apply right now: a rule in a set that is off
 * (switched off, or outside its schedule) is returned as off. Use this instead
 * of `listRules` wherever rules are matched against mail.
 */
export async function listRulesForMatching(db: Queryable, accountId: string, now = new Date()): Promise<Rule[]> {
  const rules = await listRules(db, accountId);
  const members = await db.query("select m.rule_id, s.enabled, s.schedule from rule_set_rules m join rule_sets s on s.id = m.set_id where s.mail_account_id = $1", [accountId]);
  if (members.length === 0) return rules;
  const { timezone } = await getAccountSettings(db, accountId);
  const off = new Set(members.filter((row) => !ruleSetState({ enabled: row.enabled, schedule: row.schedule }, now, timezone).on).map((row) => row.rule_id));
  return rules.map((rule) => (off.has(rule.id) ? { ...rule, enabled: false } : rule));
}
