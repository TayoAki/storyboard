import { createHash } from "node:crypto";
import { may, refusal, ROLES, type Access } from "@app/core";
import { currentActor, type Actor } from "../actor";
import type { Queryable } from "../db";
import { fittingRule, listApprovalRules, type ApprovalRule } from "./approval-rules";
import { recordTeamEvent } from "./events";

/**
 * The one gate every approval passes, called by approveAction() and
 * rejectAction() inside their own transaction: the review page, the developer
 * API and Telegram buttons all end there.
 */

/** Who is deciding, and where. Without one, the person the request is for; in the worker, nobody. */
export type Decider = { actor: Actor | null; via?: "app" | "api" | "telegram" };
export type HeldOutcome = "needs_second" | "not_allowed";
/** The action was not started: a second person has to approve it, or this person may not. */
export class ApprovalHeld extends Error {
  constructor(public outcome: HeldOutcome, message: string) {
    super(message);
    this.name = "ApprovalHeld";
  }
}
export type Gate = { go: true } | { go: false; outcome: HeldOutcome; message: string };
const held = (outcome: HeldOutcome, message: string): Gate => ({ go: false, outcome, message });

const ROLE_ONE: Record<string, string> = { member: "a member", admin: "an admin", owner: "the owner" };
/** "Dana", "an admin", "Dana and one more person", "two admins". */
export function approverWords(rule: Pick<ApprovalRule, "approverId" | "approverName" | "approverActive" | "approverRole" | "needed">): string {
  if (rule.approverId && rule.approverActive) return rule.needed === 2 ? `${rule.approverName} and one more person` : rule.approverName!;
  return rule.needed === 2 ? `two ${rule.approverRole === "member" ? "members" : "admins"}` : ROLE_ONE[rule.approverRole]!;
}

const holdsRole = (access: Access, role: string) => ROLES.indexOf(access.role as (typeof ROLES)[number]) >= ROLES.indexOf(role as (typeof ROLES)[number]);
/** Whether an approval by this person counts under the rule. */
export function countsFor(rule: ApprovalRule | null, person: Access & { userId: string }): boolean {
  if (!rule) return true;
  if (rule.approverId && rule.approverActive) return person.userId === rule.approverId || rule.needed === 2;
  return holdsRole(person, rule.approverRole);
}

const hashOf = (type: string, params: unknown) => createHash("sha256").update(JSON.stringify([type, Object.entries((params ?? {}) as object).sort(([a], [b]) => (a < b ? -1 : 1))])).digest("hex");

async function note(tx: Queryable, input: { accountId: string; actionId: string; actor: Actor; decision: "approve" | "reject"; final: boolean; hash: string | null; via: string }) {
  await tx.query(
    `insert into team_approvals (mail_account_id, action_id, user_id, user_name, decision, final, shown_hash, via) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (action_id, user_id) do update set decision = excluded.decision, final = excluded.final, shown_hash = excluded.shown_hash, via = excluded.via, at = now()`,
    [input.accountId, input.actionId, input.actor.userId, input.actor.name, input.decision, input.final, input.hash, input.via],
  );
}

export async function approvalGate(tx: Queryable, actionId: string, decision: "approve" | "reject", edited: Record<string, string>, by?: Decider): Promise<Gate> {
  const actor = by ? by.actor : currentActor();
  const via = by?.via ?? "app";
  const [action] = await tx.query(
    `select a.id, a.type, a.tier, a.params, a.status, coalesce(a.rule_id, d.rule_id) as rule_id, d.mail_account_id
     from actions_log a join decisions d on d.id = a.decision_id where a.id = $1 for update of a`,
    [actionId],
  );
  // Not there, or decided already: the caller's own guarded update says so.
  if (!action || action.status !== "awaiting_approval") return { go: true };
  const accountId = action.mail_account_id as string;
  if (actor && actor.accountId !== accountId) return held("not_allowed", "This item was not found.");
  if (actor && !may(actor, "approve")) return held("not_allowed", refusal(actor, "approve"));

  if (decision === "reject") {
    // Stopping something is always safe, so any one person who may approve can do it.
    if (actor) {
      await note(tx, { accountId, actionId, actor, decision, final: true, hash: null, via });
      await recordTeamEvent(tx, { accountId, kind: "rejected", detail: { actionId, type: action.type, via }, actor });
    }
    return { go: true };
  }

  if (actor && action.tier >= 2 && !may(actor, "send")) return held("not_allowed", refusal(actor, "send"));
  const rule = fittingRule(await listApprovalRules(tx, accountId), { ruleId: action.rule_id, tier: action.tier });
  if (!actor) return rule ? held("not_allowed", `This has to be approved by ${approverWords(rule)}.`) : { go: true };
  if (!countsFor(rule, actor)) return held("not_allowed", `This has to be approved by ${approverWords(rule!)}.`);

  const hash = hashOf(action.type, { ...action.params, ...edited });
  if (rule?.needed === 2) {
    // The words the next person will see are the ones being approved now.
    if (Object.keys(edited).length) await tx.query("update actions_log set params = params || $2::jsonb where id = $1", [actionId, JSON.stringify(edited)]);
    // An approval of other words does not count, nor one by someone who could not approve today.
    const earlier = await tx.query(
      `select t.user_id, m.role from team_approvals t join mailbox_members m on m.user_id = t.user_id and m.mailbox_id = t.mail_account_id
       where t.action_id = $1 and t.decision = 'approve' and t.shown_hash = $2 and t.user_id <> $3`,
      [actionId, hash, actor.userId],
    );
    const others = earlier
      .map((row) => ({ userId: row.user_id as string, role: row.role as string, policy: actor.policy }))
      .filter((person) => may(person, "approve") && (action.tier < 2 || may(person, "send")) && countsFor(rule, person));
    const named = rule.approverId && rule.approverActive ? rule.approverId : null;
    const complete = others.length >= 1 && (!named || actor.userId === named || others.some((person) => person.userId === named));
    await tx.query("delete from team_approvals where action_id = $1 and decision = 'approve' and shown_hash is distinct from $2", [actionId, hash]);
    await note(tx, { accountId, actionId, actor, decision, final: complete, hash, via });
    if (!complete) {
      await recordTeamEvent(tx, { accountId, kind: "approved_first", detail: { actionId, type: action.type, via }, actor });
      return held("needs_second", named && actor.userId !== named ? `Your approval is recorded. ${rule.approverName} has to approve too before it runs.` : "Your approval is recorded. One more person has to approve before it runs.");
    }
    await tx.query("update team_approvals set final = true where action_id = $1 and decision = 'approve'", [actionId]);
  } else await note(tx, { accountId, actionId, actor, decision, final: true, hash, via });
  await recordTeamEvent(tx, { accountId, kind: "approved", detail: { actionId, type: action.type, via }, actor });
  return { go: true };
}
