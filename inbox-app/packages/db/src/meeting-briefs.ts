import { randomUUID } from "node:crypto";
import type { BriefItem, LastSaid, LeftOut } from "@app/core";
import { calRefuse, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";
import { ensureMeeting, MEETING_NOT_FOUND } from "./meeting-store";
import { getDraftRequest, requestSaveDraft, type DraftRequestStatus } from "./mailbox";
import { enqueue } from "./queue";

/** Preparations (written by the worker) and follow-up drafts. */

export const BRIEF_JOB = "meeting-brief";
/** Each one costs a model call and a read of the mailbox. */
export const BRIEF_DAILY_LIMIT = 60;

export type BriefCoverage = {
  /** Emails the preparation was written from. */
  emails: number;
  from: string | null;
  to: string | null;
  since: string;
  leftOut: LeftOut;
  /** People whose mail was looked for. */
  people: number;
  /** Left out by the person's own settings. */
  skipped: string[];
  /** Beyond the number of people looked at. */
  notLookedAt: string[];
  /** A mailbox read stopped at its limit, so older mail may exist that was not seen. */
  partial: boolean;
};
export type MeetingBrief = {
  id: string; meetingId: string; status: "queued" | "working" | "done" | "failed"; error: string | null; aiSkipped: string | null; coverage: BriefCoverage | null;
  lastSaid: LastSaid[]; items: BriefItem[]; unproven: number; model: string | null; createdAt: Date; finishedAt: Date | null;
};
const date = (value: unknown) => new Date(value as string);
const toBrief = (row: any): MeetingBrief => ({
  id: row.id, meetingId: row.meeting_id, status: row.status, error: row.error, aiSkipped: row.ai_skipped, coverage: row.coverage, unproven: row.unproven, model: row.model, createdAt: row.created_at, finishedAt: row.finished_at,
  items: row.items.map((item: any) => ({ ...item, at: date(item.at), wroteAfter: item.wroteAfter ? date(item.wroteAfter) : null })),
  lastSaid: row.last_said.map((one: any) => ({ ...one, theirs: one.theirs && { ...one.theirs, at: date(one.theirs.at) }, yours: one.yours && { ...one.yours, at: date(one.yours.at) } })),
});

/** The newest preparation of a meeting. */
export async function latestBrief(db: Queryable, accountId: string, meetingId: string): Promise<MeetingBrief | null> {
  const [row] = await db.query("select * from meeting_briefs where mail_account_id = $1 and meeting_id = $2 order by created_at desc, id desc limit 1", [accountId, meetingId]);
  return row ? toBrief(row) : null;
}
/** The newest finished one, shown while a new one is written or when that failed. */
export async function latestFinishedBrief(db: Queryable, accountId: string, meetingId: string): Promise<MeetingBrief | null> {
  const [row] = await db.query("select * from meeting_briefs where mail_account_id = $1 and meeting_id = $2 and status = 'done' order by created_at desc, id desc limit 1", [accountId, meetingId]);
  return row ? toBrief(row) : null;
}

/** Ask the worker to prepare a meeting. Asking again while it works returns the one being written. */
export async function requestBrief(db: Db, accountId: string, ref: string, userId: string | null): Promise<CalResult<{ id: string; ref: string }>> {
  return db.tx(async (tx) => {
    const meeting = await ensureMeeting(tx, accountId, ref);
    if (!meeting) return calRefuse(MEETING_NOT_FOUND);
    if (meeting.people.length === 0) return calRefuse("There is nobody else in this meeting, so there is no mail to look at.");
    await tx.query("update meeting_briefs set status = 'failed', error = 'This took too long and was stopped. Try again.', finished_at = now() where meeting_id = $1 and status in ('queued', 'working') and created_at < now() - interval '15 minutes'", [meeting.id]);
    const [live] = await tx.query<{ id: string }>("select id from meeting_briefs where meeting_id = $1 and status in ('queued', 'working')", [meeting.id]);
    if (live) return { ok: true as const, id: live.id, ref: meeting.id! };
    const [today] = await tx.query<{ n: number }>("select count(*)::int as n from meeting_briefs where mail_account_id = $1 and created_at > now() - interval '24 hours'", [accountId]);
    if (today!.n >= BRIEF_DAILY_LIMIT) return calRefuse(`You can prepare ${BRIEF_DAILY_LIMIT} meetings in 24 hours. Try again later.`);
    const id = `brf_${randomUUID()}`;
    await tx.query("insert into meeting_briefs (id, mail_account_id, meeting_id, requested_by) values ($1, $2, $3, $4)", [id, accountId, meeting.id, userId]);
    await enqueue(tx, { type: BRIEF_JOB, key: `${BRIEF_JOB}:${id}`, payload: { accountId, briefId: id } });
    return { ok: true as const, id, ref: meeting.id! };
  });
}

/** For the worker: take a waiting preparation. Null when it is finished or gone. */
export async function startBrief(db: Queryable, briefId: string): Promise<{ id: string; accountId: string; meetingId: string } | null> {
  const [row] = await db.query("update meeting_briefs set status = 'working' where id = $1 and status in ('queued', 'working') returning id, mail_account_id, meeting_id", [briefId]);
  return row ? { id: row.id, accountId: row.mail_account_id, meetingId: row.meeting_id } : null;
}
export type BriefResult = { coverage: BriefCoverage; lastSaid: LastSaid[]; items: BriefItem[]; unproven: number; aiSkipped: string | null; model: string | null; tokensIn: number; tokensOut: number };
export async function finishBrief(db: Queryable, briefId: string, result: BriefResult): Promise<void> {
  await db.query(
    "update meeting_briefs set status = 'done', error = null, coverage = $2, last_said = $3, items = $4, unproven = $5, ai_skipped = $6, model = $7, tokens_in = tokens_in + $8, tokens_out = tokens_out + $9, finished_at = now() where id = $1 and status = 'working'",
    [briefId, JSON.stringify(result.coverage), JSON.stringify(result.lastSaid), JSON.stringify(result.items), result.unproven, result.aiSkipped, result.model, result.tokensIn, result.tokensOut],
  );
}
export async function failBrief(db: Queryable, briefId: string, error: string): Promise<void> {
  await db.query("update meeting_briefs set status = 'failed', error = $2, finished_at = now() where id = $1 and status in ('queued', 'working')", [briefId, error.slice(0, 500)]);
}
export async function deleteBriefs(db: Db, accountId: string, meetingId: string): Promise<CalResult> {
  const rows = await db.query("delete from meeting_briefs where mail_account_id = $1 and meeting_id = $2 returning id", [accountId, meetingId]);
  return rows.length ? { ok: true } : calRefuse("There is no preparation: it was not found.");
}

// ---- follow-up ----

export type MeetingFollowUpInput = { to: string[]; cc: string[]; subject: string; body: string };
/** Save a follow-up as an unsent draft. Recipients and text are exactly what the person typed; sending is a separate step on the draft. */
export async function requestMeetingFollowUp(db: Db, accountId: string, ref: string, input: MeetingFollowUpInput): Promise<CalResult<{ id: string; ref: string }>> {
  const meeting = await db.tx((tx) => ensureMeeting(tx, accountId, ref));
  if (!meeting) return calRefuse(MEETING_NOT_FOUND);
  if (!input.body.trim()) return calRefuse("Write something first.");
  const saved = await requestSaveDraft(db, { accountId, draft: input });
  if (!saved.ok) return saved;
  const id = `fup_${randomUUID()}`;
  await db.query("insert into meeting_followups (id, meeting_id, batch_id, recipients, subject) values ($1, $2, $3, $4, $5)", [id, meeting.id, saved.batchId, [...input.to, ...input.cc].map((address) => address.trim().toLowerCase()), input.subject]);
  return { ok: true, id, ref: meeting.id! };
}
export type MeetingFollowUp = { id: string; recipients: string[]; subject: string; createdAt: Date; draft: DraftRequestStatus | null };
export async function listMeetingFollowUps(db: Queryable, accountId: string, meetingId: string): Promise<MeetingFollowUp[]> {
  const rows = await db.query("select f.* from meeting_followups f join meetings m on m.id = f.meeting_id where m.mail_account_id = $1 and f.meeting_id = $2 order by f.created_at desc limit 20", [accountId, meetingId]);
  const out: MeetingFollowUp[] = [];
  for (const row of rows) out.push({ id: row.id, recipients: row.recipients, subject: row.subject, createdAt: row.created_at, draft: await getDraftRequest(db, accountId, row.batch_id) });
  return out;
}
