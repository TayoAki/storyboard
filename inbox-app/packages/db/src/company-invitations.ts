import { createHash, randomBytes, randomUUID } from "node:crypto";
import { runsCompany, type CompanyRole } from "@app/core";
import { normalizeEmail, type AuthUser } from "./auth";
import { companyInvalid, companyOf, companyRefused, newPersonProblem, type CompanyResult } from "./companies";
import type { Db, Queryable } from "./db";

/**
 * Invitations to a company by link, for colleagues who bring mailboxes of
 * their own. Nobody's mail is opened by one. As with the invitations to a
 * mailbox (team/invitations.ts) the link is shown once, works once, and only
 * while the person who made it could still make it.
 */
export const COMPANY_INVITE_DAYS = 14;
const MAX_OPEN = 50;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const fingerprintOf = (token: string) => createHash("sha256").update(token).digest("hex");
const OPEN = "accepted_at is null and revoked_at is null and expires_at > now()";

export type CompanyInvitation = { id: string; role: CompanyRole; email: string | null; createdBy: string | null; expiresAt: Date };
/** The ones that still work. */
export async function openCompanyInvitations(db: Queryable, companyId: string): Promise<CompanyInvitation[]> {
  const rows = await db.query(`select i.*, coalesce(nullif(trim(u.name), ''), u.email) as by_name from organization_invitations i left join users u on u.id = i.created_by where i.organization_id = $1 and ${OPEN} order by i.created_at desc`, [companyId]);
  return rows.map((row) => ({ id: row.id, role: row.role, email: row.email, createdBy: row.by_name, expiresAt: row.expires_at }));
}

export async function inviteToCompany(db: Db, input: { companyId: string; userId: string; role: string; email?: string | null }): Promise<CompanyResult<{ id: string; token: string; expiresAt: Date }>> {
  const email = input.email?.trim() ? normalizeEmail(input.email) : null;
  return db.tx(async (tx) => {
    await tx.query("select 1 from organizations where id = $1 for update", [input.companyId]);
    const me = (await companyOf(tx, input.userId, input.companyId))?.role;
    if (!runsCompany(me)) return companyRefused("Only the owner and admins can invite people to the company.");
    if (input.role !== "member" && !(input.role === "admin" && me === "owner")) return companyInvalid(input.role === "admin" ? "Only the owner can invite an admin." : "Choose admin or member.");
    if (email && (await tx.query("select 1 from organization_members m join users u on u.id = m.user_id where m.organization_id = $1 and lower(u.email) = $2", [input.companyId, email])).length) return companyInvalid("That person is already in the company.");
    if ((await tx.query(`select 1 from organization_invitations where organization_id = $1 and ${OPEN}`, [input.companyId])).length >= MAX_OPEN) return companyInvalid("There are too many open invitations. Withdraw some first.");
    const problem = await newPersonProblem(tx, { companyId: input.companyId, userId: input.userId, email });
    if (problem) return companyInvalid(problem);
    const id = `cin_${randomUUID()}`;
    const token = randomBytes(32).toString("base64url");
    const [row] = await tx.query("insert into organization_invitations (id, organization_id, token_hash, role, email, created_by, expires_at) values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7)) returning expires_at",
      [id, input.companyId, fingerprintOf(token), input.role, email, input.userId, COMPANY_INVITE_DAYS]);
    return { ok: true as const, id, token, expiresAt: row!.expires_at };
  });
}

export async function revokeCompanyInvitation(db: Queryable, input: { companyId: string; userId: string; id: string }): Promise<CompanyResult> {
  if (!runsCompany((await companyOf(db, input.userId, input.companyId))?.role)) return companyRefused("Only the owner and admins can withdraw an invitation.");
  const rows = await db.query(`update organization_invitations set revoked_at = now() where id = $1 and organization_id = $2 and ${OPEN} returning id`, [input.id, input.companyId]);
  return rows.length ? { ok: true } : { ok: false, code: "not_found", error: "That invitation is not open any more." };
}

async function findOffer(db: Queryable, token: string, user: AuthUser, lock: boolean) {
  if (!TOKEN.test(token)) return null;
  const [row] = await db.query(
    `select i.*, c.name as company, coalesce(nullif(trim(u.name), ''), u.email) as from_name from organization_invitations i join organizations c on c.id = i.organization_id join users u on u.id = i.created_by
     join organization_members m on m.organization_id = i.organization_id and m.user_id = i.created_by and (m.role = 'owner' or (m.role = 'admin' and i.role = 'member'))
     where i.token_hash = $1 and i.accepted_at is null and i.revoked_at is null and i.expires_at > now() ${lock ? "for update of i" : ""}`,
    [fingerprintOf(token)],
  );
  return row ? { row, wrongAddress: row.email !== null && row.email !== normalizeEmail(user.email) } : null;
}

export type CompanyOffer = { ok: true; companyId: string; company: string; role: CompanyRole; from: string; expiresAt: Date; already: boolean } | { ok: false; reason: "gone" | "other_address" };
export async function readCompanyInvitation(db: Queryable, token: string, user: AuthUser): Promise<CompanyOffer> {
  const found = await findOffer(db, token, user, false);
  if (!found) return { ok: false, reason: "gone" };
  if (found.wrongAddress) return { ok: false, reason: "other_address" };
  const { row } = found;
  return { ok: true, companyId: row.organization_id, company: row.company, role: row.role, from: row.from_name, expiresAt: row.expires_at, already: (await companyOf(db, user.id, row.organization_id)) !== null };
}

export async function acceptCompanyInvitation(db: Db, token: string, user: AuthUser): Promise<CompanyResult<{ companyId: string }>> {
  return db.tx(async (tx) => {
    const found = await findOffer(tx, token, user, true);
    if (!found) return { ok: false as const, code: "not_found" as const, error: "This invitation does not work any more. Ask for a new one." };
    if (found.wrongAddress) return companyRefused("This invitation is for another email address. Sign in with that address.");
    const added = await tx.query("insert into organization_members (organization_id, user_id, role) values ($1, $2, $3) on conflict do nothing returning user_id", [found.row.organization_id, user.id, found.row.role]);
    if (!added.length) return companyInvalid("You are already in this company.");
    await tx.query("update organization_invitations set accepted_at = now(), accepted_by = $2 where id = $1", [found.row.id, user.id]);
    return { ok: true as const, companyId: found.row.organization_id };
  });
}
