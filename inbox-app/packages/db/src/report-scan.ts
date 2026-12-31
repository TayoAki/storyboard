import { randomUUID } from "node:crypto";
import { localDay, type Message } from "@app/core";
import type { MailReader, ThreadSummary } from "@app/mail";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { recordMessages } from "./report-facts";
import type { MailAccount } from "./repo";
import { getAccountSettings } from "./settings";

/**
 * Filling and keeping the facts behind the email reports. Everything here is
 * handed a `MailReader`, which has no way to change mail.
 *
 * A pass walks the mailbox newest conversation first. A conversation is listed
 * by its latest message, so once the pass has got down to time T, every
 * message from T onwards has been seen: that is what "complete since" means.
 *
 *   history   from now back to a day the user chose
 *   update    from now back to the last catch-up; every few hours. It finds
 *             what the message hook never saw: mail sent from another program,
 *             mail that arrived while the worker or the connection was down.
 */

export const REPORT_JOBS = { pass: "reports-pass", thread: "reports-thread", tick: "reports-tick", send: "reports-send", sendNow: "reports-send-now" } as const;
export const REPORT_SLICE_MS = 8_000;
const PAGE = 100;
/** An update looks this much further back than the last one, for clocks that disagree. */
const OVERLAP_MS = 24 * 3600_000;
const TICK_HOURS = 4;
/** Most inbox conversations counted in one measurement. */
export const INBOX_COUNT_CAP = 5000;
const KEEP_UPDATES = 60;

export const REPORT_BACK = { "3m": 92, "12m": 366, "36m": 1097, all: null } as const;
export type ReportBack = keyof typeof REPORT_BACK;

export type ReportPass = {
  id: string; kind: "history" | "update"; status: "queued" | "running" | "done" | "cancelled" | "failed"; backTo: Date | null; reached: Date | null;
  conversations: number; added: number; unreadable: number; error: string | null; startedAt: Date; finishedAt: Date | null;
};
const toPass = (row: any): ReportPass => ({
  id: row.id, kind: row.kind, status: row.status, backTo: row.back_to, reached: row.reached, conversations: row.conversations, added: row.added, unreadable: row.unreadable,
  error: row.error, startedAt: row.started_at, finishedAt: row.finished_at,
});

export async function listReportPasses(db: Queryable, accountId: string, limit = 20): Promise<ReportPass[]> {
  return (await db.query("select * from report_passes where mail_account_id = $1 order by started_at desc, id limit $2", [accountId, limit])).map(toPass);
}
export async function latestHistoryPass(db: Queryable, accountId: string): Promise<ReportPass | null> {
  const [row] = await db.query("select * from report_passes where mail_account_id = $1 and kind = 'history' order by started_at desc, id limit 1", [accountId]);
  return row ? toPass(row) : null;
}

const queuePass = (tx: Queryable, accountId: string, passId: string) =>
  enqueue(tx, { type: REPORT_JOBS.pass, key: `${REPORT_JOBS.pass}:${accountId}:${passId}:${randomUUID()}`, payload: { accountId, passId } });
export const continueReportPass = queuePass;

/** Insert a pass and its job. Null when one of this kind is already under way. */
async function startPass(tx: Queryable, accountId: string, kind: "history" | "update", backTo: Date | null, now: Date): Promise<string | null> {
  const id = `rp_${randomUUID()}`;
  const rows = await tx.query(
    "insert into report_passes (id, mail_account_id, kind, back_to, started_at) values ($1, $2, $3, $4, $5) on conflict (mail_account_id, kind) where status in ('queued', 'running') do nothing returning id",
    [id, accountId, kind, backTo, now],
  );
  if (rows.length === 0) return null;
  await queuePass(tx, accountId, id);
  return id;
}

