import { createHash, randomBytes, randomUUID } from "node:crypto";
import { grantableRoles, may, type Role } from "@app/core";
import type { Actor } from "../actor";
import { normalizeEmail, type AuthUser } from "../auth";
import type { Db, Queryable } from "../db";
import { memberAccess } from "../mailboxes";
import { companyLimitProblem } from "../billing/limits";
import { companyOfMailbox } from "../billing/store";
import { newPersonProblem } from "../companies";
import { recordTeamEvent } from "./events";
import { lockTeam, teamRefused, type TeamResult } from "./members";

/**
 * Invitations by link. The link holds 256 random bits, is shown once, and only
 * its fingerprint is stored. It works once, until it expires or is withdrawn,
 * and only while the person who made it could still give out that role.
 */
export const INVITE_DAYS = { min: 1, max: 30, default: 7 } as const;
export const MAX_OPEN_INVITATIONS = 50;
export const MAX_MEMBERS = 100;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const fingerprintOf = (token: string) => createHash("sha256").update(token).digest("hex");

export type InvitationState = "open" | "accepted" | "revoked" | "expired";
export type Invitation = {
  id: string; role: Role; email: string | null; note: string | null; createdBy: string | null; createdAt: string; expiresAt: string;
  acceptedBy: string | null; acceptedAt: string | null; revokedAt: string | null; state: InvitationState;
};
const iso = (value: any): string | null => (value ? new Date(value).toISOString() : null);
const toInvitation = (row: any): Invitation => ({
  id: row.id, role: row.role, email: row.email, note: row.note, createdBy: row.created_name ?? null, createdAt: iso(row.created_at)!, expiresAt: iso(row.expires_at)!,
  acceptedBy: row.accepted_name ?? null, acceptedAt: iso(row.accepted_at), revokedAt: iso(row.revoked_at),
  state: row.accepted_at ? "accepted" : row.revoked_at ? "revoked" : row.expired ? "expired" : "open",
});

export async function listInvitations(db: Queryable, accountId: string): Promise<Invitation[]> {
  const name = (alias: string) => `coalesce(nullif(trim(${alias}.name), ''), ${alias}.email)`;
  const rows = await db.query(
    `select i.*, i.expires_at <= now() as expired, ${name("c")} as created_name, ${name("t")} as accepted_name from team_invitations i
     left join users c on c.id = i.created_by left join users t on t.id = i.accepted_by where i.mail_account_id = $1 order by i.created_at desc, i.id limit 200`,
    [accountId],
  );
  return rows.map(toInvitation);
}

/** Make an invitation. `token` goes into the link and is not available again. */
export async function createInvitation(
  db: Db, actor: Actor, input: { role: string; email?: string | null; note?: string | null; days?: number },
): Promise<TeamResult<{ id: string; token: string; expiresAt: Date }>> {
  const days = input.days ?? INVITE_DAYS.default;
  if (!Number.isInteger(days) || days < INVITE_DAYS.min || days > INVITE_DAYS.max) return { ok: false, code: "invalid", error: `Choose between ${INVITE_DAYS.min} and ${INVITE_DAYS.max} days.` };
  const email = input.email?.trim() ? normalizeEmail(input.email) : null;
  return db.tx(async (tx) => {
    const { me, roles } = await lockTeam(tx, actor);
    if (!may(me, "team")) return teamRefused("Only the owner and admins can invite people.");
    if (!grantableRoles(me!.role).includes(input.role as Role)) return { ok: false as const, code: "invalid" as const, error: "Choose admin, member or viewer." };
    if (roles.size >= MAX_MEMBERS) return { ok: false as const, code: "invalid" as const, error: `A team can have at most ${MAX_MEMBERS} people.` };
    if (email && (await tx.query("select 1 from mailbox_members m join users u on u.id = m.user_id where m.mailbox_id = $1 and lower(u.email) = $2", [actor.accountId, email])).length) {
      return { ok: false as const, code: "invalid" as const, error: "That person is already in the team." };
    }
    const [open] = await tx.query<{ n: number }>("select count(*)::int as n from team_invitations where mail_account_id = $1 and accepted_at is null and revoked_at is null and expires_at > now()", [actor.accountId]);
    if (open!.n >= MAX_OPEN_INVITATIONS) return { ok: false as const, code: "invalid" as const, error: "There are too many open invitations. Withdraw some first." };
    const full = await newPersonProblem(tx, { companyId: (await companyOfMailbox(tx, actor.accountId))!, userId: actor.userId, email });
    if (full) return { ok: false as const, code: "invalid" as const, error: full };
    const id = `inv_${randomUUID()}`;
    const token = randomBytes(32).toString("base64url");
    const [row] = await tx.query(
      `insert into team_invitations (id, mail_account_id, token_hash, role, email, note, created_by, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8)) returning expires_at`,
      [id, actor.accountId, fingerprintOf(token), input.role, email, input.note?.trim().slice(0, 300) || null, actor.userId, days],
    );
    await recordTeamEvent(tx, { accountId: actor.accountId, kind: "invited", detail: { role: input.role, email }, actor });
    return { ok: true as const, id, token, expiresAt: row.expires_at };
  });
}

