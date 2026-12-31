import { deleteAccountData } from "./account-data";
import type { Db, Queryable } from "./db";
import { refreshDecisionStatus } from "./commands";
import { ensureSecurityTick } from "./security-log";

/**
 * Closing an account.
 *
 * 1. Asking for it stops everything at once (requestClosure): every session
 *    ends, the person's own mailboxes get the status "closing", queued sends
 *    and waiting actions are cancelled, API keys are revoked and channels
 *    paused. A database trigger refuses to start anything in such a mailbox.
 * 2. Signing in again within CLOSURE_DAYS cancels it (cancelClosure). What was
 *    cancelled stays cancelled; the mailboxes and channels work again.
 * 3. After that the worker deletes (runClosure): mailbox by mailbox, then the
 *    person. Each step is one transaction and finds only what is left, so an
 *    interrupted run carries on and nothing happens twice.
 *
 * A mailbox other people use is never deleted. Its only owner has to transfer
 * or remove it first, and if someone joins during the waiting period the
 * closure is held instead of taking their mailbox away.
 */
export const CLOSURE_DAYS = 14;
export const CLOSING = "closing";
const STOPPED = "Cancelled: the account is being closed";

export type Closure = { userId: string; status: "waiting" | "held" | "deleting"; requestedAt: Date; deleteAfter: Date; heldReason: string | null; attempts: number; lastError: string | null };
const toClosure = (row: any): Closure => ({ userId: row.user_id, status: row.status, requestedAt: row.requested_at, deleteAfter: row.delete_after, heldReason: row.held_reason, attempts: row.attempts, lastError: row.last_error });

export async function getClosure(db: Queryable, userId: string): Promise<Closure | null> {
  const [row] = await db.query("select * from account_closures where user_id = $1", [userId]);
  return row ? toClosure(row) : null;
}

export type ClosureMailbox = {
  id: string; email: string; provider: string;
  /** delete: only this person uses it. leave: others own it, and keep it. blocked: others use it and this person is its only owner. */
  outcome: "delete" | "leave" | "blocked";
  others: number;
};

/** What closing would do to each mailbox the person can open, or that is recorded as theirs. */
export async function planClosure(db: Queryable, userId: string): Promise<ClosureMailbox[]> {
  const rows = await db.query(
    `select a.id, a.email, a.provider,
            (select count(*)::int from mailbox_members o where o.mailbox_id = a.id and o.user_id <> $1) as others,
            exists (select 1 from mailbox_members o where o.mailbox_id = a.id and o.user_id <> $1 and o.role = 'owner') as other_owner,
            exists (select 1 from mailbox_members o where o.mailbox_id = a.id and o.user_id = $1 and o.role = 'owner') as owner
     from mail_accounts a where a.user_id = $1 or exists (select 1 from mailbox_members m where m.mailbox_id = a.id and m.user_id = $1) order by a.created_at, a.id`,
    [userId],
  );
  return rows.map((row) => ({ id: row.id, email: row.email, provider: row.provider, others: row.others, outcome: row.others === 0 ? "delete" : row.other_owner ? "leave" : row.owner ? "blocked" : "leave" }));
}

export type StopCounts = { sends: number; actions: number; keys: number; channels: number };

/** What would stop at once, for the confirmation screen. */
export async function countStopped(db: Queryable, mailboxIds: string[]): Promise<StopCounts> {
  const [row] = await db.query<StopCounts>(
    `select (select count(*)::int from mailbox_batches where mail_account_id = any($1) and kind = 'send_draft' and status = 'queued') as sends,
            (select count(*)::int from actions_log a join decisions d on d.id = a.decision_id where d.mail_account_id = any($1) and a.status in ('pending', 'scheduled', 'awaiting_approval')) as actions,
            (select count(*)::int from api_keys where mail_account_id = any($1) and revoked_at is null) as keys,
            (select count(*)::int from notify_channels where mail_account_id = any($1) and status = 'active') as channels`,
    [mailboxIds],
  );
  return row!;
}

