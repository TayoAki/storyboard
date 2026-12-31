import { randomUUID } from "node:crypto";
import { deleteAccountData } from "./account-data";
import { hashSessionToken, normalizeEmail } from "./auth";
import type { Db, Queryable } from "./db";
import type { MailAccount } from "./repo";

/**
 * Which mailboxes a person may use, and which one a session is looking at.
 *
 * Every read here joins through mailbox_members, so an id that belongs to
 * someone else behaves exactly like an id that does not exist.
 */

export type Mailbox = {
  id: string;
  email: string;
  provider: string;
  status: string;
  externalId: string | null;
  /** This person's own name for the mailbox, if they gave it one. */
  label: string | null;
  isDefault: boolean;
  role: string;
  createdAt: Date;
};

const toMailbox = (row: any): Mailbox => ({
  id: row.id, email: row.email, provider: row.provider, status: row.status, externalId: row.external_id,
  label: row.label, isDefault: row.is_default, role: row.role, createdAt: row.created_at,
});

const MAILBOX_COLUMNS = "a.id, a.email, a.provider, a.status, a.external_id, a.created_at, m.label, m.is_default, m.role";

/** The user's mailboxes: the default first, then oldest first. */
export async function listMailboxes(db: Queryable, userId: string): Promise<Mailbox[]> {
  const rows = await db.query(
    `select ${MAILBOX_COLUMNS} from mailbox_members m join mail_accounts a on a.id = m.mailbox_id
     where m.user_id = $1 order by m.is_default desc, a.created_at, a.id`,
    [userId],
  );
  return rows.map(toMailbox);
}

/** One of the user's mailboxes, or null when the id is unknown or belongs to someone else. */
export async function getMailboxForUser(db: Queryable, userId: string, mailboxId: string): Promise<Mailbox | null> {
  const rows = await db.query(
    `select ${MAILBOX_COLUMNS} from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where m.user_id = $1 and a.id = $2`,
    [userId, mailboxId],
  );
  return rows[0] ? toMailbox(rows[0]) : null;
}

/**
 * The mail account a session token is looking at: the one selected in that
 * session when the user is still a member of it, else their default, else
 * their oldest. Null when the token is not a live session or the user has no
 * mailbox. One query, so it is cheap enough to run on every request.
 */
export async function mailAccountForToken(db: Queryable, token: string | null | undefined, now: Date = new Date()): Promise<MailAccount | null> {
  if (!token || token.length > 200) return null;
  const rows = await db.query<MailAccount>(
    `select a.*
     from sessions s
     join mailbox_members m on m.user_id = s.user_id
     join mail_accounts a on a.id = m.mailbox_id
     where s.token_hash = $1 and s.expires_at > $2
     order by (a.id is not distinct from s.selected_mailbox_id) desc, m.is_default desc, a.created_at, a.id
     limit 1`,
    [hashSessionToken(token), now],
  );
  return rows[0] ?? null;
}

/** Point a session at one of its user's mailboxes. False when the mailbox is not theirs. */
export async function selectMailbox(db: Queryable, input: { sessionId: string; userId: string; mailboxId: string }): Promise<boolean> {
  const rows = await db.query(
    `update sessions s set selected_mailbox_id = $3
     where s.id = $1 and s.user_id = $2
       and exists (select 1 from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where m.user_id = $2 and a.id = $3)
     returning s.id`,
    [input.sessionId, input.userId, input.mailboxId],
  );
  return rows.length > 0;
}

/** Make one mailbox the one new sessions open with. False when it is not the user's. */
export async function setDefaultMailbox(db: Db, input: { userId: string; mailboxId: string }): Promise<boolean> {
  return db.tx(async (tx) => {
    if (!(await getMailboxForUser(tx, input.userId, input.mailboxId))) return false;
    await tx.query("update mailbox_members set is_default = false where user_id = $1 and is_default", [input.userId]);
    await tx.query("update mailbox_members set is_default = true where user_id = $1 and mailbox_id = $2", [input.userId, input.mailboxId]);
    return true;
  });
}

