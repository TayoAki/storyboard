import { addDays, localDay } from "@app/core";
import {
  claimTestDigest, composeDigest, DIGEST_JOB, DIGEST_TEST_JOB, finishDigest, getAccount, getDigestSettings, reserveDailyDigest, scheduleNextDigest,
  type MailAccount,
} from "@app/db";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * The daily digest. Built without a model from rows in the database and sent to
 * the account's own address, which is read from the account row and nowhere else.
 *
 * Like every outbound action it is attempted at most once: the day is claimed in
 * `digests` before the send, so a retried or duplicated job cannot send again.
 */

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

/** One send to the owner. The only call to the mail provider in this feature. */
async function sendToOwner(engine: Engine, account: MailAccount, digestId: string, subject: string, body: string): Promise<void> {
  try {
    const result = await engine.providerFor(account).send({ to: account.email, subject, body });
    await finishDigest(engine.db, digestId, { status: "sent", providerMessageId: result.messageId });
  } catch (error) {
    // Not retried: the provider may have sent it before failing.
    await finishDigest(engine.db, digestId, { status: "failed", note: errorText(error) });
  }
}

export async function sendDailyDigest(engine: Engine, payload: { accountId?: unknown; day?: unknown }, now = new Date()): Promise<void> {
  const { db } = engine;
  if (typeof payload.accountId !== "string" || typeof payload.day !== "string") return;
  const account = await getAccount(db, payload.accountId);
  if (!account || account.status !== "active") return;
  const settings = await getDigestSettings(db, account.id);
  if (!settings.enabled) return; // turning it back on schedules the next one

  try {
    // A job that surfaces late (a manual retry days later) must not send an old day's digest.
    const today = localDay(now, settings.timezone);
    if (payload.day !== today && payload.day !== addDays(today, -1)) return;

    const { digest, period } = await composeDigest(db, account.id, settings, now, { day: payload.day });
    const digestId = await reserveDailyDigest(db, account, payload.day, digest, period);
    if (!digestId) return; // this day already has a digest
    if (digest.empty && !settings.sendWhenEmpty) {
      await finishDigest(db, digestId, { status: "skipped", note: "Nothing to report, so no email was sent." });
      return;
    }
    await sendToOwner(engine, account, digestId, digest.subject, digest.text);
  } finally {
    await db.tx((tx) => scheduleNextDigest(tx, account.id, now));
  }
}

export async function sendTestDigest(engine: Engine, payload: { accountId?: unknown; digestId?: unknown }, now = new Date()): Promise<void> {
  const { db } = engine;
  if (typeof payload.accountId !== "string" || typeof payload.digestId !== "string") return;
  const account = await getAccount(db, payload.accountId);
  if (!account || account.status !== "active") return;
  const settings = await getDigestSettings(db, account.id);
  const period = { start: new Date(now.getTime() - 24 * 3600_000), end: now };
  const { digest } = await composeDigest(db, account.id, settings, now, { period });
  if (!(await claimTestDigest(db, account.id, payload.digestId, digest, period))) return;
  await sendToOwner(engine, account, payload.digestId, `[Test] ${digest.subject}`, digest.text);
}

registerHandler(DIGEST_JOB, (engine, job) => sendDailyDigest(engine, job.payload));
registerHandler(DIGEST_TEST_JOB, (engine, job) => sendTestDigest(engine, job.payload));