/** Turn reports on, or read further back. Reading what is known already is quick: such conversations are not opened again. */
export async function requestReportHistory(db: Db, accountId: string, back: ReportBack, now = new Date()): Promise<{ ok: true; passId: string } | { ok: false; error: string }> {
  const days = REPORT_BACK[back];
  return db.tx(async (tx) => {
    await tx.query("insert into report_state (mail_account_id, started_at, caught_up_at) values ($1, $2, $2) on conflict do nothing", [accountId, now]);
    const passId = await startPass(tx, accountId, "history", days === null ? null : new Date(now.getTime() - days * 86_400_000), now);
    if (!passId) return { ok: false as const, error: "Your mail is being read already." };
    await ensureReportTick(tx, accountId, now);
    return { ok: true as const, passId };
  });
}

/** Look for new mail now instead of at the next regular check. Null when reports are off or a check is under way. */
export async function requestReportUpdate(db: Db, accountId: string, now = new Date()): Promise<string | null> {
  return db.tx(async (tx) => {
    const [state] = await tx.query("select caught_up_at from report_state where mail_account_id = $1", [accountId]);
    return state ? startPass(tx, accountId, "update", new Date(state.caught_up_at.getTime() - OVERLAP_MS), now) : null;
  });
}

/** Stops after the page it is on. What was read stays. */
export async function cancelReportHistory(db: Queryable, accountId: string): Promise<boolean> {
  return (await db.query("update report_passes set cancel_requested = true where mail_account_id = $1 and kind = 'history' and status in ('queued', 'running') returning id", [accountId])).length > 0;
}

/** Carry on with a stopped or failed reading of the past, from where it got to. */
export async function resumeReportHistory(db: Db, accountId: string): Promise<boolean> {
  return db.tx(async (tx) => {
    await tx.query("select 1 from report_state where mail_account_id = $1 for update", [accountId]);
    const [row] = await tx.query(
      `update report_passes set status = 'queued', cancel_requested = false, error = null, finished_at = null
       where id = (select id from report_passes where mail_account_id = $1 and kind = 'history' order by started_at desc, id limit 1) and status in ('cancelled', 'failed') returning id`,
      [accountId],
    );
    if (!row) return false;
    await queuePass(tx, accountId, row.id);
    return true;
  });
}

/** Turn reports off and forget everything read for them. Goals and saved reports stay; nothing is sent while reports are off. */
export async function deleteReportFacts(db: Db, accountId: string): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query("delete from jobs where type = any($2) and payload->>'accountId' = $1 and status = 'queued'", [accountId, [REPORT_JOBS.pass, REPORT_JOBS.thread, REPORT_JOBS.tick]]);
    // The state row goes first: a job that is running finds it gone and stores nothing more.
    for (const table of ["report_state", "report_passes", "report_gaps", "mail_waits", "mail_facts", "mail_inbox_days"]) await tx.query(`delete from ${table} where mail_account_id = $1`, [accountId]);
  });
}

// ---- the worker's side --------------------------------------------------------

/** The regular check. The key names the slot, so there is one per slot however often this is called. */
export async function ensureReportTick(db: Queryable, accountId: string, now = new Date()): Promise<void> {
  const size = TICK_HOURS * 3600_000;
  const slot = Math.floor(now.getTime() / size) + 1;
  await enqueue(db, { type: REPORT_JOBS.tick, key: `${REPORT_JOBS.tick}:${accountId}:${slot}`, payload: { accountId }, runAt: new Date(slot * size) });
}

const isGone = (error: unknown) => /not found|\b404\b|invalid id/i.test(text(error));
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Lock the state row and make sure reports are still on, so that nothing is stored after they were turned off. */
const stillOn = async (tx: Queryable, accountId: string, lock: "share" | "update" = "share") => (await tx.query(`select 1 from report_state where mail_account_id = $1 for ${lock}`, [accountId])).length > 0;
class TurnedOff extends Error {}

/** Store one message as it is processed. Nothing is stored when reports are off. */
export async function recordReportMessage(db: Db, account: MailAccount, message: Message): Promise<void> {
  await recordMessages(db, account, [message], async (tx) => {
    if (!(await stillOn(tx, account.id))) throw new TurnedOff();
  }).catch((error) => { if (!(error instanceof TurnedOff)) throw error; });
}

