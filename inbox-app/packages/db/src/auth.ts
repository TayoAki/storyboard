import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AccessPolicy } from "@app/core";
import type { Db, Queryable } from "./db";

/**
 * Users and sessions.
 *
 * A session is a random token held only by the browser (in an httpOnly
 * cookie). The database keeps a SHA-256 hash of it, so a copy of the table is
 * not a set of working sign-ins. Every function takes `now` so tests can move
 * the clock.
 */

/** A session lasts this long after it was last used... */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** ...but never longer than this after sign-in, however busy it is. */
export const SESSION_MAX_MS = 90 * 24 * 60 * 60 * 1000;
/** "Last used" and the expiry are written at most this often, so a page load is usually a read only. */
export const SESSION_RENEW_AFTER_MS = 10 * 60 * 1000;

export type AuthUser = { id: string; email: string; name: string | null };
export type SignInMethodId = "dev" | "google";

/** A valid session with its user and the mailbox it is looking at (null when the user has none). */
export type SessionView = {
  id: string;
  user: AuthUser;
  method: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  /** With this person's role there, and the team's settings for what members may do. */
  mailbox: { id: string; provider: string; role: string; policy: AccessPolicy } | null;
};

/** Reads the policy columns of team_settings; a mailbox without a row has the defaults. */
export const policyOf = (row: { send_by?: string | null; rules_by?: string | null; replies_by?: string | null }): AccessPolicy => ({
  send: row.send_by === "admin" ? "admin" : "member", rules: row.rules_by === "admin" ? "admin" : "member", replies: row.replies_by === "admin" ? "admin" : "member",
});

export type SessionSummary = { id: string; method: string; userAgent: string | null; createdAt: Date; lastUsedAt: Date; expiresAt: Date };

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A new token: 32 random bytes. Returned once; only its hash is stored. */
export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

const expiry = (now: Date, createdAt: Date) => new Date(Math.min(now.getTime() + SESSION_TTL_MS, createdAt.getTime() + SESSION_MAX_MS));

export async function createSession(
  db: Queryable,
  input: { userId: string; method: SignInMethodId; userAgent?: string | null; selectedMailboxId?: string | null; now?: Date },
): Promise<{ token: string; id: string; expiresAt: Date }> {
  const now = input.now ?? new Date();
  const token = newSessionToken();
  const id = `sess_${randomUUID()}`;
  const expiresAt = expiry(now, now);
  await db.query(
    `insert into sessions (id, user_id, token_hash, method, user_agent, selected_mailbox_id, created_at, last_used_at, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7, $7, $8)`,
    [id, input.userId, hashSessionToken(token), input.method, input.userAgent?.slice(0, 400) ?? null, input.selectedMailboxId ?? null, now, expiresAt],
  );
  return { token, id, expiresAt };
}

/**
 * The session for a token, or null when there is none, it has expired or it
 * was revoked. The mailbox is the one chosen in this session if the user is
 * still a member of it, otherwise their default, otherwise their oldest.
 */
export async function findSession(db: Queryable, token: string | null | undefined, now: Date = new Date()): Promise<SessionView | null> {
  if (!token || token.length > 200) return null;
  const [row] = await db.query(
    `select s.id, s.method, s.created_at, s.last_used_at, s.expires_at,
            u.id as user_id, u.email as user_email, u.name as user_name,
            box.id as mailbox_id, box.provider as mailbox_provider, box.role as mailbox_role, box.send_by, box.rules_by, box.replies_by
     from sessions s
     join users u on u.id = s.user_id
     left join lateral (
       select a.id, a.provider, m.role, t.send_by, t.rules_by, t.replies_by
       from mailbox_members m join mail_accounts a on a.id = m.mailbox_id left join team_settings t on t.mail_account_id = a.id
       where m.user_id = s.user_id
       order by (a.id is not distinct from s.selected_mailbox_id) desc, m.is_default desc, a.created_at, a.id
       limit 1
     ) box on true
     where s.token_hash = $1 and s.expires_at > $2`,
    [hashSessionToken(token), now],
  );
  if (!row) return null;
  return {
    id: row.id,
    user: { id: row.user_id, email: row.user_email, name: row.user_name },
    method: row.method,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    mailbox: row.mailbox_id ? { id: row.mailbox_id, provider: row.mailbox_provider, role: row.mailbox_role, policy: policyOf(row) } : null,
  };
}

/**
 * Sliding renewal: when the session was last recorded as used more than
 * SESSION_RENEW_AFTER_MS ago, note the use and push the expiry out (never past
 * SESSION_MAX_MS after sign-in). Returns the new expiry, or null when nothing
 * was written.
 */
export async function renewSession(db: Queryable, session: Pick<SessionView, "id" | "createdAt" | "lastUsedAt">, now: Date = new Date()): Promise<Date | null> {
  if (now.getTime() - session.lastUsedAt.getTime() < SESSION_RENEW_AFTER_MS) return null;
  const expiresAt = expiry(now, session.createdAt);
  const rows = await db.query("update sessions set last_used_at = $2, expires_at = $3 where id = $1 and expires_at > $2 returning id", [session.id, now, expiresAt]);
  return rows.length ? expiresAt : null;
}

