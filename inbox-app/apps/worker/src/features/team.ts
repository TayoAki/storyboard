import { followNewMail, onlyIfStillAllowed, MAILBOX_JOBS } from "@app/db";
import { featureHandlers, onMessage, registerHandler } from "../hooks";
import "./mailbox"; // registered first, so the handlers wrapped below exist

/**
 * Teams, in the worker.
 *
 * 1. A change, draft or send that a person asked for runs only while that
 *    person may still ask for it. Losing access cancels what is queued at once
 *    (migration 330); this is the second look, just before the mailbox is
 *    touched, for a request that slipped in at the same moment and for a role
 *    or team setting that changed since.
 * 2. New mail moves a conversation the team works on between "open" and
 *    "waiting".
 *
 * Nothing here reads comments, and nothing here may: see team-comments.test.ts.
 */
for (const type of [MAILBOX_JOBS.ops, MAILBOX_JOBS.saveDraft, MAILBOX_JOBS.deleteDraft, MAILBOX_JOBS.sendDraft]) {
  const run = featureHandlers()[type];
  if (!run) throw new Error(`No handler for ${type} to guard`);
  registerHandler(type, async (engine, job) => {
    const id = (job.payload.batchId ?? job.payload.sendId) as string | undefined;
    if (id && !(await onlyIfStillAllowed(engine.db, id))) return;
    await run(engine, job);
  });
}

onMessage("team-status", async ({ engine, account, message }) => {
  await followNewMail(engine.db, { accountId: account.id, threadId: message.threadId, outbound: message.isOutbound, at: message.receivedAt });
});