/** Read one whole conversation and store its facts. "gone" when the mailbox no longer has it. */
export async function readReportThread(db: Db, reader: MailReader, account: MailAccount, threadId: string): Promise<number | "gone"> {
  try {
    const thread = await reader.getThread(threadId);
    return await recordMessages(db, account, thread.messages, async (tx) => {
      if (!(await stillOn(tx, account.id))) throw new TurnedOff();
      await tx.query("delete from report_gaps where mail_account_id = $1 and thread_id = $2", [account.id, threadId]);
    });
  } catch (error) {
    if (error instanceof TurnedOff) return 0;
    if (isGone(error)) return "gone";
    throw error;
  }
}

/** Conversations on this page that have messages not stored yet. */
async function incomplete(db: Queryable, accountId: string, threads: ThreadSummary[]): Promise<ThreadSummary[]> {
  const rows = await db.query<{ thread_id: string; n: number }>(
    "select thread_id, count(*)::int as n from mail_facts where mail_account_id = $1 and thread_id = any($2) group by 1", [accountId, threads.map((thread) => thread.threadId)]);
  const known = new Map(rows.map((row) => [row.thread_id, row.n]));
  return threads.filter((thread) => thread.messageCount > (known.get(thread.threadId) ?? 0));
}

export type PassOutcome = "done" | "cancelled" | "skipped" | "more";

/**
 * Work on a pass. The facts of a page, the progress and the place to carry on
 * from are saved in one transaction: a pass that is interrupted repeats at
 * most one page, and repeating a page adds nothing.
 */
export async function runReportPass(
  db: Db, reader: MailReader, account: MailAccount, passId: string, opts: { beat?: () => Promise<unknown>; pageSize?: number; sliceMs?: number } = {},
): Promise<PassOutcome> {
  const [pass] = await db.query("update report_passes set status = 'running' where id = $1 and mail_account_id = $2 and status in ('queued', 'running') returning *", [passId, account.id]);
  if (!pass) return "skipped";
  const began = Date.now();
  let cursor: string | null = pass.cursor;
  let reached: Date | null = pass.reached;

  for (;;) {
    await opts.beat?.();
    const [flag] = await db.query("select cancel_requested from report_passes where id = $1", [passId]);
    if (!flag) return "skipped"; // reports were turned off
    if (flag.cancel_requested) {
      await db.query("update report_passes set status = 'cancelled', finished_at = now() where id = $1", [passId]);
      return "cancelled";
    }
    const page = await reader.listThreads({ view: "all", cursor: cursor ?? undefined, limit: opts.pageSize ?? PAGE });
    const messages = [];
    const gaps: { thread: ThreadSummary; error: string }[] = [];
    let opened = 0;
    for (const thread of await incomplete(db, account.id, page.threads)) {
      try {
        messages.push(...(await reader.getThread(thread.threadId)).messages);
        opened++;
      } catch (error) {
        if (isGone(error)) continue;
        gaps.push({ thread, error: text(error).slice(0, 300) });
        // Every conversation so far refused: the mailbox is down. Try the page again later instead of noting an outage as gaps.
        if (opened === 0 && gaps.length >= 3) throw new Error(text(error));
      }
    }
    for (const thread of page.threads) if (!reached || thread.latestAt < reached) reached = thread.latestAt;
    cursor = page.nextCursor;
    const end = !cursor;
    const done = end || Boolean(pass.back_to && reached && reached < pass.back_to);
    const save = async (tx: Queryable, added: number) => {
      if (!(await stillOn(tx, account.id, "update"))) throw new TurnedOff();
      for (const gap of gaps) await noteGap(tx, account.id, gap.thread.threadId, gap.thread.latestAt, gap.error);
      await tx.query(
        `update report_passes set cursor = $2, reached = $3, conversations = conversations + $4, added = added + $5, unreadable = unreadable + $6,
           status = case when $7 then 'done' else status end, finished_at = case when $7 then now() end where id = $1`,
        [passId, cursor, reached, page.threads.length, added, gaps.length, done],
      );
      if (pass.kind === "history") {
        await tx.query("update report_state set complete_since = least(complete_since, $2), complete_all = complete_all or $3 where mail_account_id = $1", [account.id, reached ?? pass.started_at, end]);
      } else if (done) {
        await tx.query("update report_state set caught_up_at = greatest(caught_up_at, $2) where mail_account_id = $1", [account.id, pass.started_at]);
        await tx.query("delete from report_passes where mail_account_id = $1 and kind = 'update' and id in (select id from report_passes where mail_account_id = $1 and kind = 'update' order by started_at desc offset $2)", [account.id, KEEP_UPDATES]);
      }
    };
    try {
      await recordMessages(db, account, messages, save);
    } catch (error) {
      if (error instanceof TurnedOff) return "skipped";
      throw error;
    }
    if (done) return "done";
    if (opts.sliceMs !== undefined && Date.now() - began >= opts.sliceMs) return "more";
  }
}