export type ClosureRequest = { ok: true; deleteAfter: Date; stopped: StopCounts } | { ok: false; reason: "blocked"; mailboxes: string[] } | { ok: false; reason: "already" };

export async function requestClosure(db: Db, userId: string, now = new Date()): Promise<ClosureRequest> {
  return db.tx(async (tx) => {
    await tx.query("select 1 from users where id = $1 for update", [userId]);
    if (await getClosure(tx, userId)) return { ok: false, reason: "already" };
    // Locks the mailboxes, so a send being claimed right now either finishes first or finds the mailbox closing.
    await tx.query("select 1 from mail_accounts a where a.user_id = $1 or exists (select 1 from mailbox_members m where m.mailbox_id = a.id and m.user_id = $1) order by a.id for update", [userId]);
    const plan = await planClosure(tx, userId);
    const blocked = plan.filter((mailbox) => mailbox.outcome === "blocked");
    if (blocked.length) return { ok: false, reason: "blocked", mailboxes: blocked.map((mailbox) => mailbox.email) };
    const deleteAfter = new Date(now.getTime() + CLOSURE_DAYS * 86_400_000);
    await tx.query("insert into account_closures (user_id, requested_at, delete_after) values ($1, $2, $3)", [userId, now, deleteAfter]);
    const own = plan.filter((mailbox) => mailbox.outcome === "delete").map((mailbox) => mailbox.id);
    const stopped = await countStopped(tx, own);
    for (const id of own) await stopMailbox(tx, userId, id);
    await tx.query("delete from sessions where user_id = $1", [userId]);
    await tx.query("delete from two_step_challenges where user_id = $1", [userId]);
    await ensureSecurityTick(tx, now);
    return { ok: true, deleteAfter, stopped };
  });
}

async function stopMailbox(tx: Queryable, userId: string, mailboxId: string): Promise<void> {
  const channels = await tx.query<{ id: string }>("update notify_channels set status = 'paused', paused_by = 'user', paused_reason = 'Paused because the account is being closed.' where mail_account_id = $1 and status = 'active' returning id", [mailboxId]);
  await tx.query(
    `insert into account_closure_mailboxes (mail_account_id, user_id, previous_status, paused_channels) select id, $2, status, $3 from mail_accounts where id = $1
     on conflict (mail_account_id) do nothing`,
    [mailboxId, userId, channels.map((channel) => channel.id)],
  );
  await tx.query("update mail_accounts set status = $2 where id = $1", [mailboxId, CLOSING]);
  await tx.query("update api_keys set revoked_at = now() where mail_account_id = $1 and revoked_at is null", [mailboxId]);
  await tx.query("update notify_button_tokens set expires_at = now() where mail_account_id = $1 and used_at is null and expires_at > now()", [mailboxId]);
  await cancelWaiting(tx, mailboxId);
}

/** Cancels whatever has not started. Run once more every hour, for work a job had planned just before the mailbox stopped. */
async function cancelWaiting(tx: Queryable, mailboxId: string): Promise<void> {
  await tx.query("update mailbox_batches set status = 'cancelled', error = $2, finished_at = now() where mail_account_id = $1 and status = 'queued'", [mailboxId, STOPPED]);
  const rows = await tx.query<{ decision_id: string }>(
    `update actions_log a set status = 'cancelled', policy_reason = $2, run_at = null from decisions d
     where d.id = a.decision_id and d.mail_account_id = $1 and a.status in ('pending', 'scheduled', 'awaiting_approval') returning a.decision_id`,
    [mailboxId, STOPPED],
  );
  for (const id of new Set(rows.map((row) => row.decision_id))) await refreshDecisionStatus(tx, id);
}

