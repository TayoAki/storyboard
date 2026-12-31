import { randomUUID } from "node:crypto";
import { isReportPeriod, isValidDigestTime, localDay, nextReportRun, REPORT_SECTIONS, reportEmail, type ReportPeriod, type ReportSchedule, type ReportSectionId } from "@app/core";
import type { Db, Queryable } from "./db";
import { buildReport } from "./report-build";
import { getReportState } from "./report-range";
import { REPORT_JOBS } from "./report-scan";
import type { MailAccount } from "./repo";
import { getAccountSettings } from "./settings";

/**
 * Saved reports, and emailing them to the account's own address (read from
 * the account row, nowhere else). Like a digest, a report is attempted at most
 * once: its row is written before the send, so a retried or doubled job finds
 * it and sends nothing.
 */

export const MAX_SAVED_REPORTS = 20;
export type SavedReportInput = { name: string; period: ReportPeriod; sections: ReportSectionId[]; schedule: ReportSchedule };
export type SavedReport = SavedReportInput & { id: string; createdAt: Date; updatedAt: Date };
export type SaveReportResult = { ok: true; id: string; next: Date | null } | { ok: false; code: "invalid" | "name_taken" | "too_many" | "not_found"; error: string };

const toSaved = (row: any): SavedReport => ({
  id: row.id, name: row.name, period: row.period, sections: REPORT_SECTIONS.filter((id) => (row.sections as string[]).includes(id)),
  schedule: { every: row.schedule, weekday: row.weekday, monthDay: row.month_day, time: row.send_time }, createdAt: row.created_at, updatedAt: row.updated_at,
});

export const listSavedReports = async (db: Queryable, accountId: string): Promise<SavedReport[]> => (await db.query("select * from saved_reports where mail_account_id = $1 order by lower(name)", [accountId])).map(toSaved);
export async function getSavedReport(db: Queryable, accountId: string, id: string): Promise<SavedReport | null> {
  const [row] = await db.query("select * from saved_reports where mail_account_id = $1 and id = $2", [accountId, id]);
  return row ? toSaved(row) : null;
}

function problem(input: SavedReportInput): string | null {
  const name = input.name.trim();
  if (!name || name.length > 80) return "Give the report a name of up to 80 characters.";
  if (!isReportPeriod(input.period)) return "Choose a period.";
  if (!input.sections.some((id) => REPORT_SECTIONS.includes(id))) return "Choose at least one part.";
  if (!isValidDigestTime(input.schedule.time)) return "The time must look like 08:00.";
  if (input.schedule.weekday < 0 || input.schedule.weekday > 6) return "Choose a day of the week.";
  return input.schedule.monthDay < 1 || input.schedule.monthDay > 28 ? "Choose a day of the month from 1 to 28." : null;
}
const columns = (input: SavedReportInput) => [input.name.replace(/\s+/g, " ").trim(), input.period, REPORT_SECTIONS.filter((id) => input.sections.includes(id)), input.schedule.every, input.schedule.weekday, input.schedule.monthDay, input.schedule.time];
const nameTaken = (error: any): SaveReportResult => {
  if (error?.code === "23505" && error.constraint === "saved_reports_name") return { ok: false, code: "name_taken", error: "Another report already has that name." };
  throw error;
};

export async function createSavedReport(db: Db, accountId: string, input: SavedReportInput, now = new Date()): Promise<SaveReportResult> {
  const error = problem(input);
  if (error) return { ok: false, code: "invalid", error };
  const id = `rep_${randomUUID()}`;
  return db.tx(async (tx): Promise<SaveReportResult> => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
    const [{ n }] = await tx.query("select count(*)::int as n from saved_reports where mail_account_id = $1", [accountId]);
    if (n >= MAX_SAVED_REPORTS) return { ok: false, code: "too_many", error: `You can have at most ${MAX_SAVED_REPORTS} saved reports.` };
    await tx.query("insert into saved_reports (id, mail_account_id, name, period, sections, schedule, weekday, month_day, send_time) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [id, accountId, ...columns(input)]);
    return { ok: true, id, next: await scheduleReport(tx, accountId, id, now) };
  }).catch(nameTaken);
}

export async function updateSavedReport(db: Db, accountId: string, id: string, input: SavedReportInput, now = new Date()): Promise<SaveReportResult> {
  const error = problem(input);
  if (error) return { ok: false, code: "invalid", error };
  return db.tx(async (tx): Promise<SaveReportResult> => {
    const rows = await tx.query("update saved_reports set name = $3, period = $4, sections = $5, schedule = $6, weekday = $7, month_day = $8, send_time = $9, updated_at = now() where mail_account_id = $1 and id = $2 returning id", [accountId, id, ...columns(input)]);
    if (rows.length === 0) return { ok: false, code: "not_found", error: "This report no longer exists." };
    return { ok: true, id, next: await scheduleReport(tx, accountId, id, now) };
  }).catch(nameTaken);
}

