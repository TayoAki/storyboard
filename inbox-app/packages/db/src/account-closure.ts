import { deleteAccountData } from "./account-data";
import type { Db, Queryable } from "./db";
import { CALENDAR_SYNC_JOB, queueCalendarSync } from "./calendar-connections";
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
 * A mailbox other people use is never deleted. Its owner has to hand it over
 * (/team/transfer) or remove it first; if it gains people during the waiting
 * period the closure is held instead of taking their mailbox away. Someone who
 * is only a member leaves: their queued sends and keys stop at once, their
 * membership ends with the deletion.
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
  /** delete: only this person uses it. leave: someone else owns it, and keeps it. blocked: this person owns it and others use it. */
  outcome: "delete" | "leave" | "blocked";
  others: number;
};

/** What closing would do to each mailbox the person can open, or that is recorded as theirs. */
export async function planClosure(db: Queryable, userId: string): Promise<ClosureMailbox[]> {
  const rows = await db.query(
    `select a.id, a.email, a.provider,
            (select count(*)::int from mailbox_members o where o.mailbox_id = a.id and o.user_id <> $1) as others,
            a.user_id = $1 or exists (select 1 from mailbox_members o where o.mailbox_id = a.id and o.user_id = $1 and o.role = 'owner') as owner
     from mail_accounts a where a.user_id = $1 or exists (select 1 from mailbox_members m where m.mailbox_id = a.id and m.user_id = $1) order by a.created_at, a.id`,
    [userId],
  );
  return rows.map((row) => ({ id: row.id, email: row.email, provider: row.provider, others: row.others, outcome: !row.owner ? "leave" : row.others > 0 ? "blocked" : "delete" }));
}

const WEBHOOK_PAUSED = "Paused because the account is being closed.";
const SEQUENCES_PAUSED = "Paused because the account of the person who ran it is being closed. Somebody who may send can switch it on again.";
export type StopCounts = { sends: number; actions: number; sequences: number; keys: number; channels: number; webhooks: number; booking_pages: number; bookings: number };

/** What would stop at once, for the confirmation screen. */
export async function countStopped(db: Queryable, mailboxIds: string[]): Promise<StopCounts> {
  const [row] = await db.query<StopCounts>(
    `select (select count(*)::int from mailbox_batches where mail_account_id = any($1) and kind = 'send_draft' and status = 'queued') as sends,
            (select count(*)::int from actions_log a join decisions d on d.id = a.decision_id where d.mail_account_id = any($1) and a.status in ('pending', 'scheduled', 'awaiting_approval')) as actions,
            (select count(*)::int from sequences where mail_account_id = any($1) and status = 'active') as sequences,
            (select count(*)::int from api_keys where mail_account_id = any($1) and revoked_at is null) as keys,
            (select count(*)::int from notify_channels where mail_account_id = any($1) and status = 'active') as channels,
            (select count(*)::int from webhooks where mail_account_id = any($1) and status = 'active') as webhooks,
            (select count(*)::int from booking_pages where mail_account_id = any($1) and enabled) as booking_pages,
            (select count(*)::int from bookings where mail_account_id = any($1) and status = 'confirmed' and starts_at > now()) as bookings`,
    [mailboxIds],
  );
  return row!;
}

export type ClosureRequest = { ok: true; deleteAfter: Date; stopped: StopCounts } | { ok: false; reason: "blocked"; mailboxes: { email: string; others: number }[] } | { ok: false; reason: "already" };

