import {
  continueReportPass, ensureReportTick, failReportPass, getAccount, measureInbox, readReportThread, recordReportMessage, REPORT_JOBS, REPORT_SLICE_MS, requestReportUpdate, restartReportPass,
  retryReportGaps, runReportPass, sendReportNow, sendScheduledReport, type Job, type MailAccount,
} from "@app/db";
import { readOnly, type MailReader } from "@app/mail";
import { onMessage, registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Email reports: keeps the facts about each message (packages/db/src/report-facts.ts)
 * and sends saved reports. Reading goes through `readOnly`, so nothing here can
 * change mail; the only outgoing mail is a report to the account's own address,
 * read from the account row.
 */

const isFinalAttempt = (job: Job) => job.attempts >= job.max_attempts;
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function context(engine: Engine, job: Job): Promise<{ account: MailAccount; reader: MailReader | null } | null> {
  if (typeof job.payload.accountId !== "string") return null;
  const account = await getAccount(engine.db, job.payload.accountId);
  return account && { account, reader: account.status === "active" ? readOnly(engine.providerFor(account)) : null };
}
const reportsOn = async (engine: Engine, accountId: string) => (await engine.db.query("select 1 from report_state where mail_account_id = $1", [accountId])).length > 0;

/** An answer or a forward: the conversation has earlier messages this app may never have been told about. */
const CONTINUES = /^\s*((re|aw|sv|vs|antw|odp|ref|rv|fwd?|wg|tr|enc|i)\s*(\[\d+\])?\s*:)/i;

/**
 * Every message as it is processed. The message is the key of its row, so a
 * second delivery, a retry or a reprocessing adds nothing. Should this fail,
 * or never run, the regular check finds the message.
 */
onMessage("reports", async ({ engine, account, message }) => {
  if (!(await reportsOn(engine, account.id))) return;
  const [known] = await engine.db.query("select 1 from mail_facts where mail_account_id = $1 and thread_id = $2 limit 1", [account.id, message.threadId]);
  await recordReportMessage(engine.db, account, message);
  if (!known && CONTINUES.test(message.subject)) {
    await engine.db.query("insert into jobs (type, key, payload) values ($1, $2, $3) on conflict (key) do nothing", [REPORT_JOBS.thread, `${REPORT_JOBS.thread}:${account.id}:${message.threadId}`, JSON.stringify({ accountId: account.id, threadId: message.threadId })]);
  }
  await ensureReportTick(engine.db, account.id);
});

/** The rest of a conversation of which one later message was seen. */
registerHandler(REPORT_JOBS.thread, async (engine, job) => {
  const ctx = await context(engine, job);
  if (!ctx?.reader || typeof job.payload.threadId !== "string" || !(await reportsOn(engine, ctx.account.id))) return;
  await readReportThread(engine.db, ctx.reader, ctx.account, job.payload.threadId);
});

/** One slice of a pass over the mailbox. Resumes from the last saved page. */
registerHandler(REPORT_JOBS.pass, async (engine, job) => {
  const ctx = await context(engine, job);
  const passId = String(job.payload.passId ?? "");
  if (!ctx) return;
  if (!ctx.reader) return failReportPass(engine.db, passId, "The mailbox is not connected.");
  const beat = () => engine.db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);
  try {
    const outcome = await runReportPass(engine.db, ctx.reader, ctx.account, passId, { beat, sliceMs: REPORT_SLICE_MS });
    if (outcome === "more") await continueReportPass(engine.db, ctx.account.id, passId);
    // Conversations that moved to the top while the past was being read are picked up at once.
    if (outcome === "done") {
      const [pass] = await engine.db.query("select kind from report_passes where id = $1", [passId]);
      if (pass?.kind === "history") {
        await measureInbox(engine.db, ctx.reader, ctx.account);
        await requestReportUpdate(engine.db, ctx.account.id);
      }
    }
  } catch (error) {
    if (isFinalAttempt(job)) return failReportPass(engine.db, passId, `The mailbox could not be read: ${text(error)}`);
    // The mail service may have forgotten the place to carry on from. Start again at the top; mail already known is not read twice.
    if (job.attempts >= 3) await restartReportPass(engine.db, passId);
    throw error;
  }
});

/** Every few hours: catch up with missed mail, retry what would not open, and measure the inbox once a day. Always leaves the next one queued. */
registerHandler(REPORT_JOBS.tick, async (engine, job) => {
  const ctx = await context(engine, job);
  if (!ctx || !(await reportsOn(engine, ctx.account.id))) return;
  await ensureReportTick(engine.db, ctx.account.id);
  if (!ctx.reader) return;
  await requestReportUpdate(engine.db, ctx.account.id);
  await retryReportGaps(engine.db, ctx.reader, ctx.account);
  await measureInbox(engine.db, ctx.reader, ctx.account);
});

const sender = (engine: Engine, account: MailAccount) => async (subject: string, body: string) => (await engine.providerFor(account).send({ to: account.email, subject, body })).messageId;

registerHandler(REPORT_JOBS.send, async (engine, job) => {
  const ctx = await context(engine, job);
  if (ctx) await sendScheduledReport(engine.db, ctx.account, { reportId: String(job.payload.reportId ?? ""), day: String(job.payload.day ?? "") }, sender(engine, ctx.account));
});
registerHandler(REPORT_JOBS.sendNow, async (engine, job) => {
  const ctx = await context(engine, job);
  if (ctx) await sendReportNow(engine.db, ctx.account, String(job.payload.sendId ?? ""), sender(engine, ctx.account));
});
