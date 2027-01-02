import { randomUUID } from "node:crypto";
import { addDays, callLink, offersRecording, startOfDay, wallParts, type CheckedNotes, type RecordCalls } from "@app/core";
import { listEventPeople } from "./calendar-events";
import { calRefuse, getCalendarSettings, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";
import { ensureMeeting, listMeetings, MEETING_NOT_FOUND, type Meeting } from "./meeting-store";

/** The notes the worker writes from a recording, the settings for it, and the calls coming up. */

// ---- for the worker ----

export async function startNotes(db: Queryable, id: string): Promise<{ id: string; accountId: string } | null> {
  const [row] = await db.query("update meeting_recordings set status = 'working' where id = $1 and status in ('queued', 'working') returning id, mail_account_id", [id]);
  return row ? { id: row.id, accountId: row.mail_account_id } : null;
}
export type NotesResult = { notes: CheckedNotes | null; aiSkipped: string | null; model: string | null; tokensIn: number; tokensOut: number };
/** Store the notes. Lines from an earlier round go, unless a person ticked or changed them; those are not added a second time. */
export async function finishNotes(db: Db, id: string, result: NotesResult): Promise<boolean> {
  return db.tx(async (tx) => {
    const notes = result.notes;
    const [row] = await tx.query(
      `update meeting_recordings set status = 'done', error = null, overview = case when $2 then $3 else overview end, questions = case when $2 then $4::jsonb else questions end, unproven = case when $2 then $5 else unproven end,
         ai_skipped = $6, model = coalesce($7, model), tokens_in = tokens_in + $8, tokens_out = tokens_out + $9 where id = $1 and status = 'working' returning meeting_id`,
      [id, notes !== null, notes?.overview ?? "", JSON.stringify(notes?.questions ?? []), notes?.unproven ?? 0, result.aiSkipped, result.model, result.tokensIn, result.tokensOut],
    );
    if (!row) return false;
    if (!notes) return true;
    for (const table of ["meeting_decisions", "meeting_actions"]) await tx.query(`delete from ${table} where recording_id = $1 and not touched`, [id]);
    const kept = async (table: string) => new Set((await tx.query<{ at_ms: number }>(`select at_ms from ${table} where recording_id = $1`, [id])).map((one) => one.at_ms));
    const [oldDecisions, oldActions] = [await kept("meeting_decisions"), await kept("meeting_actions")];
    for (const one of notes.decisions) if (!oldDecisions.has(one.atMs)) await tx.query("insert into meeting_decisions (id, meeting_id, text, recording_id, at_ms) values ($1, $2, $3, $4, $5)", [`dec_${randomUUID()}`, row.meeting_id, one.text, id, one.atMs]);
    const names = new Map((await tx.query<{ email: string; name: string }>("select email, name from meeting_people where meeting_id = $1", [row.meeting_id])).map((one) => [one.email, one.name]));
    for (const one of notes.actions) {
      if (oldActions.has(one.atMs)) continue;
      const email = one.owner && names.has(one.owner) ? one.owner : null;
      const name = one.owner === "me" ? "" : email ? names.get(email)! : (one.owner ?? "Not clear who");
      await tx.query("insert into meeting_actions (id, meeting_id, text, owner_email, owner_name, due_on, recording_id, at_ms) values ($1, $2, $3, $4, $5, $6, $7, $8)", [`act_${randomUUID()}`, row.meeting_id, one.text, email, name, one.dueOn, id, one.atMs]);
    }
    return true;
  });
}
export async function failNotes(db: Queryable, id: string, error: string): Promise<void> {
  await db.query("update meeting_recordings set status = 'failed', error = $2 where id = $1 and status in ('queued', 'working')", [id, error.slice(0, 500)]);
}
/** True for the one caller that may do it. Claimed before it is done, so a job that runs twice does not send twice. */
export async function claimOnce(db: Queryable, id: string, what: "emailed_at" | "drafted_at"): Promise<boolean> {
  return (await db.query(`update meeting_recordings set ${what} = now() where id = $1 and ${what} is null returning id`, [id])).length > 0;
}

export type MeetingMemory = { title: string; day: Date; overview: string; decisions: string[]; actions: string[] };
/** Notes of meetings of the last 30 days that every one of these people was in. */
export async function memoryOf(db: Queryable, accountId: string, people: readonly string[]): Promise<MeetingMemory[]> {
  const wanted = [...new Set(people.map((one) => one.toLowerCase()))];
  if (!wanted.length) return [];
  const rows = await db.query(
    `select m.title, r.started_at, r.overview,
       coalesce((select json_agg(d.text order by d.at_ms) from meeting_decisions d where d.recording_id = r.id and d.reversed_at is null), '[]') as decisions,
       coalesce((select json_agg(case when a.owner_email is null and a.owner_name = '' then a.text else coalesce(nullif(a.owner_name, ''), a.owner_email) || ': ' || a.text end order by a.at_ms) from meeting_actions a where a.recording_id = r.id and a.done_at is null), '[]') as actions
     from meeting_recordings r join meetings m on m.id = r.meeting_id
     where r.mail_account_id = $1 and r.status = 'done' and r.overview <> '' and r.started_at > now() - interval '30 days'
       and (select count(*) from meeting_people p where p.meeting_id = m.id and lower(p.email) = any($2)) = $3
     order by r.started_at desc limit 2`, [accountId, wanted, wanted.length]);
  return rows.map((row) => ({ title: row.title, day: row.started_at, overview: row.overview, decisions: row.decisions, actions: row.actions }));
}

// ---- settings ----

export type RecordSettings = { /** Null: nobody has set it up. */ calls: RecordCalls | null; /** The notetaker joins them by itself. Otherwise a person is reminded and presses a button. */ bot: boolean; notes: boolean; email: boolean; draft: boolean };
export async function getRecordSettings(db: Queryable, accountId: string): Promise<RecordSettings> {
  const [row] = await db.query("select record_calls, record_bot, record_notes, record_email, record_draft from meeting_settings where mail_account_id = $1", [accountId]);
  return { calls: row?.record_calls ?? null, bot: row?.record_bot ?? false, notes: row?.record_notes ?? true, email: row?.record_email ?? false, draft: row?.record_draft ?? true };
}
export async function saveRecordSettings(db: Queryable, accountId: string, input: RecordSettings, userId: string | null = null): Promise<CalResult> {
  const bot = input.bot && input.calls !== null;
  await db.query(
    `insert into meeting_settings (mail_account_id, record_calls, record_notes, record_email, record_draft, record_bot, record_bot_by) values ($1, $2, $3, $4, $5, $6, case when $6 then $7 end)
     on conflict (mail_account_id) do update set record_calls = excluded.record_calls, record_notes = excluded.record_notes, record_email = excluded.record_email, record_draft = excluded.record_draft,
       record_bot_by = case when excluded.record_bot and meeting_settings.record_bot then coalesce(meeting_settings.record_bot_by, excluded.record_bot_by) else excluded.record_bot_by end, record_bot = excluded.record_bot, updated_at = now()`,
    [accountId, input.calls, input.notes, input.email, input.draft, bot, userId]);
  return { ok: true };
}
export async function chooseRecording(db: Db, accountId: string, ref: string, record: boolean): Promise<CalResult<{ ref: string }>> {
  return db.tx(async (tx) => {
    const meeting = await ensureMeeting(tx, accountId, ref);
    if (!meeting) return calRefuse(MEETING_NOT_FOUND);
    await tx.query("update meetings set record = $2 where id = $1", [meeting.id, record]);
    return { ok: true as const, ref: meeting.id! };
  });
}

export type ComingCall = { meeting: Meeting; link: { url: string; name: string } | null; offered: boolean };
/** Meetings of the next two days, with their video link and whether the app offers to record them. */
export async function comingCalls(db: Queryable, accountId: string, now = new Date()): Promise<ComingCall[]> {
  const [{ calls }, { timezone }] = await Promise.all([getRecordSettings(db, accountId), getCalendarSettings(db, accountId)]);
  const today = wallParts(now, timezone).day;
  const until = new Date(now.getTime() + 48 * 3_600_000);
  const meetings = (await listMeetings(db, accountId, { from: startOfDay(today, timezone), to: startOfDay(addDays(today, 3), timezone) })).filter((one) => !one.allDay && one.state !== "gone" && one.end > now && one.start < until);
  const people = await listEventPeople(db, meetings.flatMap((one) => (one.event ? [one.event.id] : [])));
  const owner = (await db.query<{ email: string }>("select lower(email) as email from mail_accounts where id = $1", [accountId]))[0]?.email ?? "";
  return meetings.map((meeting) => {
    const link = callLink(meeting.location, meeting.event?.description);
    const organised = !(meeting.event ? people.get(meeting.event.id) ?? [] : []).some((person) => person.organizer && person.email.toLowerCase() !== owner);
    return { meeting, link, offered: offersRecording({ record: meeting.record, link: link !== null, people: meeting.people, organised }, calls, owner) };
  });
}