export const MAILBOX_LABEL_MAX = 60;

/** Give a mailbox the user's own name (empty or null clears it). False when it is not the user's. */
export async function renameMailbox(db: Queryable, input: { userId: string; mailboxId: string; label: string | null }): Promise<boolean> {
  const label = input.label?.trim().slice(0, MAILBOX_LABEL_MAX) || null;
  const rows = await db.query(
    `update mailbox_members m set label = $3 where m.user_id = $1 and m.mailbox_id = $2
       and exists (select 1 from mail_accounts a where a.id = m.mailbox_id) returning m.mailbox_id`,
    [input.userId, input.mailboxId, label],
  );
  return rows.length > 0;
}

export type AddMailboxResult = { ok: true; mailbox: Mailbox } | { ok: false; error: string };

/** A new built-in test mailbox for the user. The address only has to be unique among sandbox mailboxes. */
export async function addSandboxMailbox(db: Queryable, input: { userId: string; email: string }): Promise<AddMailboxResult> {
  const email = normalizeEmail(input.email);
  const id = `acct_${randomUUID()}`;
  const made = await db.query(
    "insert into mail_accounts (id, user_id, provider, email) values ($1, $2, 'sandbox', $3) on conflict (provider, email) do nothing returning id",
    [id, input.userId, email],
  );
  if (!made.length) return { ok: false, error: "A test mailbox with that address already exists. Choose another address." };
  return { ok: true, mailbox: (await getMailboxForUser(db, input.userId, id))! };
}

/**
 * Remove a mailbox from the app: everything stored for it (the same deletion
 * the settings screen uses), then the mailbox itself. False when it is not the
 * user's. The mailbox at the provider is not touched.
 */
export async function removeMailbox(db: Db, input: { userId: string; mailboxId: string }): Promise<{ removed: boolean; rows: number }> {
  if (!(await getMailboxForUser(db, input.userId, input.mailboxId))) return { removed: false, rows: 0 };
  const { total } = await deleteAccountData(db, input.mailboxId);
  await db.tx(async (tx) => {
    const [gone] = await tx.query("delete from mail_accounts where id = $1 returning id", [input.mailboxId]);
    if (!gone) return;
    // Keep exactly one default while the user still has a mailbox.
    await tx.query(
      `update mailbox_members set is_default = true
       where user_id = $1 and not exists (select 1 from mailbox_members d where d.user_id = $1 and d.is_default)
         and mailbox_id = (select m.mailbox_id from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where m.user_id = $1 order by a.created_at, a.id limit 1)`,
      [input.userId],
    );
  });
  return { removed: true, rows: total };
}

// ---- connecting a real mailbox ---------------------------------------------

/** How long a person has to finish the consent screen before the attempt is refused. */
export const CONNECT_ATTEMPT_TTL_MS = 30 * 60 * 1000;

export type ConnectAttempt = {
  id: string; userId: string; provider: string; connectedAccountId: string; status: string;
  mailboxId: string | null; triggerId: string | null; triggerType: string | null; error: string | null;
  createdAt: Date; expiresAt: Date; completedAt: Date | null;
};

const toAttempt = (row: any): ConnectAttempt => ({
  id: row.id, userId: row.user_id, provider: row.provider, connectedAccountId: row.connected_account_id, status: row.status,
  mailboxId: row.mailbox_id, triggerId: row.trigger_id, triggerType: row.trigger_type, error: row.error,
  createdAt: row.created_at, expiresAt: row.expires_at, completedAt: row.completed_at,
});

/** Remember that this user was sent to connect this connection id. `id` is chosen by the caller so it can go in the return address first. */
export async function createConnectAttempt(db: Queryable, input: { id: string; userId: string; provider: string; connectedAccountId: string; now?: Date }): Promise<ConnectAttempt> {
  const now = input.now ?? new Date();
  const [row] = await db.query(
    `insert into mailbox_connect_attempts (id, user_id, provider, connected_account_id, created_at, expires_at)
     values ($1, $2, $3, $4, $5, $6) returning *`,
    [input.id, input.userId, input.provider, input.connectedAccountId, now, new Date(now.getTime() + CONNECT_ATTEMPT_TTL_MS)],
  );
  return toAttempt(row);
}

