import { grantableRoles, isRole, mayManage, may, type Role } from "@app/core";
import type { Actor } from "../actor";
import type { Db, Queryable } from "../db";
import { keepOneDefault, memberAccess } from "../mailboxes";
import { recordTeamEvent } from "./events";

/** The people of a mailbox. What each may do is decided in packages/core/src/access.ts. */

export type Member = {
  id: string; name: string | null; email: string; role: Role; joinedAt: string; lastSeenAt: string | null;
  /** Conversations assigned to them that are not done. */
  assigned: number;
};
export const memberName = (member: Pick<Member, "name" | "email">) => member.name?.trim() || member.email;

const SELECT = `select u.id, u.name, u.email, m.role, m.created_at,
    (select max(s.last_used_at) from sessions s where s.user_id = u.id) as last_seen,
    (select count(*)::int from team_conversations c where c.mail_account_id = m.mailbox_id and c.assignee_id = u.id and c.status <> 'done') as assigned
  from mailbox_members m join users u on u.id = m.user_id join mail_accounts a on a.id = m.mailbox_id`;
const toMember = (row: any): Member => ({
  id: row.id, name: row.name, email: row.email, role: row.role, joinedAt: new Date(row.created_at).toISOString(),
  lastSeenAt: row.last_seen ? new Date(row.last_seen).toISOString() : null, assigned: row.assigned,
});

/** Everyone in the mailbox, the owner first. */
export async function listMembers(db: Queryable, accountId: string): Promise<Member[]> {
  const rows = await db.query(`${SELECT} where m.mailbox_id = $1 order by array_position(array['owner','admin','member','viewer'], m.role), lower(coalesce(nullif(trim(u.name), ''), u.email))`, [accountId]);
  return rows.map(toMember);
}
export async function getMember(db: Queryable, accountId: string, userId: string): Promise<Member | null> {
  const [row] = await db.query(`${SELECT} where m.mailbox_id = $1 and u.id = $2`, [accountId, userId]);
  return row ? toMember(row) : null;
}

export type TeamResult<T = object> = ({ ok: true } & T) | { ok: false; code: "not_found" | "not_allowed" | "invalid"; error: string };
export const NO_MEMBER = { ok: false, code: "not_found", error: "That person is not in this team." } as const;
export const teamRefused = (error: string) => ({ ok: false, code: "not_allowed", error }) as const;

/**
 * Takes the mailbox's list of people for this transaction and reads the
 * actor's role again under that lock. Two admins removing each other at the
 * same moment therefore happen one after the other, and the second one finds
 * they are no longer an admin.
 */
export async function lockTeam(tx: Queryable, actor: Pick<Actor, "userId" | "accountId">): Promise<{ me: Actor | null; roles: Map<string, string> }> {
  const rows = await tx.query<{ user_id: string; role: string }>("select user_id, role from mailbox_members where mailbox_id = $1 order by user_id for update", [actor.accountId]);
  return { me: await memberAccess(tx, actor.userId, actor.accountId), roles: new Map(rows.map((row) => [row.user_id, row.role])) };
}

export async function changeRole(db: Db, actor: Actor, userId: string, role: string): Promise<TeamResult> {
  return db.tx(async (tx) => {
    const { me, roles } = await lockTeam(tx, actor);
    const held = roles.get(userId);
    if (!held) return NO_MEMBER;
    if (!mayManage(me, held)) return teamRefused(held === "owner" ? "The owner’s role changes only by handing over ownership." : "Only the owner and admins can change roles.");
    if (!isRole(role) || !grantableRoles(me!.role).includes(role)) return { ok: false as const, code: "invalid" as const, error: "Choose admin, member or viewer." };
    if (held === role) return { ok: true as const };
    // Before the change, so the log reads in order: the trigger adds what was stopped because of it.
    await recordTeamEvent(tx, { accountId: actor.accountId, kind: "role_changed", subjectId: userId, detail: { from: held, to: role }, actor });
    await tx.query("update mailbox_members set role = $3 where user_id = $1 and mailbox_id = $2", [userId, actor.accountId, role]);
    return { ok: true as const };
  });
}

/** What stops when someone goes, counted beforehand so it can be shown. The work itself is done by the trigger in migration 330. */
export type LeavingWork = { conversations: number; sends: number; approvals: number; keys: number; chats: number; invitations: number };
export async function leavingWork(db: Queryable, accountId: string, userId: string): Promise<LeavingWork> {
  const [row] = await db.query<LeavingWork>(
    `select (select count(*) from team_conversations where mail_account_id = $1 and assignee_id = $2 and status <> 'done')::int as conversations,
       (select count(*) from mailbox_batches where mail_account_id = $1 and requested_by = $2 and kind = 'send_draft' and status = 'queued')::int as sends,
       (select count(*) from team_approvals t join actions_log a on a.id = t.action_id where t.mail_account_id = $1 and t.user_id = $2 and t.decision = 'approve' and a.status in ('scheduled', 'awaiting_approval'))::int as approvals,
       (select count(*) from api_keys where mail_account_id = $1 and created_by = $2 and revoked_at is null)::int as keys,
       (select count(*) from notify_channels where mail_account_id = $1 and linked_user_id = $2)::int as chats,
       (select count(*) from team_invitations where mail_account_id = $1 and created_by = $2 and accepted_at is null and revoked_at is null and expires_at > now())::int as invitations`,
    [accountId, userId],
  );
  return row!;
}

