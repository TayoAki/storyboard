import { randomUUID } from "node:crypto";
import { instantAt, MEETING_LIMITS, plainLine, plainText, RECORDING_LIMITS, wallParts, type Line, type Track } from "@app/core";
import { calRefuse, getCalendarSettings, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";
import { ensureMeeting, MEETING_NOT_FOUND } from "./meeting-store";
import { enqueue } from "./queue";

/** Recorded meetings: what was said, never the sound. The notes made from it are in recording-notes.ts. */

export const NOTES_JOB = "recording-notes";
export const RECORDING_NOT_FOUND = "That recording was not found.";
/** Nothing heard for this long: the page was closed and nobody came back. */
const ABANDONED = "3 hours";

/** bot: the notetaker was in the call. */
export type RecordingSource = "call" | "room" | "file" | "bot";
export type Recording = {
  id: string; meetingId: string; source: RecordingSource; status: "recording" | "queued" | "working" | "done" | "failed"; error: string | null;
  startedBy: string | null; startedAt: Date; endedAt: Date | null; heardAt: Date; seconds: number;
  overview: string; questions: { text: string; atMs: number }[]; unproven: number; aiSkipped: string | null; model: string | null; emailedAt: Date | null; draftedAt: Date | null;
};
const toRecording = (row: any): Recording => ({
  id: row.id, meetingId: row.meeting_id, source: row.source, status: row.status, error: row.error, startedBy: row.started_by, startedAt: row.started_at, endedAt: row.ended_at, heardAt: row.heard_at, seconds: row.seconds,
  overview: row.overview, questions: row.questions, unproven: row.unproven, aiSkipped: row.ai_skipped, model: row.model, emailedAt: row.emailed_at, draftedAt: row.drafted_at,
});
const toLine = (row: any): Line => ({ track: row.track, atMs: row.at_ms, longMs: row.long_ms, text: row.text, speaker: row.speaker });

/** A talk that is in no calendar gets a meeting of its own, from now on. */
async function newMeeting(tx: Queryable, accountId: string, title: string, now: Date): Promise<string> {
  const id = `mtg_${randomUUID()}`;
  const { timezone } = await getCalendarSettings(tx, accountId);
  const { day, time } = wallParts(now, timezone);
  const start = instantAt(day, time, timezone);
  await tx.query("insert into meetings (id, mail_account_id, origin, title, starts_at, ends_at) values ($1, $2, 'own', $3, $4, $5)", [id, accountId, title, start, new Date(start.getTime() + 30 * 60_000)]);
  return id;
}

export async function startRecording(db: Db, accountId: string, input: { ref: string } | { title: string }, source: RecordingSource, userId: string | null, now = new Date()): Promise<CalResult<{ id: string; ref: string }>> {
  return db.tx(async (tx) => {
    let meetingId: string;
    if ("ref" in input) {
      const meeting = await ensureMeeting(tx, accountId, input.ref);
      if (!meeting) return calRefuse(MEETING_NOT_FOUND);
      meetingId = meeting.id!;
    } else {
      const title = plainLine(input.title, MEETING_LIMITS.title);
      if (!title) return calRefuse("Give the meeting a title.");
      meetingId = await newMeeting(tx, accountId, title, now);
    }
    const id = `rec_${randomUUID()}`;
    await tx.query("insert into meeting_recordings (id, mail_account_id, meeting_id, source, started_by, started_at, heard_at) values ($1, $2, $3, $4, $5, $6, $6)", [id, accountId, meetingId, source, userId, now]);
    return { ok: true as const, id, ref: meetingId };
  });
}

export type NewLine = { track: Track; atMs: number; longMs: number; text: string };
/** Keep what one piece of sound said. The same piece again changes nothing. Empty text: it was listened to and held no words. */
export async function addRecordingLine(db: Db, accountId: string, id: string, line: NewLine): Promise<CalResult> {
  const words = plainText(line.text, RECORDING_LIMITS.textPerPiece).replace(/\s+/g, " ").trim();
  const ends = Math.ceil((line.atMs + line.longMs) / 1_000);
  if (ends > RECORDING_LIMITS.hours * 3_600) return calRefuse(`A recording can be up to ${RECORDING_LIMITS.hours} hours long.`);
  return db.tx(async (tx) => {
    const rows = await tx.query("update meeting_recordings set heard_at = now(), seconds = greatest(seconds, $3) where id = $1 and mail_account_id = $2 and status = 'recording' returning source", [id, accountId, ends]);
    if (!rows.length) return calRefuse((await getRecording(tx, accountId, id)) ? "This recording is already finished." : RECORDING_NOT_FOUND);
    if ((rows[0]!.source === "call") !== (line.track !== "room")) return calRefuse("That does not belong to this recording.");
    if (words) await tx.query("insert into meeting_lines (recording_id, track, at_ms, long_ms, text) values ($1, $2, $3, $4, $5) on conflict do nothing", [id, line.track, line.atMs, line.longMs, words]);
    return { ok: true as const };
  });
}

/** Have the worker write the notes: at the end, or again. */
export async function queueNotes(tx: Queryable, accountId: string, id: string): Promise<void> {
  await tx.query("update meeting_recordings set status = 'queued', error = null, ended_at = coalesce(ended_at, now()) where id = $1", [id]);
  await enqueue(tx, { type: NOTES_JOB, key: `${NOTES_JOB}:${id}:${randomUUID()}`, payload: { accountId, recordingId: id } });
}
export async function finishRecording(db: Db, accountId: string, id: string, seconds: number): Promise<CalResult<{ empty: boolean }>> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select status from meeting_recordings where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) return calRefuse(RECORDING_NOT_FOUND);
    if (row.status !== "recording") return { ok: true as const, empty: false };
    const length = Math.min(RECORDING_LIMITS.hours * 3_600, Math.max(0, Math.round(seconds)));
    await tx.query("update meeting_recordings set seconds = greatest(seconds, $2) where id = $1", [id, length]);
    await queueNotes(tx, accountId, id);
    return { ok: true as const, empty: (await tx.query("select 1 from meeting_lines where recording_id = $1 limit 1", [id])).length === 0 };
  });
}
export async function writeNotesAgain(db: Db, accountId: string, id: string): Promise<CalResult> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select status from meeting_recordings where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) return calRefuse(RECORDING_NOT_FOUND);
    if (row.status === "recording") return calRefuse("This recording is not finished yet.");
    if (row.status === "done" || row.status === "failed") await queueNotes(tx, accountId, id);
    return { ok: true as const };
  });
}
/** Recordings whose page was closed long ago are finished with what had arrived. */
export async function closeAbandoned(db: Db, accountId: string): Promise<void> {
  await db.tx(async (tx) => {
    const rows = await tx.query<{ id: string }>(`select id from meeting_recordings where mail_account_id = $1 and status = 'recording' and heard_at < now() - interval '${ABANDONED}' for update skip locked`, [accountId]);
    for (const { id } of rows) await queueNotes(tx, accountId, id);
  });
}