/** What it sent stays in the history. */
export async function deleteSavedReport(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    if ((await tx.query("delete from saved_reports where mail_account_id = $1 and id = $2 returning id", [accountId, id])).length === 0) return false;
    await tx.query("delete from jobs where type = $1 and payload->>'reportId' = $2 and status = 'queued'", [REPORT_JOBS.send, id]);
    return true;
  });
}

/** Leave exactly one upcoming job for the report, or none when it is not scheduled. Call in a transaction. */
export async function scheduleReport(tx: Queryable, accountId: string, id: string, now = new Date()): Promise<Date | null> {
  await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
  await tx.query("delete from jobs where type = $1 and payload->>'reportId' = $2 and status = 'queued'", [REPORT_JOBS.send, id]);
  const report = await getSavedReport(tx, accountId, id);
  if (!report) return null;
  const { timezone } = await getAccountSettings(tx, accountId);
  // A day that already has its report, or whose job is running now, is passed over.
  const [taken] = await tx.query(
    `select max(day) as day from (select to_char(day, 'YYYY-MM-DD') as day from report_sends where report_id = $1 and kind = 'scheduled'
       union all select payload->>'day' from jobs where type = $2 and payload->>'reportId' = $1 and status = 'running') t`, [id, REPORT_JOBS.send]);
  const next = nextReportRun(report.schedule, timezone, now, taken?.day ?? undefined);
  if (!next) return null;
  await tx.query(
    `insert into jobs (type, key, payload, run_at) values ($1, $2, $3, $4)
     on conflict (key) do update set status = 'queued', payload = excluded.payload, run_at = excluded.run_at, attempts = 0, finished_at = null, last_error = null, locked_at = null where jobs.status in ('done', 'dead')`,
    [REPORT_JOBS.send, `${REPORT_JOBS.send}:${accountId}:${id}:${next.day}`, JSON.stringify({ accountId, reportId: id, day: next.day }), next.runAt],
  );
  return next.runAt;
}

export async function upcomingReports(db: Queryable, accountId: string): Promise<Map<string, Date>> {
  const rows = await db.query("select payload->>'reportId' as id, run_at from jobs where type = $1 and payload->>'accountId' = $2 and status = 'queued'", [REPORT_JOBS.send, accountId]);
  return new Map(rows.map((row) => [row.id, row.run_at]));
}

export type ReportSend = { id: string; reportId: string | null; reportName: string; kind: "scheduled" | "manual"; day: string; status: "queued" | "sending" | "sent" | "skipped" | "failed" | "unknown"; recipient: string; subject: string | null; body: string | null; note: string | null; createdAt: Date; sentAt: Date | null };
const SEND = `select id, report_id as "reportId", report_name as "reportName", kind, to_char(day, 'YYYY-MM-DD') as day, status, recipient, subject, body, note, created_at as "createdAt", sent_at as "sentAt" from report_sends`;
export const listReportSends = (db: Queryable, accountId: string, reportId?: string, limit = 30): Promise<ReportSend[]> =>
  db.query<ReportSend>(`${SEND} where mail_account_id = $1 and ($2::text is null or report_id = $2) order by created_at desc, id limit $3`, [accountId, reportId ?? null, limit]);
export async function getReportSend(db: Queryable, accountId: string, id: string): Promise<ReportSend | null> {
  return (await db.query<ReportSend>(`${SEND} where mail_account_id = $1 and id = $2`, [accountId, id]))[0] ?? null;
}

/** Email the report once, now. */
export async function requestReportSend(db: Db, account: MailAccount, id: string, now = new Date()): Promise<{ ok: true; id: string } | { ok: false; code: "not_found" | "busy"; error: string }> {
  const { timezone } = await getAccountSettings(db, account.id);
  return db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [account.id]);
    const report = await getSavedReport(tx, account.id, id);
    if (!report) return { ok: false as const, code: "not_found" as const, error: "This report no longer exists." };
    if (!(await getReportState(tx, account.id))) return { ok: false as const, code: "busy" as const, error: "Turn reports on first." };
    if ((await tx.query("select 1 from report_sends where mail_account_id = $1 and kind = 'manual' and status in ('queued', 'sending')", [account.id])).length > 0) return { ok: false as const, code: "busy" as const, error: "A report is already on its way." };
    const sendId = `rs_${randomUUID()}`;
    await tx.query("insert into report_sends (id, mail_account_id, report_id, report_name, kind, day, status, recipient) values ($1,$2,$3,$4,'manual',$5,'queued',$6)", [sendId, account.id, id, report.name, localDay(now, timezone), account.email]);
    await tx.query("insert into jobs (type, key, payload, max_attempts) values ($1, $2, $3, 3)", [REPORT_JOBS.sendNow, `${REPORT_JOBS.sendNow}:${account.id}:${sendId}`, JSON.stringify({ accountId: account.id, sendId })]);
    return { ok: true as const, id: sendId };
  });
}

