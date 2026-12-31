import { randomUUID } from "node:crypto";
import type { Role } from "@app/core";
import { may } from "@app/core";
import type { Db, Queryable } from "../db";
import { recordTeamEvent } from "./events";
import { memberAccess } from "../mailboxes";
import type { TeamResult } from "./members";

/** Who has to approve what. The first one in the list that fits an action decides; when none fits, anyone who may approve can. */

export type ApproverRole = Extract<Role, "member" | "admin" | "owner">;
export type ApprovalRule = {
  id: string; position: number; ruleId: string | null; ruleName: string | null; covers: "sends" | "all";
  approverId: string | null; approverName: string | null; approverRole: ApproverRole; needed: 1 | 2;
  /** The named person is still in the team and may approve. When false, `approverRole` decides instead. */
  approverActive: boolean;
};
export type ApprovalRuleInput = { ruleId: string | null; covers: "sends" | "all"; approverId: string | null; approverRole: ApproverRole; needed: 1 | 2 };
export const MAX_APPROVAL_RULES = 30;

const SELECT = `select p.*, r.name as rule_name, coalesce(nullif(trim(u.name), ''), u.email) as approver_name, m.role as approver_member_role, t.send_by
  from team_approval_rules p left join rules r on r.id = p.rule_id left join users u on u.id = p.approver_id
  left join mailbox_members m on m.user_id = p.approver_id and m.mailbox_id = p.mail_account_id left join team_settings t on t.mail_account_id = p.mail_account_id`;
const toRule = (row: any): ApprovalRule => ({
  id: row.id, position: row.position, ruleId: row.rule_id, ruleName: row.rule_name, covers: row.covers, approverId: row.approver_id, approverName: row.approver_name,
  approverRole: row.approver_role, needed: row.needed,
  approverActive: row.approver_id !== null && may({ role: row.approver_member_role ?? "" }, "approve"),
});

export async function listApprovalRules(db: Queryable, accountId: string): Promise<ApprovalRule[]> {
  return (await db.query(`${SELECT} where p.mail_account_id = $1 order by p.position, p.created_at, p.id`, [accountId])).map(toRule);
}
export async function getApprovalRule(db: Queryable, accountId: string, id: string): Promise<ApprovalRule | null> {
  const [row] = await db.query(`${SELECT} where p.mail_account_id = $1 and p.id = $2`, [accountId, id]);
  return row ? toRule(row) : null;
}

/** People who could give an approval under a rule: for showing, and for refusing a rule nobody could satisfy. */
export async function eligibleApprovers(db: Queryable, accountId: string, rule: Pick<ApprovalRuleInput, "approverId" | "approverRole" | "needed" | "covers">): Promise<number> {
  const roles = rule.approverId && rule.needed === 1 ? null : rule.approverId ? ["member", "admin", "owner"] : rule.approverRole === "owner" ? ["owner"] : rule.approverRole === "admin" ? ["admin", "owner"] : ["member", "admin", "owner"];
  if (!roles) return 1;
  // Approving something that is sent also needs the right to send.
  const [row] = await db.query<{ n: number }>(
    `select count(*)::int as n from mailbox_members m left join team_settings t on t.mail_account_id = m.mailbox_id
     where m.mailbox_id = $1 and m.role = any($2) and (m.role <> 'member' or coalesce(t.send_by, 'member') = 'member')`,
    [accountId, roles],
  );
  return row!.n;
}

async function problemWith(tx: Queryable, accountId: string, input: ApprovalRuleInput): Promise<string | null> {
  if (input.ruleId && !(await tx.query("select 1 from rules where id = $1 and mail_account_id = $2", [input.ruleId, accountId])).length) return "That rule was not found.";
  if (input.approverId) {
    const access = await memberAccess(tx, input.approverId, accountId);
    if (!may(access, "approve")) return "Choose someone in the team who can approve.";
    if (!may(access, "send")) return "That person cannot send email from this mailbox, so they could not approve a send. Change who may send in the team settings, or choose someone else.";
  }
  if (input.needed === 2 && (await eligibleApprovers(tx, accountId, input)) < 2) return "Two people have to approve, but only one person in the team could. Invite someone or choose a wider role.";
  return null;
}
const lockList = (tx: Queryable, accountId: string) => tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
const detailOf = (input: ApprovalRuleInput) => ({ covers: input.covers, needed: input.needed, role: input.approverRole, ruleId: input.ruleId, personId: input.approverId });