export async function getRecording(db: Queryable, accountId: string, id: string): Promise<Recording | null> {
  const [row] = await db.query("select * from meeting_recordings where id = $1 and mail_account_id = $2", [id, accountId]);
  return row ? toRecording(row) : null;
}
export async function recordingLines(db: Queryable, accountId: string, id: string): Promise<Line[]> {
  return (await db.query("select l.* from meeting_lines l join meeting_recordings r on r.id = l.recording_id where r.mail_account_id = $1 and l.recording_id = $2 order by l.at_ms, l.track", [accountId, id])).map(toLine);
}
export async function recordingsOfMeeting(db: Queryable, accountId: string, meetingId: string): Promise<Recording[]> {
  return (await db.query("select * from meeting_recordings where mail_account_id = $1 and meeting_id = $2 order by started_at", [accountId, meetingId])).map(toRecording);
}

export const RECORDING_PAGE = 20;
export type FoundRecording = Recording & { actions: number; decisions: number; /** A line with the words that were looked for. */ hit: { atMs: number; text: string } | null };
/** Newest first. Words are looked for in the title, the people, the summary and everything that was said. */
export async function listRecordings(db: Queryable, accountId: string, input: { query?: string; page?: number; limit?: number } = {}): Promise<{ recordings: FoundRecording[]; total: number }> {
  const query = (input.query ?? "").trim().slice(0, 200);
  const like = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const from = `from meeting_recordings r join meetings m on m.id = r.meeting_id
    left join lateral (select l.at_ms, l.text from meeting_lines l where $2 <> '' and l.recording_id = r.id and l.text ilike $3 order by l.at_ms limit 1) hit on true
    where r.mail_account_id = $1 and ($2 = '' or hit.at_ms is not null or m.title ilike $3 or r.overview ilike $3 or exists (select 1 from meeting_people p where p.meeting_id = m.id and (p.email ilike $3 or p.name ilike $3)))`;
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n ${from}`, [accountId, query, like]);
  const limit = input.limit ?? RECORDING_PAGE;
  const rows = await db.query(
    `select r.*, hit.at_ms as hit_at, hit.text as hit_text, (select count(*)::int from meeting_actions a where a.recording_id = r.id) as actions, (select count(*)::int from meeting_decisions d where d.recording_id = r.id) as decisions
     ${from} order by r.started_at desc, r.id limit $4 offset $5`, [accountId, query, like, limit, (Math.max(1, input.page ?? 1) - 1) * limit]);
  return { total: count!.n, recordings: rows.map((row) => ({ ...toRecording(row), actions: row.actions, decisions: row.decisions, hit: row.hit_at === null ? null : { atMs: row.hit_at, text: row.hit_text } })) };
}

/** Say who was speaking: in this line, or wherever the same voice label stands. An empty name takes it back. */
export async function nameSpeaker(db: Db, accountId: string, id: string, input: { track: Track; atMs: number; name: string; everywhere: boolean }): Promise<CalResult> {
  const name = plainLine(input.name, 80);
  return db.tx(async (tx) => {
    if (!(await getRecording(tx, accountId, id))) return calRefuse(RECORDING_NOT_FOUND);
    const [line] = await tx.query("select speaker from meeting_lines where recording_id = $1 and track = $2 and at_ms = $3", [id, input.track, input.atMs]);
    if (!line) return calRefuse("That line was not found.");
    await tx.query("update meeting_lines set speaker = $4 where recording_id = $1 and track = $2 and (at_ms = $3 or ($5 and speaker = $6))", [id, input.track, input.atMs, name, input.everywhere, line.speaker]);
    return { ok: true as const };
  });
}

/** The words and the summary go. Decisions and action items belong to the meeting and stay. */
export async function deleteRecording(db: Db, accountId: string, id: string): Promise<CalResult> {
  return (await db.query("delete from meeting_recordings where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length ? { ok: true } : calRefuse(RECORDING_NOT_FOUND);
}