export async function requestClosure(db: Db, userId: string, now = new Date()): Promise<ClosureRequest> {
  return db.tx(async (tx) => {
    await tx.query("select 1 from users where id = $1 for update", [userId]);
    if (await getClosure(tx, userId)) return { ok: false, reason: "already" };
    // Locks the mailboxes, so a send being claimed right now either finishes first or finds the mailbox closing.
    await tx.query("select 1 from mail_accounts a where a.user_id = $1 or exists (select 1 from mailbox_members m where m.mailbox_id = a.id and m.user_id = $1) order by a.id for update", [userId]);
    const plan = await planClosure(tx, userId);
    const blocked = plan.filter((mailbox) => mailbox.outcome === "blocked");
    if (blocked.length) return { ok: false, reason: "blocked", mailboxes: blocked.map(({ email, others }) => ({ email, others })) };
    const deleteAfter = new Date(now.getTime() + CLOSURE_DAYS * 86_400_000);
    await tx.query("insert into account_closures (user_id, requested_at, delete_after) values ($1, $2, $3)", [userId, now, deleteAfter]);
    const own = plan.filter((mailbox) => mailbox.outcome === "delete").map((mailbox) => mailbox.id);
    const stopped = await countStopped(tx, own);
    for (const id of own) await stopMailbox(tx, userId, id);
    // In mailboxes that stay with someone else, only what this person had asked for stops.
    const shared = plan.filter((mailbox) => mailbox.outcome === "leave").map((mailbox) => mailbox.id);
    stopped.sends += (await tx.query("update mailbox_batches set status = 'cancelled', error = $3, finished_at = now() where mail_account_id = any($1) and requested_by = $2 and kind = 'send_draft' and status = 'queued' returning 1", [shared, userId, STOPPED])).length;
    stopped.sequences += (await tx.query("update sequences set status = 'paused', paused_reason = $3, updated_at = now() where mail_account_id = any($1) and responsible_user_id = $2 and status = 'active' returning 1", [shared, userId, SEQUENCES_PAUSED])).length;
    stopped.keys += (await tx.query("update api_keys set revoked_at = now() where created_by = $1 and revoked_at is null returning 1", [userId])).length;
    // Whatever they pay for ends with the period already paid (packages/db/src/billing). Nothing here waits for Stripe.
    await tx.query("select billing_end_for(null, $1, 'closing')", [userId]);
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
  await tx.query("update webhooks set status = 'paused', paused_by = 'user', paused_reason = $2 where mail_account_id = $1 and status = 'active'", [mailboxId, WEBHOOK_PAUSED]);
  // Not switched on again by itself when the closing is cancelled: people would get follow-ups nobody expects any more.
  await tx.query("update sequences set status = 'paused', paused_reason = $2, updated_at = now() where mail_account_id = $1 and status = 'active'", [mailboxId, SEQUENCES_PAUSED]);
  await tx.query("update mail_accounts set status = $2 where id = $1", [mailboxId, CLOSING]);
  await tx.query("update api_keys set revoked_at = now() where mail_account_id = $1 and revoked_at is null", [mailboxId]);
  await tx.query("update notify_button_tokens set expires_at = now() where mail_account_id = $1 and used_at is null and expires_at > now()", [mailboxId]);
  await cancelWaiting(tx, mailboxId);
}

/** Copies of outside calendars are not refreshed while the mailbox is stopped. */
const stopCalendarReads = (tx: Queryable, mailboxId: string) => tx.query("delete from jobs where type = $1 and status = 'queued' and payload->>'accountId' = $2", [CALENDAR_SYNC_JOB, mailboxId]);

/** Cancels whatever has not started. Run once more every hour, for work a job had planned just before the mailbox stopped. */
async function cancelWaiting(tx: Queryable, mailboxId: string): Promise<void> {
  await tx.query("update mailbox_batches set status = 'cancelled', error = $2, finished_at = now() where mail_account_id = $1 and status = 'queued'", [mailboxId, STOPPED]);
  const rows = await tx.query<{ decision_id: string }>(
    `update actions_log a set status = 'cancelled', policy_reason = $2, run_at = null from decisions d
     where d.id = a.decision_id and d.mail_account_id = $1 and a.status in ('pending', 'scheduled', 'awaiting_approval') returning a.decision_id`,
    [mailboxId, STOPPED],
  );
  for (const id of new Set(rows.map((row) => row.decision_id))) await refreshDecisionStatus(tx, id);
  // A tool call tried by hand has no action; one a rule asked for was withdrawn with its action above.
  await tx.query("update tool_calls set status = 'rejected', finished_at = now() where mail_account_id = $1 and status in ('waiting', 'blocked', 'approved')", [mailboxId]);
  await tx.query("update webhook_deliveries set status = 'cancelled', next_try_at = null, finished_at = now() where mail_account_id = $1 and status = 'queued'", [mailboxId]);
  await stopCalendarReads(tx, mailboxId);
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
      // Their owner may have paused some; those carry another reason.
      await tx.query("update webhooks set status = 'active', paused_by = null, paused_reason = null where mail_account_id = $1 and status = 'paused' and paused_reason = $2", [mailbox.mail_account_id, WEBHOOK_PAUSED]);
      for (const calendar of await tx.query<{ id: string }>("select id from calendar_connections where mail_account_id = $1", [mailbox.mail_account_id])) await queueCalendarSync(tx, mailbox.mail_account_id, calendar.id);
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
      await tx.query("update account_closures set status = 'held', held_reason = $2 where user_id = $1", [userId, `Other people now use ${blocked.map((mailbox) => `${mailbox.email} (${mailbox.others})`).join(", ")}. Hand it over or remove it first.`]);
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
    await forgetName(tx, user as { id: string; email: string });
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
/** In columns such as mailbox_batches.requested_by, where "nobody" would mean the app itself. */
const FORMER_ID = "former-member";

/** The mailbox stays with its owner. Leaving fires the trigger in migration 330, which stops the rest of this person's queued work there. */
async function leaveMailbox(db: Db, userId: string, mailboxId: string): Promise<void> {
  await db.tx(async (tx) => {
    const [user] = await tx.query<{ email: string; name: string | null }>("select email, name from users where id = $1", [userId]);
    if (!user) return;
    const [box] = await tx.query<{ email: string; user_id: string }>("select email, user_id from mail_accounts where id = $1 for update", [mailboxId]);
    if (!box) return;
    if (box.user_id === userId) throw new Error("This mailbox was handed to the person while it was being left"); // the next run holds or deletes it
    const gone = await tx.query("delete from mailbox_members where mailbox_id = $1 and user_id = $2 returning 1", [mailboxId, userId]);
    if (gone.length) await tx.query("insert into team_events (mail_account_id, actor_name, kind, subject_name) values ($1, $2, 'left', $2)", [mailboxId, FORMER]);
    const names = [user.email, user.name?.trim()].filter(Boolean);
    await tx.query("update rule_versions set actor_label = $3 where mail_account_id = $1 and actor_label = any($2)", [mailboxId, names, FORMER]);
    // The log names the mailbox's own address as the actor for everyone, so only a different address is this person's.
    await tx.query("update action_events set actor = $3 where mail_account_id = $1 and actor = any($2) and actor <> $4", [mailboxId, names, FORMER, box.email]);
  });
}

/**
 * What the person did in teams, in this one and in ones they left earlier,
 * stays readable for the others without the name. Their comments stay: they
 * are part of the team's conversation.
 */
async function forgetName(tx: Queryable, user: { id: string; email: string }): Promise<void> {
  await tx.query("update team_events set actor_name = $2 where actor_id = $1", [user.id, FORMER]);
  await tx.query("update team_events set subject_name = $2 where subject_id = $1", [user.id, FORMER]);
  await tx.query("update team_comments set author_name = $2 where author_id = $1", [user.id, FORMER]);
  await tx.query("update team_approvals set user_name = $2 where user_id = $1", [user.id, FORMER]);
  await tx.query("update mailbox_batches set requested_by = $2 where requested_by = $1", [user.id, FORMER_ID]);
  // Not empty: that would mean the lead rule started it. This id is nobody's, so nothing goes out in its name.
  await tx.query("update sequences set responsible_user_id = $2 where responsible_user_id = $1", [user.id, FORMER_ID]);
  await tx.query("update sequence_enrollments set started_by = $2 where started_by = $1", [user.id, FORMER_ID]);
  // An invitation to their address ends rather than becoming one that anybody may use.
  await tx.query("update team_invitations set email = null, revoked_at = case when accepted_at is null then coalesce(revoked_at, now()) else revoked_at end where lower(email) = lower($1)", [user.email]);
  for (const table of ["audit_events", "team_events"]) {
    for (const text of [user.id, user.email]) await tx.query(`update ${table} set detail = replace(detail::text, $1, '[deleted]')::jsonb where position($1 in detail::text) > 0`, [text]);
  }
}

export async function noteClosureError(db: Queryable, userId: string, error: unknown): Promise<void> {
  await db.query("update account_closures set last_error = $2 where user_id = $1", [userId, (error instanceof Error ? error.message : String(error)).slice(0, 500)]);
}