export async function revokeInvitation(db: Db, actor: Actor, id: string): Promise<TeamResult> {
  return db.tx(async (tx) => {
    const { me } = await lockTeam(tx, actor);
    if (!may(me, "team")) return teamRefused("Only the owner and admins can withdraw an invitation.");
    const [row] = await tx.query("update team_invitations set revoked_at = now() where id = $1 and mail_account_id = $2 and accepted_at is null and revoked_at is null returning role, email", [id, actor.accountId]);
    if (!row) return { ok: false as const, code: "not_found" as const, error: "That invitation is not open any more." };
    await recordTeamEvent(tx, { accountId: actor.accountId, kind: "invitation_revoked", detail: { role: row.role, email: row.email }, actor });
    return { ok: true as const };
  });
}

export type InvitationOffer =
  | { ok: true; mailboxId: string; mailbox: string; team: string | null; role: Role; note: string | null; from: string | null; expiresAt: string; already: boolean }
  | { ok: false; reason: "gone" | "other_address"; };

/** `for update` when it is about to be used. */
async function findOffer(db: Queryable, token: string, user: AuthUser, lock: boolean) {
  if (!TOKEN.test(token)) return null;
  const [row] = await db.query(
    `select i.*, a.email as mailbox from team_invitations i join mail_accounts a on a.id = i.mail_account_id
     where i.token_hash = $1 and i.accepted_at is null and i.revoked_at is null and i.expires_at > now() ${lock ? "for update of i" : ""}`,
    [fingerprintOf(token)],
  );
  if (!row) return null;
  // Whoever made it must still be able to give out this role.
  const from = row.created_by ? await memberAccess(db, row.created_by, row.mail_account_id) : null;
  if (!from || !grantableRoles(from.role).includes(row.role)) return null;
  return { row, from, wrongAddress: row.email !== null && row.email !== normalizeEmail(user.email) };
}

/** What a link offers the person who opened it. Used, expired, withdrawn and invented links look the same. */
export async function readInvitation(db: Queryable, token: string, user: AuthUser): Promise<InvitationOffer> {
  const found = await findOffer(db, token, user, false);
  if (!found) return { ok: false, reason: "gone" };
  if (found.wrongAddress) return { ok: false, reason: "other_address" };
  const { row, from } = found;
  const [settings] = await db.query("select name from team_settings where mail_account_id = $1", [row.mail_account_id]);
  return {
    ok: true, mailboxId: row.mail_account_id, mailbox: row.mailbox, team: settings?.name ?? null, role: row.role, note: row.note, from: from.name, expiresAt: iso(row.expires_at)!,
    already: (await memberAccess(db, user.id, row.mail_account_id)) !== null,
  };
}

/** Join. The invitation is used up in the same transaction that adds the person, so a link lets in one person. */
export async function acceptInvitation(db: Db, token: string, user: AuthUser): Promise<TeamResult<{ mailboxId: string }>> {
  return db.tx(async (tx) => {
    const found = await findOffer(tx, token, user, true);
    if (!found) return { ok: false as const, code: "not_found" as const, error: "This invitation does not work any more. Ask for a new one." };
    if (found.wrongAddress) return teamRefused("This invitation is for another email address. Sign in with that address.");
    const { row } = found;
    const accountId = row.mail_account_id as string;
    // Someone already in the team keeps the role they have; the link stays unused for the person it was meant for.
    if (await memberAccess(tx, user.id, accountId)) return { ok: false as const, code: "invalid" as const, error: "You are already in this team." };
    const [size] = await tx.query<{ n: number }>("select count(*)::int as n from mailbox_members where mailbox_id = $1", [accountId]);
    if (size!.n >= MAX_MEMBERS) return { ok: false as const, code: "invalid" as const, error: "This team is full." };
    // Somebody who works in another mailbox of the company takes no new place.
    const companyId = (await companyOfMailbox(tx, accountId))!;
    const known = await tx.query("select 1 from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where a.organization_id = $1 and m.user_id = $2 limit 1", [companyId, user.id]);
    if (!known.length && (await companyLimitProblem(tx, companyId, "people"))) return { ok: false as const, code: "invalid" as const, error: "This company has as many people as its plan allows. Ask whoever invited you." };
    const added = await tx.query(
      `insert into mailbox_members (user_id, mailbox_id, role, is_default) values ($1, $2, $3, not exists (select 1 from mailbox_members where user_id = $1 and is_default))
       on conflict do nothing returning user_id`,
      [user.id, accountId, row.role],
    );
    if (!added.length) return { ok: false as const, code: "invalid" as const, error: "You are already in this team." };
    await tx.query("update team_invitations set accepted_at = now(), accepted_by = $2 where id = $1", [row.id, user.id]);
    await recordTeamEvent(tx, { accountId, kind: "joined", subjectId: user.id, detail: { role: row.role }, actor: { userId: user.id, name: user.name?.trim() || user.email } });
    return { ok: true as const, mailboxId: accountId };
  });
}