// ---- the worker's side ----

/** Sends one plain email to the account's owner and returns its id. */
type SendToOwner = (subject: string, body: string) => Promise<string>;
const INTERRUPTED = "Interrupted while sending. Not sent again, to avoid a duplicate.";

async function deliver(db: Db, sendId: string, email: { subject: string; text: string }, send: SendToOwner): Promise<void> {
  try {
    const messageId = await send(email.subject, email.text);
    await db.query("update report_sends set status = 'sent', provider_message_id = $2, sent_at = now() where id = $1", [sendId, messageId]);
  } catch (error) {
    // Not tried again: the mail service may have sent it before it failed.
    await db.query("update report_sends set status = 'failed', note = $2 where id = $1", [sendId, (error instanceof Error ? error.message : String(error)).slice(0, 500)]);
  }
}

export async function sendScheduledReport(db: Db, account: MailAccount, job: { reportId: string; day: string }, send: SendToOwner, now = new Date()): Promise<void> {
  const report = await getSavedReport(db, account.id, job.reportId);
  if (!report || report.schedule.every === "off") return;
  try {
    if (account.status !== "active") return;
    const { timezone } = await getAccountSettings(db, account.id);
    // A job that turns up days late must not send an old day's report.
    if (job.day !== localDay(now, timezone) && job.day !== localDay(new Date(now.getTime() - 24 * 3600_000), timezone)) return;
    const state = await getReportState(db, account.id);
    const built = state && (await buildReport(db, account.id, state, report, now));
    const email = built && !built.empty ? reportEmail(built) : null;
    const id = `rs_${randomUUID()}`;
    const claimed = await db.query(
      `insert into report_sends (id, mail_account_id, report_id, report_name, kind, day, status, recipient, subject, body, note) values ($1,$2,$3,$4,'scheduled',$5,$6,$7,$8,$9,$10)
       on conflict (report_id, day) where kind = 'scheduled' do nothing returning id`,
      [id, account.id, report.id, report.name, job.day, email ? "sending" : "skipped", account.email, email?.subject ?? null, email?.text ?? null, email ? null : state ? "None of the period had been read, so no email was sent." : "Reports were turned off, so no email was sent."],
    );
    if (claimed.length === 0) return void (await db.query("update report_sends set status = 'unknown', note = $3 where report_id = $1 and day = $2 and kind = 'scheduled' and status = 'sending'", [report.id, job.day, INTERRUPTED]));
    if (email) await deliver(db, id, email, send);
  } finally {
    await db.tx((tx) => scheduleReport(tx, account.id, report.id, now));
  }
}

export async function sendReportNow(db: Db, account: MailAccount, sendId: string, send: SendToOwner, now = new Date()): Promise<void> {
  const row = await getReportSend(db, account.id, sendId);
  if (!row || !["queued", "sending"].includes(row.status)) return;
  const report = row.reportId ? await getSavedReport(db, account.id, row.reportId) : null;
  const state = await getReportState(db, account.id);
  const give = (note: string) => db.query("update report_sends set status = 'failed', note = $2 where id = $1 and status = 'queued'", [sendId, note]);
  if (row.status === "sending") return void (await db.query("update report_sends set status = 'unknown', note = $2 where id = $1 and status = 'sending'", [sendId, INTERRUPTED]));
  if (account.status !== "active") return void (await give("The mailbox is not connected."));
  if (!report || !state) return void (await give(report ? "Reports were turned off before this was sent." : "The report was deleted before this was sent."));
  const email = reportEmail(await buildReport(db, account.id, state, report, now));
  const claimed = await db.query("update report_sends set status = 'sending', subject = $2, body = $3, recipient = $4 where id = $1 and status = 'queued' returning id", [sendId, email.subject, email.text, account.email]);
  if (claimed.length > 0) await deliver(db, sendId, email, send);
}
