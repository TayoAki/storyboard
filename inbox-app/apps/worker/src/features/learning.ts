import {
  enqueue, forgetExpiredUploads, forgetOldChanges, getAccount, getMailboxWatch, learnAutomatically, mailDetailsFor, noteMailChanges, noteWatchError, recordChanges, restartWatch, scheduleWatch, startWatch,
  WATCH_JOB, type Job, type MessageFacts,
} from "@app/db";
import { ChangesTooOld } from "@app/mail";
import { onMessage, registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Notices what the user does in their own mail program. It only ever reads the
 * mailbox. What a change means is worked out in packages/db/src/learning.ts.
 */
const PAGES_PER_JOB = 10;

/** The user starts the watching (/learning). After that, each email makes sure the regular look is still queued, should it ever have been lost. */
onMessage("learning", async ({ engine, account }) => void (await scheduleWatch(engine.db, account)));

export async function watchMailbox(engine: Engine, job: Pick<Job, "payload">, now = new Date()): Promise<void> {
  const { db } = engine;
  const account = await getAccount(db, String(job.payload.accountId ?? ""));
  if (!account) return;
  await scheduleWatch(db, account, now); // the next one first, so nothing below can end the chain
  await db.query("delete from jobs where type = $2 and status = 'done' and payload->>'accountId' = $1 and finished_at < now() - interval '1 day'", [account.id, WATCH_JOB]);
  await forgetOldChanges(db, account.id);
  await forgetExpiredUploads(db);
  if (account.status !== "active" || !(await getMailboxWatch(db, account.id)).enabled) return;

  try {
    const mail = mailDetailsFor(db, account);
    const provider = engine.providerFor(account);
    const lookUp = async (messageId: string): Promise<MessageFacts | null> => {
      try {
        const message = await provider.getMessage(messageId);
        return { from: message.from.email.trim().toLowerCase(), subject: message.subject, outbound: message.isOutbound };
      } catch {
        return null; // gone since, or cannot be read: nothing is learned from it
      }
    };
    for (let page = 0; page < PAGES_PER_JOB; page++) {
      const { position, enabled } = await getMailboxWatch(db, account.id);
      if (!enabled) return;
      if (position === null) {
        await startWatch(db, account.id, await mail.changePosition());
        return;
      }
      let changes;
      try {
        changes = await mail.listChanges({ since: position });
      } catch (error) {
        if (!(error instanceof ChangesTooOld)) throw error;
        await restartWatch(db, account.id, position, await mail.changePosition());
        return;
      }
      await noteMailChanges(db, account.id, changes);
      await recordChanges(db, account, position, changes, lookUp);
      if (!changes.more) break;
      if (page === PAGES_PER_JOB - 1) await enqueue(db, { type: WATCH_JOB, key: `${WATCH_JOB}:${account.id}:more:${changes.position}`, payload: { accountId: account.id } });
    }
    await learnAutomatically(db, account.id);
  } catch (error) {
    // Not thrown: the next regular look tries again, and a mailbox that is down for a day must not fill the failures screen.
    await noteWatchError(db, account.id, error instanceof Error ? error.message : String(error));
  }
}
registerHandler(WATCH_JOB, (engine, job) => watchMailbox(engine, job));
