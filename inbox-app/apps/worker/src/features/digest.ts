import { addDays, localDay } from "@app/core";
import {
  addDigestItem, claimTestDigest, composeDigest, DIGEST_JOB, DIGEST_TEST_JOB, finishDigest, getAccount, getDigestDefinition, getDigestRun, mailboxHas, removeDigestItem,
  reserveDailyDigest, scheduleNextDigest, type MailAccount,
} from "@app/db";
import { registerAction, registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Digests. Built without a model from rows in the database and sent to the
 * account's own address, which is read from the account row and nowhere else.
 *
 * Like every outbound action a digest is attempted at most once: the digest and
 * day are claimed in `digests` before the send, so a retried or duplicated job
 * cannot send again.
 */

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

/** One send to the owner. The only outgoing mail in this feature. */
async function sendToOwner(engine: Engine, account: MailAccount, runId: string, subject: string, body: string): Promise<void> {
  let messageId: string;
  try {
    messageId = (await engine.providerFor(account).send({ to: account.email, subject, body })).messageId;
  } catch (error) {
    // Not retried: the provider may have sent it before failing.
    await finishDigest(engine.db, runId, { status: "failed", note: errorText(error) });
    return;
  }
  await finishDigest(engine.db, runId, { status: "sent", providerMessageId: messageId });
}

export async function sendDailyDigest(engine: Engine, payload: { accountId?: unknown; digestId?: unknown; day?: unknown }, now = new Date()): Promise<void> {
  const { db } = engine;
  if (typeof payload.accountId !== "string" || typeof payload.digestId !== "string" || typeof payload.day !== "string") return;
  const account = await getAccount(db, payload.accountId);
  if (!account) return;
  const definition = await getDigestDefinition(db, account.id, payload.digestId);
  if (!definition?.enabled) return; // turning it back on schedules the next one

  try {
    if (!(await mailboxHas(db, account.id, "digests"))) return; // kept as it is, for a plan that has digests
    if (account.status !== "active") return; // nothing can be sent from it now; the next day's is still scheduled below
    // A job that surfaces late (a manual retry days later) must not send an old day's digest.
    const today = localDay(now, definition.timezone);
    if (payload.day !== today && payload.day !== addDays(today, -1)) return;

    const { digest, period, items } = await composeDigest(db, definition, now, { day: payload.day });
    const runId = await reserveDailyDigest(db, account, definition, payload.day, digest, period, items.map((item) => item.id));
    if (!runId) return; // this day already has this digest
    if (digest.empty && !definition.sendWhenEmpty) {
      await finishDigest(db, runId, { status: "skipped", note: "Nothing to report, so no email was sent." });
      return;
    }
    await sendToOwner(engine, account, runId, digest.subject, digest.text);
  } finally {
    await db.tx((tx) => scheduleNextDigest(tx, account.id, definition.id, now));
  }
}

export async function sendTestDigest(engine: Engine, payload: { accountId?: unknown; runId?: unknown }, now = new Date()): Promise<void> {
  const { db } = engine;
  if (typeof payload.accountId !== "string" || typeof payload.runId !== "string") return;
  const account = await getAccount(db, payload.accountId);
  if (!account || account.status !== "active") return;
  const run = await getDigestRun(db, account.id, payload.runId);
  const definition = run?.digest_id ? await getDigestDefinition(db, account.id, run.digest_id) : null;
  if (!definition) return void (run?.status === "queued" && (await finishDigest(db, run.id, { status: "failed", note: "The digest was deleted before this test was sent." })));
  const { digest, period } = await composeDigest(db, definition, now);
  if (!(await claimTestDigest(db, account.id, payload.runId, digest, period))) return;
  await sendToOwner(engine, account, payload.runId, `[Test] ${digest.subject}`, digest.text);
}

registerHandler(DIGEST_JOB, (engine, job) => sendDailyDigest(engine, job.payload));
registerHandler(DIGEST_TEST_JOB, (engine, job) => sendTestDigest(engine, job.payload));

/**
 * The "add to digest" action: note the email for the next digest and take it
 * out of the inbox. Recorded first, so an email can never leave the inbox
 * without being on a list; if no digest that is on would list it, it stays.
 */
registerAction("add_to_digest", {
  async run({ engine, account, provider, messageId, actionId }) {
    const message = await provider.getMessage(messageId);
    const item = await addDigestItem(engine.db, account.id, actionId, { from: message.from.email, subject: message.subject, inInbox: !message.isArchived });
    if (item.leaveInbox) await provider.archive(messageId);
    return { undoData: { returnToInbox: item.leaveInbox }, result: { digests: item.digests, leftInbox: item.leaveInbox } };
  },
  async undo({ engine, provider, messageId, actionId }, undoData) {
    if (undoData.returnToInbox) await provider.applyInverse({ op: "unarchive", messageId });
    await removeDigestItem(engine.db, actionId);
  },
});
