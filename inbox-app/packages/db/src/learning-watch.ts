import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

/** Watching a mailbox for what the user does there themselves: on or off, how far it has got, and the job that keeps it going. */
export const WATCH_JOB = "mailbox-changes";
export const watchEverySeconds = (provider: string) => (provider === "sandbox" ? 20 : 300);

export type MailboxWatch = {
  enabled: boolean; autoLearn: boolean; position: string | null; startedAt: Date | null; checkedAt: Date | null;
  /** Changes recognised as the app's own since the start, and ignored. */
  ownChanges: number;
  error: string | null; failingSince: Date | null;
};
/** Until the user starts it, a mailbox is not watched. */
const NEVER: MailboxWatch = { enabled: false, autoLearn: false, position: null, startedAt: null, checkedAt: null, ownChanges: 0, error: null, failingSince: null };

export async function getMailboxWatch(db: Queryable, accountId: string): Promise<MailboxWatch> {
  const [row] = await db.query("select * from mailbox_watch where mail_account_id = $1", [accountId]);
  if (!row) return NEVER;
  return {
    enabled: row.enabled, autoLearn: row.auto_learn, position: row.position, startedAt: row.started_at, checkedAt: row.checked_at, ownChanges: row.own_changes,
    error: row.error, failingSince: row.failing_since,
  };
}

/** Queue the next regular look. One per time slot however often this is called, so the chain can neither stop nor double. */
export async function scheduleWatch(db: Queryable, account: { id: string; provider: string }, now = new Date()): Promise<boolean> {
  const [on] = await db.query("select 1 from mailbox_watch where mail_account_id = $1 and enabled", [account.id]);
  if (!on) return false;
  const every = watchEverySeconds(account.provider) * 1000;
  const slot = Math.floor(now.getTime() / every) + 1;
  await enqueue(db, { type: WATCH_JOB, key: `${WATCH_JOB}:${account.id}:${slot}`, payload: { accountId: account.id }, runAt: new Date(slot * every) });
  return true;
}

/** Look now rather than at the next regular time. */
export async function requestWatchNow(db: Queryable, accountId: string, now = new Date()): Promise<boolean> {
  const [on] = await db.query("select 1 from mailbox_watch where mail_account_id = $1 and enabled", [accountId]);
  if (!on) return false;
  // At most one a second, so a button pressed repeatedly does not fill the queue.
  await enqueue(db, { type: WATCH_JOB, key: `${WATCH_JOB}:${accountId}:now:${Math.floor(now.getTime() / 1000)}`, payload: { accountId } });
  return true;
}

/**
 * Turn watching or automatic learning on or off. Turning watching on again
 * starts from that moment: what the user did while it was off is not looked at.
 */
export async function saveWatchSettings(db: Db, account: { id: string; provider: string }, next: { enabled: boolean; autoLearn: boolean }): Promise<void> {
  await db.tx(async (tx) => {
    const [before] = await tx.query<{ enabled: boolean }>("select enabled from mailbox_watch where mail_account_id = $1 for update", [account.id]);
    await tx.query(
      `insert into mailbox_watch (mail_account_id, enabled, auto_learn) values ($1, $2, $3)
       on conflict (mail_account_id) do update set enabled = excluded.enabled, auto_learn = excluded.auto_learn, updated_at = now()`,
      [account.id, next.enabled, next.enabled && next.autoLearn],
    );
    if (next.enabled && !before?.enabled) {
      await tx.query("update mailbox_watch set position = null, started_at = null, error = null, failing_since = null where mail_account_id = $1", [account.id]);
      await requestWatchNow(tx, account.id);
    }
    if (next.enabled) await scheduleWatch(tx, account);
  });
}

export type WatchGap = { id: string; fromAt: Date | null; toAt: Date };
/** Times that could not be looked at because the mailbox no longer kept its history. Newest first. */
export async function listWatchGaps(db: Queryable, accountId: string, limit = 5): Promise<WatchGap[]> {
  const rows = await db.query("select id, from_at, to_at from mailbox_watch_gaps where mail_account_id = $1 order by id desc limit $2", [accountId, limit]);
  return rows.map((row) => ({ id: String(row.id), fromAt: row.from_at, toAt: row.to_at }));
}

/** Set the starting point. Only when none is set, so two jobs cannot both start. */
export async function startWatch(db: Queryable, accountId: string, position: string): Promise<boolean> {
  const rows = await db.query("update mailbox_watch set position = $2, started_at = now(), checked_at = now(), error = null, failing_since = null where mail_account_id = $1 and position is null and enabled returning 1", [accountId, position]);
  return rows.length > 0;
}

/**
 * The provider threw away the history after `from`. Carry on from `to`, and
 * keep a note of the time in between, so the user can be told.
 */
export async function restartWatch(db: Db, accountId: string, from: string, to: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const [watch] = await tx.query("select checked_at from mailbox_watch where mail_account_id = $1 and position = $2 and enabled for update", [accountId, from]);
    if (!watch) return false; // another job has moved on already
    await tx.query("insert into mailbox_watch_gaps (mail_account_id, from_at, from_position, to_position) values ($1, $2, $3, $4)", [accountId, watch.checked_at, from, to]);
    await tx.query("update mailbox_watch set position = $2, checked_at = now(), error = null, failing_since = null where mail_account_id = $1", [accountId, to]);
    return true;
  });
}

export async function noteWatchError(db: Queryable, accountId: string, error: string): Promise<void> {
  await db.query("update mailbox_watch set error = $2, failing_since = coalesce(failing_since, now()) where mail_account_id = $1", [accountId, error.slice(0, 300)]);
}
