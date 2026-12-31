import { may } from "@app/core";
import { currentActor, type Actor } from "../actor";
import type { Db, Queryable } from "../db";
import { managedRule } from "../managed-rules";
import { recordTeamEvent } from "./events";
import type { TeamResult } from "./members";

/**
 * Rules the team has fixed. A trigger on `rules` (migration 330) refuses any
 * change to one by someone who is not an admin, whichever route it comes from;
 * the functions here say so in plain words before it gets that far.
 */

/** The code Postgres reports when a locked rule was about to change. */
export const RULE_LOCKED = "IBL01";
export const isRuleLocked = (error: unknown): boolean => (error as { code?: string } | null)?.code === RULE_LOCKED;
/** The code for a rule that sends by itself, in a team where only admins may send (migration 332). */
export const RULE_SENDS = "IBL02";
/** A change to rules this person may not make. The message is written for them. */
export const isRuleRefused = (error: unknown): error is Error => isRuleLocked(error) || (error as { code?: string } | null)?.code === RULE_SENDS;
export const LOCKED_TEXT = "An admin has locked this rule. Ask an admin to change it.";
export const LOCKED_ORDER_TEXT = "Some rules are locked, so only an admin can change the order: the order decides which rules get to run.";

export type SharedRule = { id: string; name: string; enabled: boolean; position: number; locked: boolean; lockedBy: string | null; reason: string | null; lockedAt: string | null; inSet: string | null; managed: boolean };
export async function listSharedRules(db: Queryable, accountId: string): Promise<SharedRule[]> {
  const rows = await db.query(
    `select r.id, r.name, r.enabled, r.position, l.rule_id is not null as locked, coalesce(nullif(trim(u.name), ''), u.email) as locked_by, l.reason, l.at, s.name as set_name
     from rules r left join team_rule_locks l on l.rule_id = r.id left join users u on u.id = l.locked_by
       left join rule_set_rules m on m.rule_id = r.id left join rule_sets s on s.id = m.set_id
     where r.mail_account_id = $1 order by r.position, r.created_at`,
    [accountId],
  );
  return rows.map((row, index) => ({
    id: row.id, name: row.name, enabled: row.enabled, position: index + 1, locked: row.locked, lockedBy: row.locked_by, reason: row.reason,
    lockedAt: row.at ? new Date(row.at).toISOString() : null, inSet: row.set_name, managed: managedRule(accountId, row.id) !== null,
  }));
}

export async function lockRule(db: Db, actor: Actor, ruleId: string, reason?: string | null): Promise<TeamResult> {
  if (!may(actor, "team")) return { ok: false, code: "not_allowed", error: "Only the owner and admins can lock a rule." };
  return db.tx(async (tx) => {
    const [rule] = await tx.query("select r.name, r.enabled, s.name as set_name from rules r left join rule_set_rules m on m.rule_id = r.id left join rule_sets s on s.id = m.set_id where r.id = $1 and r.mail_account_id = $2 for update of r", [ruleId, actor.accountId]);
    if (!rule) return { ok: false as const, code: "not_found" as const, error: "That rule was not found." };
    const invalid = (error: string) => ({ ok: false as const, code: "invalid" as const, error });
    const managed = managedRule(actor.accountId, ruleId);
    if (managed) return invalid(`The app keeps this rule itself. It follows the ${managed.screen} screen and cannot be locked.`);
    if (!rule.enabled) return invalid("Turn the rule on first: a locked rule is one that always runs.");
    if (rule.set_name) return invalid(`The rule is in the set “${rule.set_name}”, which can be switched off. Take it out of the set first.`);
    const added = await tx.query("insert into team_rule_locks (rule_id, mail_account_id, locked_by, reason) values ($1, $2, $3, $4) on conflict do nothing returning rule_id", [ruleId, actor.accountId, actor.userId, reason?.trim().slice(0, 200) || null]);
    if (added.length) await recordTeamEvent(tx, { accountId: actor.accountId, kind: "rule_locked", detail: { ruleId, name: rule.name }, actor });
    return { ok: true as const };
  });
}

export async function unlockRule(db: Db, actor: Actor, ruleId: string): Promise<TeamResult> {
  if (!may(actor, "team")) return { ok: false, code: "not_allowed", error: "Only the owner and admins can unlock a rule." };
  return db.tx(async (tx) => {
    const [gone] = await tx.query("delete from team_rule_locks l using rules r where r.id = l.rule_id and l.rule_id = $1 and l.mail_account_id = $2 returning r.name", [ruleId, actor.accountId]);
    if (!gone) return { ok: false as const, code: "not_found" as const, error: "That rule is not locked." };
    await recordTeamEvent(tx, { accountId: actor.accountId, kind: "rule_unlocked", detail: { ruleId, name: gone.name }, actor });
    return { ok: true as const };
  });
}

/** Why this person may not change this rule (or, without an id, the order of rules), or null. */
export async function ruleLockProblem(db: Queryable, actor: Pick<Actor, "accountId" | "role"> & Partial<Actor>, ruleId?: string): Promise<string | null> {
  if (may(actor, "team")) return null;
  const rows = await db.query("select 1 from team_rule_locks where mail_account_id = $1 and ($2::text is null or rule_id = $2) limit 1", [actor.accountId, ruleId ?? null]);
  return rows.length ? (ruleId ? LOCKED_TEXT : LOCKED_ORDER_TEXT) : null;
}

/**
 * For what changes when a rule runs without touching the rule itself: a learned
 * sender, a rule set. Throws (see `isRuleRefused`) when the person this request
 * is for may not change one of these rules. The app acting for itself may.
 */
export async function assertMayChangeRules(db: Queryable, accountId: string, ruleIds: string[]): Promise<void> {
  const actor = currentActor();
  if (!actor || may(actor, "team") || ruleIds.length === 0) return;
  const [found] = await db.query(
    `select bool_or(l.rule_id is not null) as locked, bool_or(rule_sends_alone(r)) as sends
     from rules r left join team_rule_locks l on l.rule_id = r.id where r.mail_account_id = $1 and r.id = any($2)`,
    [accountId, ruleIds],
  );
  if (found?.locked) throw Object.assign(new Error(LOCKED_TEXT), { code: RULE_LOCKED });
  if (found?.sends && !may(actor, "send")) throw Object.assign(new Error("In this team only the owner and admins can send email, so only they can change when a rule that sends by itself runs."), { code: RULE_SENDS });
}