/** Ends the session that holds this token (sign-out). True when one was removed. */
export async function revokeSessionByToken(db: Queryable, token: string | null | undefined): Promise<boolean> {
  if (!token) return false;
  return (await db.query("delete from sessions where token_hash = $1 returning id", [hashSessionToken(token)])).length > 0;
}

/** Ends one of the user's own sessions. False for an id that is not theirs. */
export async function revokeSession(db: Queryable, input: { userId: string; sessionId: string }): Promise<boolean> {
  return (await db.query("delete from sessions where id = $1 and user_id = $2 returning id", [input.sessionId, input.userId])).length > 0;
}

/** Sign out everywhere: ends every session of the user. Returns how many. */
export async function revokeAllSessions(db: Queryable, userId: string): Promise<number> {
  return (await db.query("delete from sessions where user_id = $1 returning id", [userId])).length;
}

/** The user's live sessions, most recently used first. */
export async function listSessions(db: Queryable, userId: string, now: Date = new Date()): Promise<SessionSummary[]> {
  const rows = await db.query(
    "select id, method, user_agent, created_at, last_used_at, expires_at from sessions where user_id = $1 and expires_at > $2 order by last_used_at desc, id",
    [userId, now],
  );
  return rows.map((row) => ({ id: row.id, method: row.method, userAgent: row.user_agent, createdAt: row.created_at, lastUsedAt: row.last_used_at, expiresAt: row.expires_at }));
}

/** Housekeeping, run at sign-in: expired rows are useless and are removed. */
export async function deleteExpiredSessions(db: Queryable, now: Date = new Date()): Promise<number> {
  return (await db.query("delete from sessions where expires_at <= $1 returning id", [now])).length;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function getUser(db: Queryable, id: string): Promise<AuthUser | null> {
  return (await db.query<AuthUser>("select id, email, name from users where id = $1", [id]))[0] ?? null;
}

/** The user with this address, created if there is none. Addresses compare without regard to case. */
export async function findOrCreateUserByEmail(db: Queryable, email: string, name?: string | null): Promise<AuthUser & { created: boolean }> {
  const address = normalizeEmail(email);
  const [existing] = await db.query<AuthUser>("select id, email, name from users where lower(email) = $1 order by created_at limit 1", [address]);
  if (existing) return { ...existing, created: false };
  const [made] = await db.query<AuthUser>(
    "insert into users (id, email, name) values ($1, $2, $3) on conflict (email) do update set email = excluded.email returning id, email, name",
    [`user_${randomUUID()}`, address, name?.trim() || null],
  );
  return { ...made!, created: true };
}

/**
 * The user for an identity at an outside provider. A known identity always
 * maps to the same user, even after the address changes there. A new identity
 * joins the user who already has that address (the caller must only pass an
 * address the provider says it verified), or becomes a new user. It does not
 * join a user who already signs in with a different identity at the same
 * provider: an address can be given to someone else (a new employee, a lapsed
 * domain), and that must not hand over the old person's mailboxes. Null then.
 */
export async function findOrCreateUserByIdentity(
  db: Db,
  identity: { provider: string; subject: string; email: string; name?: string | null },
): Promise<(AuthUser & { created: boolean }) | null> {
  return db.tx(async (tx) => {
    const [known] = await tx.query<AuthUser>(
      "select u.id, u.email, u.name from user_identities i join users u on u.id = i.user_id where i.provider = $1 and i.subject = $2",
      [identity.provider, identity.subject],
    );
    if (known) return { ...known, created: false };
    const user = await findOrCreateUserByEmail(tx, identity.email, identity.name);
    // Locks the user, so two first sign-ins with different identities cannot both pass the check.
    await tx.query("select 1 from users where id = $1 for update", [user.id]);
    const others = await tx.query("select 1 from user_identities where provider = $1 and user_id = $2 and subject <> $3", [identity.provider, user.id, identity.subject]);
    if (others.length) return null;
    await tx.query("insert into user_identities (provider, subject, user_id, email) values ($1, $2, $3, $4) on conflict do nothing", [identity.provider, identity.subject, user.id, normalizeEmail(identity.email)]);
    if (!user.name && identity.name?.trim()) await tx.query("update users set name = $2 where id = $1", [user.id, identity.name.trim()]);
    return user;
  });
}

/** Writes a security-relevant event. Never throws: a failed note must not fail the action it describes. */
export async function recordAudit(db: Queryable, event: { userId: string | null; kind: string; detail?: Record<string, unknown> }): Promise<void> {
  try {
    await db.query("insert into audit_events (user_id, kind, detail) values ($1, $2, $3)", [event.userId, event.kind, JSON.stringify(event.detail ?? {})]);
  } catch (error) {
    console.error("audit event not recorded", event.kind, error);
  }
}
