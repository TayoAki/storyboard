import { randomUUID } from "node:crypto";
import type { Rule } from "@app/core";
import { currentActor } from "./actor";
import type { Db, Queryable } from "./db";
import { rowToRule, upsertRule } from "./repo";
import { noteMoves, updateRule, writeRuleOrder } from "./rule-admin";
import { managedRule, type ManagedRule } from "./managed-rules";

/**
 * Reading and restoring rule history. Writing it is the database's job: a
 * trigger on `rules` (migration 180) adds a row to `rule_versions` in the same
 * transaction as every change, whichever code made it.
 */

/** Who is changing rules. `label` is the signed-in person (for "assistant": the person who confirmed the suggestion), or the name of the API key. */
export type RuleActor = { kind: "person" | "assistant" | "api"; label?: string };
export type RuleChange = "existing" | "created" | "edited" | "turned_on" | "turned_off" | "moved" | "deleted" | "restored" | "digest_added" | "digest_removed";

/**
 * The same database, with every rule change made through it recorded as made
 * by `actor`. Each call runs in a transaction of its own (or in the one `tx`
 * opens), because the name is attached to the transaction.
 */
export function asRuleActor(db: Db, actor: RuleActor): Db {
  const named = <T>(fn: (tx: Queryable) => Promise<T>) =>
    db.tx(async (tx) => {
      await tx.query("select set_config('app.rule_actor', $1, true)", [JSON.stringify(actor)]);
      // Lets an admin change a rule the team has locked (migration 330). Without a known role a locked rule stays as it is.
      await tx.query("select set_config('app.team_role', $1, true)", [currentActor()?.role ?? ""]);
      return fn(tx);
    });
  return { query: (text, params) => named((tx) => tx.query(text, params)), tx: named, close: () => db.close() };
}

export type RuleVersion = {
  version: number;
  change: RuleChange;
  actor: RuleActor | null;
  /** The rule after the change; for a deletion, as it was just before. */
  rule: Rule;
  /** 1-based place in the list after the change, and before it for a move. */
  place: number | null;
  previousPlace: number | null;
  /** Why, when it changed because of something else: a renamed category. */
  reason: string | null;
  /** The digest that started or stopped listing the rule. */
  digest: string | null;
  /** For a restore: the version that was brought back. */
  restoredVersion: number | null;
  at: Date;
};

const toVersion = (row: any): RuleVersion => ({
  version: row.version, change: row.change, actor: row.actor_kind ? { kind: row.actor_kind, ...(row.actor_label ? { label: row.actor_label } : {}) } : null,
  rule: rowToRule(row.snapshot), place: row.place, previousPlace: row.previous_place, restoredVersion: row.restored_version, reason: row.reason, digest: row.extras?.digest ?? null, at: row.created_at,
});

/** Versions of a rule, newest first. Works for a deleted rule too. */
export async function listRuleVersions(db: Queryable, accountId: string, ruleId: string, options: { limit?: number; before?: number } = {}): Promise<RuleVersion[]> {
  const rows = await db.query(
    `select * from rule_versions where mail_account_id = $1 and rule_id = $2 and ($3::int is null or version < $3) order by version desc limit $4`,
    [accountId, ruleId, options.before ?? null, options.limit ?? 50],
  );
  return rows.map(toVersion);
}

/** One version and the one before it, or null when there is no such version. */
export async function getRuleVersion(db: Queryable, accountId: string, ruleId: string, version: number): Promise<{ version: RuleVersion; previous: RuleVersion | null; latest: number } | null> {
  const [found, previous] = await listRuleVersions(db, accountId, ruleId, { before: version + 1, limit: 2 });
  if (!found || found.version !== version) return null;
  const [last] = await db.query<{ n: number }>("select max(version) as n from rule_versions where mail_account_id = $1 and rule_id = $2", [accountId, ruleId]);
  return { version: found, previous: previous ?? null, latest: last!.n };
}

/** A managed rule is decided on its own screen, so an old version of it must not come back from here. */
export const isManagedRule = (accountId: string, ruleId: string) => managedRule(accountId, ruleId) !== null;

const latestVersion = async (tx: Queryable, accountId: string, ruleId: string) =>
  (await tx.query<{ n: number | null }>("select max(version) as n from rule_versions where mail_account_id = $1 and rule_id = $2", [accountId, ruleId]))[0]!.n;
/** Say why rules are about to change, for the rest of this transaction. Shown in each changed rule's history. */
export const noteRuleReason = (tx: Queryable, reason: string) => tx.query("select set_config('app.rule_reason', $1, true)", [reason]);
const markRestore = (tx: Queryable, version: number) => tx.query("select set_config('app.rule_restored', $1, true)", [String(version)]);

export type RestoreResult = "restored" | "unchanged" | "missing" | "deleted" | "managed";