/** Called when a sign-in is complete. True when a waiting closure was cancelled; "deleting" when it is too late. */
export async function cancelClosure(db: Db, userId: string): Promise<"none" | "cancelled" | "deleting"> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select status from account_closures where user_id = $1 for update", [userId]);
    if (!row) return "none";
    if (row.status === "deleting") return "deleting";
    const stopped = await tx.query("select * from account_closure_mailboxes where user_id = $1", [userId]);
    for (const mailbox of stopped) {
      await cancelWaiting(tx, mailbox.mail_account_id);
      await tx.query("update mail_accounts set status = $2 where id = $1 and status = $3", [mailbox.mail_account_id, mailbox.previous_status, CLOSING]);
      await tx.query("update notify_channels set status = 'active', paused_by = null, paused_reason = null where id = any($1) and mail_account_id = $2 and status = 'paused'", [mailbox.paused_channels, mailbox.mail_account_id]);
    }
    await tx.query("delete from account_closures where user_id = $1", [userId]);
    return "cancelled";
  });
}

// ---- the worker's side --------------------------------------------------------

/** Ends the connection at the mail provider. Throws when it could not, so it is tried again. */
export type Disconnect = (mailbox: { id: string; provider: string; externalId: string | null }) => Promise<void>;
/** After this many failed tries the data here is deleted even if the provider could not be told. */
export const DISCONNECT_TRIES = 24;

export async function dueClosures(db: Queryable, now = new Date()): Promise<string[]> {
  return (await db.query<{ user_id: string }>("select user_id from account_closures where status = 'deleting' or delete_after <= $1 order by delete_after limit 50", [now])).map((row) => row.user_id);
}

/** Cancels work that slipped into a stopped mailbox. */
export async function sweepClosing(db: Db): Promise<void> {
  for (const row of await db.query<{ mail_account_id: string }>("select mail_account_id from account_closure_mailboxes")) await db.tx((tx) => cancelWaiting(tx, row.mail_account_id));
}

export type ClosureOutcome = "gone" | "deleted" | "waiting" | "held";

export async function runClosure(db: Db, userId: string, disconnect: Disconnect, now = new Date()): Promise<ClosureOutcome> {
  // From here on a sign-in can no longer cancel it. The lock makes this and cancelClosure take turns.
  const started = await db.tx(async (tx): Promise<ClosureOutcome | "go"> => {
    const [row] = await tx.query("select * from account_closures where user_id = $1 for update", [userId]);
    if (!row) return "gone";
    if (row.status === "deleting") {
      await tx.query("update account_closures set attempts = attempts + 1 where user_id = $1", [userId]);
      return "go";
    }
    if (row.delete_after > now) return "waiting";
    const blocked = (await planClosure(tx, userId)).filter((mailbox) => mailbox.outcome === "blocked");
    if (blocked.length) {
      await tx.query("update account_closures set status = 'held', held_reason = $2 where user_id = $1", [userId, `Other people now use ${blocked.map((mailbox) => mailbox.email).join(", ")}.`]);
      return "held";
    }
    await tx.query("update account_closures set status = 'deleting', held_reason = null, started_at = $2, attempts = 1 where user_id = $1", [userId, now]);
    await tx.query("delete from sessions where user_id = $1", [userId]);
    return "go";
  });
  if (started !== "go") return started;

  for (const mailbox of await planClosure(db, userId)) {
    if (mailbox.outcome === "delete") await deleteOwnMailbox(db, userId, mailbox, disconnect);
    else await leaveMailbox(db, userId, mailbox.id);
  }

  return db.tx(async (tx) => {
    const [user] = await tx.query("select id, email from users where id = $1 for update", [userId]);
    if (!user) return "gone";
    // A mailbox that appeared or was shared in the meantime would go with the user: the next run deals with it.
    if ((await tx.query("select 1 from mail_accounts where user_id = $1", [userId])).length) throw new Error("A mailbox is still recorded under this person");
    await tx.query("delete from audit_events where user_id = $1", [userId]);
    // Other people's events that mention this person (such as "added them to a mailbox") stay theirs, without the name.
    for (const text of [user.id, user.email]) await tx.query("update audit_events set detail = replace(detail::text, $1, '[deleted]')::jsonb where position($1 in detail::text) > 0", [text]);
    await tx.query("delete from jobs where jsonb_path_exists(payload, '$.** ? (@ == $id)', jsonb_build_object('id', $1::text)) or $1 = any(string_to_array(key, ':'))", [userId]);
    await tx.query("delete from users where id = $1", [userId]); // everything else hangs from this row
    return "deleted";
  });
}