async function moveConversations(tx: Queryable, accountId: string, from: string, to: string): Promise<number> {
  return (await tx.query("update team_conversations set assignee_id = $3, assigned_at = now(), updated_at = now() where mail_account_id = $1 and assignee_id = $2 and status <> 'done' returning 1", [accountId, from, to])).length;
}

/** Who can be given work: anyone in the mailbox who may act on mail. */
export const canTakeWork = (roles: Map<string, string>, userId: string) => may({ role: roles.get(userId) ?? "" }, "act");

/** Give someone's open conversations to a colleague, for a holiday or before they go. */
export async function handOver(db: Db, actor: Actor, input: { from: string; to: string }): Promise<TeamResult<{ moved: number }>> {
  return db.tx(async (tx) => {
    const { me, roles } = await lockTeam(tx, actor);
    if (!may(me, "team")) return teamRefused("Only the owner and admins can hand over someone’s work.");
    if (!roles.has(input.from)) return NO_MEMBER;
    if (input.from === input.to || !canTakeWork(roles, input.to)) return { ok: false as const, code: "invalid" as const, error: "Choose someone else in the team who can work on mail." };
    const moved = await moveConversations(tx, actor.accountId, input.from, input.to);
    if (moved) await recordTeamEvent(tx, { accountId: actor.accountId, kind: "handed_over", subjectId: input.to, detail: { from: input.from, count: moved }, actor });
    return { ok: true as const, moved };
  });
}

/** Without a check: for those that have made theirs (also companies.ts). */
export async function dropMember(tx: Queryable, accountId: string, userId: string) {
  await tx.query("delete from mailbox_members where user_id = $1 and mailbox_id = $2", [userId, accountId]);
  await keepOneDefault(tx, userId);
}

/** Take someone out of the mailbox, at once. Their open conversations go to `handTo`, or to nobody. */
export async function removeMember(db: Db, actor: Actor, userId: string, handTo?: string | null): Promise<TeamResult> {
  return db.tx(async (tx) => {
    const { me, roles } = await lockTeam(tx, actor);
    const held = roles.get(userId);
    if (!held) return NO_MEMBER;
    if (userId === actor.userId) return { ok: false as const, code: "invalid" as const, error: "To go yourself, use “Leave this team”." };
    if (!mayManage(me, held)) return teamRefused(held === "owner" ? "The owner cannot be removed." : "Only the owner and admins can remove people.");
    if (handTo && (handTo === userId || !canTakeWork(roles, handTo))) return { ok: false as const, code: "invalid" as const, error: "Choose someone else in the team who can work on mail." };
    if (handTo) await moveConversations(tx, actor.accountId, userId, handTo);
    await recordTeamEvent(tx, { accountId: actor.accountId, kind: "removed", subjectId: userId, detail: { role: held, ...(handTo ? { handTo } : {}) }, actor });
    await dropMember(tx, actor.accountId, userId);
    return { ok: true as const };
  });
}

export async function leaveTeam(db: Db, actor: Actor): Promise<TeamResult> {
  return db.tx(async (tx) => {
    const { me } = await lockTeam(tx, actor);
    if (!me) return NO_MEMBER;
    if (me.role === "owner") return teamRefused("You own this mailbox. Hand over ownership first, or remove the mailbox on the Mailboxes screen.");
    await recordTeamEvent(tx, { accountId: actor.accountId, kind: "left", subjectId: actor.userId, detail: { role: me.role }, actor });
    await dropMember(tx, actor.accountId, actor.userId);
    return { ok: true as const };
  });
}

/**
 * Make someone else the owner. Both records of it change together: the role,
 * and mail_accounts.user_id, which decides what happens to the mailbox when a
 * person deletes their account. The earlier owner stays as an admin.
 */
export async function transferOwnership(db: Db, actor: Actor, userId: string): Promise<TeamResult> {
  return db.tx(async (tx) => {
    const { me, roles } = await lockTeam(tx, actor);
    if (!may(me, "owner")) return teamRefused("Only the owner can hand over ownership.");
    if (!roles.has(userId)) return NO_MEMBER;
    if (userId === actor.userId || !canTakeWork(roles, userId)) return { ok: false as const, code: "invalid" as const, error: "Choose an admin or a member. A viewer needs another role first." };
    await tx.query("update mailbox_members set role = 'admin' where user_id = $1 and mailbox_id = $2", [actor.userId, actor.accountId]);
    await tx.query("update mailbox_members set role = 'owner' where user_id = $1 and mailbox_id = $2", [userId, actor.accountId]);
    await tx.query("update mail_accounts set user_id = $2 where id = $1", [actor.accountId, userId]);
    await recordTeamEvent(tx, { accountId: actor.accountId, kind: "ownership_moved", subjectId: userId, actor });
    return { ok: true as const };
  });
}