/**
 * Make a rule what it was at an earlier version: every setting, and on or off,
 * but not its place in the list. Throws the unique violation (23505) when
 * another rule has taken the old name.
 */
export async function restoreRuleVersion(db: Db, accountId: string, ruleId: string, version: number): Promise<RestoreResult> {
  if (isManagedRule(accountId, ruleId)) return "managed";
  return db.tx(async (tx) => {
    const found = await getRuleVersion(tx, accountId, ruleId, version);
    if (!found) return "missing";
    if (!(await tx.query("select 1 from rules where id = $1 and mail_account_id = $2 for update", [ruleId, accountId])).length) return "deleted";
    const before = await latestVersion(tx, accountId, ruleId);
    await markRestore(tx, version);
    await updateRule(tx, accountId, ruleId, found.version.rule);
    return (await latestVersion(tx, accountId, ruleId)) === before ? "unchanged" : "restored";
  });
}

export type DeletedRule = { id: string; version: number; actor: RuleActor | null; rule: Rule; deletedAt: Date; patterns: number; managed: ManagedRule | null };

/** Rules that were deleted and not brought back, latest first. */
export async function listDeletedRules(db: Queryable, accountId: string, limit = 100): Promise<DeletedRule[]> {
  const rows = await db.query(
    `select v.* from rule_versions v
     where v.mail_account_id = $1 and v.change = 'deleted'
       and not exists (select 1 from rules r where r.id = v.rule_id)
       and not exists (select 1 from rule_versions later where later.mail_account_id = $1 and later.rule_id = v.rule_id and later.version > v.version)
     order by v.created_at desc limit $2`,
    [accountId, limit],
  );
  return rows.map((row) => {
    const { version, actor, rule, at } = toVersion(row);
    return { id: row.rule_id, version, actor, rule, deletedAt: at, patterns: row.extras.patterns?.length ?? 0, managed: managedRule(accountId, row.rule_id) };
  });
}

/**
 * Bring back a deleted rule under its old id, at its old place, with its
 * learned patterns, its set and its digests (when those still exist). It comes back
 * switched off, so it cannot act before the user has looked at it.
 */
export async function restoreDeletedRule(db: Db, accountId: string, ruleId: string): Promise<{ id: string; name: string } | "missing" | "managed"> {
  if (isManagedRule(accountId, ruleId)) return "managed";
  return db.tx(async (tx) => {
    // The account's rules are locked in list order, as in every other change of the order.
    const current = await tx.query<{ id: string; name: string }>("select id, name from rules where mail_account_id = $1 order by position, created_at for update", [accountId]);
    const deleted = (await listDeletedRules(tx, accountId, 1000)).find((entry) => entry.id === ruleId);
    if (!deleted) return "missing";
    const [row] = await tx.query("select place, extras from rule_versions where mail_account_id = $1 and rule_id = $2 and version = $3", [accountId, ruleId, deleted.version]);

    const taken = new Set(current.map((rule) => rule.name.toLowerCase()));
    let name = deleted.rule.name;
    for (let n = 1; taken.has(name.toLowerCase()); n++) name = `${deleted.rule.name.slice(0, 64)} (restored${n > 1 ? ` ${n}` : ""})`;

    await markRestore(tx, deleted.version);
    const { position: _position, ...rule } = deleted.rule;
    await upsertRule(tx, accountId, { ...rule, id: ruleId, name, enabled: false });
    const order = current.map((entry) => entry.id);
    order.splice(Math.min(Math.max((row.place ?? order.length + 1) - 1, 0), order.length), 0, ruleId);
    await noteMoves(tx, {});
    await writeRuleOrder(tx, accountId, order);
    // The version was written while the rule was still at the bottom.
    await tx.query("update rule_versions set place = $4 where mail_account_id = $1 and rule_id = $2 and version = $3", [accountId, ruleId, deleted.version + 1, order.indexOf(ruleId) + 1]);

    for (const pattern of row.extras.patterns ?? []) {
      await tx.query(
        "insert into sender_patterns (id, mail_account_id, rule_id, field, value, exclude, source) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing",
        [`pat_${randomUUID()}`, accountId, ruleId, pattern.field, pattern.value, pattern.exclude, pattern.source],
      );
    }
    if (row.extras.setId) await tx.query("insert into rule_set_rules (rule_id, set_id) select $1, id from rule_sets where id = $2 and mail_account_id = $3 on conflict do nothing", [ruleId, row.extras.setId, accountId]);
    await tx.query(
      "insert into digest_rules (digest_id, rule_id) select id, $1 from digest_definitions where mail_account_id = $2 and rule_scope = 'chosen' and id = any($3) on conflict do nothing",
      [ruleId, accountId, row.extras.digestIds ?? []],
    );
    return { id: ruleId, name };
  });
}