async function deleteOwnMailbox(db: Db, userId: string, mailbox: ClosureMailbox, disconnect: Disconnect): Promise<void> {
  const [row] = await db.query("select a.external_id, c.attempts from mail_accounts a, account_closures c where a.id = $1 and c.user_id = $2", [mailbox.id, userId]);
  if (!row) return;
  try {
    await disconnect({ id: mailbox.id, provider: mailbox.provider, externalId: row.external_id });
  } catch (error) {
    if (row.attempts < DISCONNECT_TRIES) throw error;
    console.error("[closure] giving up on ending a connection at the provider; deleting the data here", error instanceof Error ? error.message : error);
  }
  await deleteAccountData(db, mailbox.id);
  await db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [mailbox.id]);
    const others = await tx.query("select 1 from mailbox_members where mailbox_id = $1 and user_id <> $2", [mailbox.id, userId]);
    if (others.length) throw new Error("Someone joined this mailbox while it was being deleted");
    await tx.query("delete from mail_accounts where id = $1", [mailbox.id]);
    // Work queued between the two steps.
    await tx.query("delete from jobs where payload->>'accountId' = $1 or $1 = any(string_to_array(key, ':'))", [mailbox.id]);
  });
}

const FORMER = "A former member";

/** The mailbox stays with its other owners. What they need to know of this person's part in it stays, without the name. */
async function leaveMailbox(db: Db, userId: string, mailboxId: string): Promise<void> {
  await db.tx(async (tx) => {
    const [user] = await tx.query<{ email: string; name: string | null }>("select email, name from users where id = $1", [userId]);
    if (!user) return;
    const [heir] = await tx.query<{ user_id: string }>("select user_id from mailbox_members where mailbox_id = $1 and user_id <> $2 order by (role = 'owner') desc, created_at, user_id limit 1", [mailboxId, userId]);
    if (!heir) throw new Error("Nobody else is left in this mailbox"); // the next run finds it is this person's alone
    // Deleting the user deletes every mailbox recorded under them, so this one has to be recorded under someone else first.
    await tx.query("update mail_accounts set user_id = $2 where id = $1 and user_id = $3", [mailboxId, heir.user_id, userId]);
    await tx.query("delete from mailbox_members where mailbox_id = $1 and user_id = $2", [mailboxId, userId]);
    await tx.query("update mailbox_members m set role = 'owner' where m.mailbox_id = $1 and m.user_id = $2 and not exists (select 1 from mailbox_members o where o.mailbox_id = $1 and o.role = 'owner')", [mailboxId, heir.user_id]);
    const names = [user.email, user.name].filter(Boolean);
    await tx.query("update rule_versions set actor_label = $3 where mail_account_id = $1 and actor_label = any($2)", [mailboxId, names, FORMER]);
    const [box] = await tx.query<{ email: string }>("select email from mail_accounts where id = $1", [mailboxId]);
    // The log names the mailbox's own address as the actor for everyone, so only a different address is this person's.
    await tx.query("update action_events set actor = $3 where mail_account_id = $1 and actor = any($2) and actor <> $4", [mailboxId, names, FORMER, box!.email]);
  });
}

export async function noteClosureError(db: Queryable, userId: string, error: unknown): Promise<void> {
  await db.query("update account_closures set last_error = $2 where user_id = $1", [userId, (error instanceof Error ? error.message : String(error)).slice(0, 500)]);
}