export async function addApprovalRule(db: Db, accountId: string, input: ApprovalRuleInput): Promise<TeamResult<{ id: string }>> {
  return db.tx(async (tx) => {
    await lockList(tx, accountId);
    const problem = await problemWith(tx, accountId, input);
    if (problem) return { ok: false as const, code: "invalid" as const, error: problem };
    const [held] = await tx.query<{ n: number; next: number }>("select count(*)::int as n, coalesce(max(position), -1)::int + 1 as next from team_approval_rules where mail_account_id = $1", [accountId]);
    if (held!.n >= MAX_APPROVAL_RULES) return { ok: false as const, code: "invalid" as const, error: `There can be at most ${MAX_APPROVAL_RULES}.` };
    const id = `apr_${randomUUID()}`;
    await tx.query(
      "insert into team_approval_rules (id, mail_account_id, position, rule_id, covers, approver_id, approver_role, needed) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, accountId, held!.next, input.ruleId, input.covers, input.approverId, input.approverRole, input.needed],
    );
    await recordTeamEvent(tx, { accountId, kind: "approval_rule_added", detail: detailOf(input) });
    return { ok: true as const, id };
  });
}
const GONE = { ok: false, code: "not_found", error: "That approval rule was not found." } as const;
export async function updateApprovalRule(db: Db, accountId: string, id: string, input: ApprovalRuleInput): Promise<TeamResult> {
  return db.tx(async (tx) => {
    await lockList(tx, accountId);
    if (!(await getApprovalRule(tx, accountId, id))) return GONE;
    const problem = await problemWith(tx, accountId, input);
    if (problem) return { ok: false as const, code: "invalid" as const, error: problem };
    await tx.query("update team_approval_rules set rule_id = $3, covers = $4, approver_id = $5, approver_role = $6, needed = $7 where id = $1 and mail_account_id = $2", [id, accountId, input.ruleId, input.covers, input.approverId, input.approverRole, input.needed]);
    await recordTeamEvent(tx, { accountId, kind: "approval_rule_changed", detail: detailOf(input) });
    return { ok: true as const };
  });
}
export async function removeApprovalRule(db: Db, accountId: string, id: string): Promise<TeamResult> {
  return db.tx(async (tx) => {
    const rows = await tx.query("delete from team_approval_rules where id = $1 and mail_account_id = $2 returning id", [id, accountId]);
    if (!rows.length) return GONE;
    await recordTeamEvent(tx, { accountId, kind: "approval_rule_removed" });
    return { ok: true as const };
  });
}
/** Move one up or down. The order decides, because the first one that fits is used. */
export async function moveApprovalRule(db: Db, accountId: string, id: string, direction: "up" | "down"): Promise<TeamResult> {
  return db.tx(async (tx) => {
    await lockList(tx, accountId);
    const ids = (await listApprovalRules(tx, accountId)).map((rule) => rule.id);
    const at = ids.indexOf(id);
    if (at < 0) return GONE;
    const to = direction === "up" ? at - 1 : at + 1;
    if (to >= 0 && to < ids.length) {
      [ids[at], ids[to]] = [ids[to]!, ids[at]!];
      await tx.query("update team_approval_rules p set position = o.n - 1 from unnest($2::text[]) with ordinality as o(id, n) where p.id = o.id and p.mail_account_id = $1", [accountId, ids]);
      await recordTeamEvent(tx, { accountId, kind: "approval_rule_changed", detail: { moved: direction } });
    }
    return { ok: true as const };
  });
}

/** The approval rule that decides about an action, or null when anyone who may approve can. */
export function fittingRule(rules: ApprovalRule[], action: { ruleId: string | null; tier: number }): ApprovalRule | null {
  return rules.find((rule) => (rule.ruleId === null || rule.ruleId === action.ruleId) && (rule.covers === "all" || action.tier >= 2)) ?? null;
}
