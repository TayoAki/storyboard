import { randomUUID } from "node:crypto";
import { unsubscribeWay, type UnsubscribeWay } from "@app/core";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { applySenderAction } from "./senders";

export const UNSUBSCRIBE_JOB = "unsubscribe-sender";
/** Time to press Undo before the sender is asked. Afterwards they may already have taken the address off. */
export const UNSUBSCRIBE_WAIT_MS = 6_000;

export type UnsubscribeRow = { id: string; mail_account_id: string; email: string; unsubscribe_url: string | null; unsubscribe_one_click: boolean; unsubscribe_mailto: string | null; unsubscribe_state: string | null };

export const wayOf = (row: Pick<UnsubscribeRow, "unsubscribe_url" | "unsubscribe_one_click" | "unsubscribe_mailto">, ownEmail: string): UnsubscribeWay =>
  unsubscribeWay({ url: row.unsubscribe_url, oneClick: row.unsubscribe_one_click, mailto: row.unsubscribe_mailto }, ownEmail);

/** What was started for each sender: asked by the app, left for the person (a page), or only kept out of the inbox (no way to ask). */
export type UnsubscribeStarted = { asked: string[]; needYou: string[]; stopped: string[]; skipped: { email: string; reason: string }[] };

/**
 * Unsubscribe from many senders at once. What the app can do itself is queued
 * for the worker; a sender with only a page is listed for the person; one
 * with no way out is kept out of the inbox by the app's own rule instead.
 */
export async function startUnsubscribe(db: Db, account: { id: string; email: string }, senderIds: string[]): Promise<UnsubscribeStarted> {
  const started: UnsubscribeStarted = { asked: [], needYou: [], stopped: [], skipped: [] };
  await db.tx(async (tx) => {
    const senders = await tx.query<UnsubscribeRow>("select * from senders where mail_account_id = $1 and id = any($2) order by id for update", [account.id, senderIds]);
    for (const sender of senders) {
      const way = wayOf(sender, account.email);
      if (way === "none") {
        started.stopped.push(sender.id);
        continue;
      }
      // A second press while the first is on its way changes nothing.
      if (sender.unsubscribe_state === "asking") {
        started.asked.push(sender.id);
        continue;
      }
      const run = randomUUID();
      const byApp = way !== "page";
      await tx.query(
        "update senders set status = 'unsubscribed', status_changed_at = now(), unsubscribe_state = $2, unsubscribe_note = null, unsubscribe_run = $3 where id = $1",
        [sender.id, byApp ? "asking" : "needs_you", byApp ? run : null],
      );
      if (byApp) await enqueue(tx, { type: UNSUBSCRIBE_JOB, key: `unsub:${run}`, payload: { accountId: account.id, senderId: sender.id, run }, maxAttempts: 3, runAt: new Date(Date.now() + UNSUBSCRIBE_WAIT_MS) });
      (byApp ? started.asked : started.needYou).push(sender.id);
    }
  });
  if (started.stopped.length > 0) started.skipped = (await applySenderAction(db, account.id, started.stopped, "block")).skipped;
  return started;
}

/** The sender one attempt is for, or null when the person took it back or started another. */
export async function unsubscribeAttempt(db: Queryable, senderId: string, run: string): Promise<UnsubscribeRow | null> {
  return (await db.query<UnsubscribeRow>("select * from senders where id = $1 and unsubscribe_run = $2 and unsubscribe_state = 'asking'", [senderId, run]))[0] ?? null;
}

export async function finishUnsubscribe(db: Queryable, senderId: string, run: string, state: "done" | "needs_you", note: string): Promise<void> {
  await db.query("update senders set unsubscribe_state = $3, unsubscribe_note = $4 where id = $1 and unsubscribe_run = $2 and unsubscribe_state = 'asking'", [senderId, run, state, note]);
}