const noteGap = (db: Queryable, accountId: string, threadId: string, latestAt: Date | null, error: string) =>
  db.query(
    `insert into report_gaps (mail_account_id, thread_id, latest_at, error) values ($1, $2, $3, $4)
     on conflict (mail_account_id, thread_id) do update set error = excluded.error, latest_at = coalesce(excluded.latest_at, report_gaps.latest_at), tries = report_gaps.tries + 1, tried_at = now()`,
    [accountId, threadId, latestAt, error],
  );

/** Try the conversations that would not open once more, the least tried first. */
export async function retryReportGaps(db: Db, reader: MailReader, account: MailAccount, limit = 25): Promise<void> {
  const gaps = await db.query("select thread_id from report_gaps where mail_account_id = $1 order by tries, tried_at limit $2", [account.id, limit]);
  for (const gap of gaps) {
    try {
      if ((await readReportThread(db, reader, account, gap.thread_id)) === "gone") await db.query("delete from report_gaps where mail_account_id = $1 and thread_id = $2", [account.id, gap.thread_id]);
    } catch (error) {
      await noteGap(db, account.id, gap.thread_id, null, text(error).slice(0, 300));
    }
  }
}

/** The job gave up. `restart` when the place to carry on from may be what was wrong: a later attempt then starts at the top, where known mail is passed over quickly. */
export async function failReportPass(db: Queryable, passId: string, error: string): Promise<void> {
  await db.query("update report_passes set status = 'failed', error = $2, finished_at = now() where id = $1 and status in ('queued', 'running')", [passId, error.slice(0, 500)]);
}
export const restartReportPass = (db: Queryable, passId: string) => db.query("update report_passes set cursor = null, conversations = 0 where id = $1 and status = 'running'", [passId]);

/** Count the inbox, once per local day. */
export async function measureInbox(db: Db, reader: MailReader, account: MailAccount, now = new Date(), cap = INBOX_COUNT_CAP): Promise<boolean> {
  const day = localDay(now, (await getAccountSettings(db, account.id)).timezone);
  if ((await db.query("select 1 from mail_inbox_days where mail_account_id = $1 and day = $2 and not sample", [account.id, day])).length > 0) return false;
  let conversations = 0;
  let unread = 0;
  let cursor: string | null = null;
  do {
    const page = await reader.listThreads({ view: "inbox", cursor: cursor ?? undefined, limit: PAGE });
    conversations += page.threads.length;
    unread += page.threads.filter((thread) => thread.unread).length;
    cursor = page.nextCursor;
  } while (cursor && conversations < cap);
  return db.tx(async (tx) => {
    if (!(await stillOn(tx, account.id))) return false;
    await tx.query(
      `insert into mail_inbox_days (mail_account_id, day, conversations, unread, capped, measured_at) values ($1, $2, $3, $4, $5, $6)
       on conflict (mail_account_id, day) do update set conversations = excluded.conversations, unread = excluded.unread, capped = excluded.capped, sample = false, measured_at = excluded.measured_at where mail_inbox_days.sample`,
      [account.id, day, conversations, unread, cursor !== null, now],
    );
    return true;
  });
}