export const newConnectAttemptId = () => `conn_${randomUUID()}`;

/**
 * Take a pending attempt for completion. Returns it only when it belongs to
 * this user, is still pending and has not expired, and marks it so the same
 * return cannot be used twice.
 */
export async function claimConnectAttempt(db: Queryable, input: { id: string; userId: string; now?: Date }): Promise<ConnectAttempt | null> {
  const now = input.now ?? new Date();
  const [row] = await db.query(
    `update mailbox_connect_attempts set status = 'completing'
     where id = $1 and user_id = $2 and status = 'pending' and expires_at > $3 returning *`,
    [input.id, input.userId, now],
  );
  return row ? toAttempt(row) : null;
}

export async function finishConnectAttempt(
  db: Queryable,
  input: { id: string; status: "connected" | "failed"; mailboxId?: string | null; triggerId?: string | null; triggerType?: string | null; error?: string | null; now?: Date },
): Promise<void> {
  await db.query(
    "update mailbox_connect_attempts set status = $2, mailbox_id = $3, trigger_id = $4, trigger_type = $5, error = $6, completed_at = $7 where id = $1",
    [input.id, input.status, input.mailboxId ?? null, input.triggerId ?? null, input.triggerType ?? null, input.error?.slice(0, 500) ?? null, input.now ?? new Date()],
  );
}

/** The newest finished attempt for each of the user's mailboxes: how it is connected, or what went wrong. */
export async function latestConnections(db: Queryable, userId: string): Promise<Record<string, ConnectAttempt>> {
  const rows = await db.query(
    `select distinct on (mailbox_id) * from mailbox_connect_attempts
     where user_id = $1 and mailbox_id is not null order by mailbox_id, completed_at desc nulls last`,
    [userId],
  );
  return Object.fromEntries(rows.map((row) => [row.mailbox_id, toAttempt(row)]));
}

export type ConnectedMailboxResult = { ok: true; mailboxId: string; created: boolean } | { ok: false; error: string };

/**
 * Record a mailbox the user has just connected at a provider. Connecting the
 * same address again refreshes the stored connection id. An address already
 * connected by a different person is refused.
 */
export async function upsertConnectedMailbox(db: Db, input: { userId: string; provider: string; email: string; externalId: string }): Promise<ConnectedMailboxResult> {
  const email = normalizeEmail(input.email);
  return db.tx(async (tx) => {
    const [existing] = await tx.query<MailAccount>("select * from mail_accounts where provider = $1 and email = $2 for update", [input.provider, email]);
    if (existing) {
      if (!(await getMailboxForUser(tx, input.userId, existing.id))) return { ok: false, error: "That mailbox is already connected by someone else." };
      await tx.query("update mail_accounts set external_id = $2, status = 'active' where id = $1", [existing.id, input.externalId]);
      return { ok: true, mailboxId: existing.id, created: false };
    }
    const id = `acct_${randomUUID()}`;
    await tx.query("insert into mail_accounts (id, user_id, provider, email, external_id) values ($1, $2, $3, $4, $5)", [id, input.userId, input.provider, email, input.externalId]);
    return { ok: true, mailboxId: id, created: true };
  });
}

/** Note what a connection check found. Only for the user's own mailbox. */
export async function setMailboxStatus(db: Queryable, input: { userId: string; mailboxId: string; status: string }): Promise<boolean> {
  const rows = await db.query(
    `update mail_accounts a set status = $3 where a.id = $2
       and exists (select 1 from mailbox_members m where m.user_id = $1 and m.mailbox_id = a.id) returning a.id`,
    [input.userId, input.mailboxId, input.status],
  );
  return rows.length > 0;
}
