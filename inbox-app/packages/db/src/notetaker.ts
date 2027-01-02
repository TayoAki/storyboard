import { randomUUID } from "node:crypto";
import { lengthLabel, notetakerCanJoin, notetakerHours, notetakerReady, OPEN_VISITS, type Line, type Visit, type VisitState, type WantedCall } from "@app/core";
import { mailboxHas } from "./billing/limits";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { comingCalls, getRecordSettings, type ComingCall, type RecordSettings } from "./recording-notes";
import { queueNotes } from "./recordings";

/** Where the notetaker is booked, and what became of it. Only the worker talks to the service that runs it. */

export const NOTETAKER_JOBS = { tick: "notetaker-tick", leave: "notetaker-leave" } as const;
const SLOT = 5 * 60_000;
const open = OPEN_VISITS as string[];

/** Look at the calls of a mailbox every five minutes, and every minute while something goes on. One job for each moment, however often this is called. */
export async function ensureNotetaker(db: Queryable, accountId: string, soon = false, now = new Date()): Promise<void> {
  const [need] = await db.query("select 1 where exists (select 1 from meeting_settings where mail_account_id = $1 and record_bot) or exists (select 1 from notetaker_visits where mail_account_id = $1 and state = any($2))", [accountId, open]);
  if (!need) return;
  for (const every of soon ? [SLOT, 60_000] : [SLOT]) {
    const at = (Math.floor(now.getTime() / every) + 1) * every;
    await enqueue(db, { type: NOTETAKER_JOBS.tick, key: `${NOTETAKER_JOBS.tick}:${accountId}:${at}`, payload: { accountId }, runAt: new Date(at) });
  }
}
/** A person changed something it should follow at once. */
export const wakeNotetaker = (db: Queryable, accountId: string) => enqueue(db, { type: NOTETAKER_JOBS.tick, key: `${NOTETAKER_JOBS.tick}:${accountId}:${randomUUID()}`, payload: { accountId } });

export type NotetakerVisit = Visit & { botId: string | null; transcriptId: string | null; why: string | null; tries: number; recordingId: string | null; changedAt: Date };
const toVisit = (row: any): NotetakerVisit => ({
  id: row.id, meetingId: row.meeting_id, state: row.state, link: row.link, startsAt: row.starts_at, joinAt: row.join_at, botId: row.bot_id, transcriptId: row.transcript_id, why: row.why, tries: row.tries, recordingId: row.recording_id, changedAt: row.changed_at,
});
/** Those that are not over, and those of the last days. */
export async function recentVisits(db: Queryable, accountId: string): Promise<NotetakerVisit[]> {
  return (await db.query("select * from notetaker_visits where mail_account_id = $1 and (state = any($2) or changed_at > now() - interval '3 days') order by created_at desc, id", [accountId, open])).map(toVisit);
}

export type NotetakerUse = { /** Set up on this server. */ ready: boolean; /** In the company's plan. */ inPlan: boolean; seconds: number; hours: number; full: boolean };
export async function notetakerUse(db: Queryable, accountId: string, env: Record<string, string | undefined> = process.env): Promise<NotetakerUse> {
  const [[row], inPlan] = await Promise.all([
    db.query<{ seconds: number }>("select coalesce(sum(seconds), 0)::int as seconds from notetaker_visits where mail_account_id = $1 and starts_at >= date_trunc('month', now())", [accountId]),
    mailboxHas(db, accountId, "recorder").then(async (can) => can && (await mailboxHas(db, accountId, "notetaker"))),
  ]);
  const hours = notetakerHours(env);
  return { ready: notetakerReady(env), inPlan, seconds: row!.seconds, hours, full: row!.seconds >= hours * 3_600 };
}
/** Why it goes nowhere although it is switched on. */
export const notetakerProblem = (use: NotetakerUse): string | null =>
  !use.ready ? "The notetaker is not set up on this server." : !use.inPlan ? "Your plan does not include the notetaker." : use.full ? `The notetaker has listened for ${lengthLabel(use.seconds)} this month, which is all there is. It starts again next month. Until then, press “Record”.` : null;

export type CallWithVisit = ComingCall & { /** The notetaker goes there, or has been. */ joins: boolean; visit: NotetakerVisit | null };
export type Calls = { settings: RecordSettings; use: NotetakerUse; calls: CallWithVisit[]; /** Visits of the last day to calls that are over. */ past: (NotetakerVisit & { title: string })[] };
/** The calls of the next two days, and who records each. */
export async function callsWithVisits(db: Queryable, accountId: string, now = new Date()): Promise<Calls> {
  const [settings, use, coming, visits] = await Promise.all([getRecordSettings(db, accountId), notetakerUse(db, accountId), comingCalls(db, accountId, now), recentVisits(db, accountId)]);
  const going = settings.bot && notetakerProblem(use) === null;
  const calls = coming.map((call) => {
    const visit = visits.find((one) => one.meetingId === call.meeting.id && one.state !== "cancelled" && Math.abs(one.startsAt.getTime() - call.meeting.start.getTime()) < 60_000) ?? null;
    return { ...call, visit, joins: visit ? visit.state !== "missed" && call.offered : going && call.offered && notetakerCanJoin(call.link) };
  });
  const shown = new Set(calls.flatMap((one) => (one.visit ? [one.visit.id] : [])));
  const over = visits.filter((one) => !shown.has(one.id) && ["joining", "waiting", "in_call", "ended", "missed"].includes(one.state) && one.changedAt.getTime() > now.getTime() - 86_400_000);
  const titles = new Map((await db.query<{ id: string; title: string }>("select id, title from meetings where mail_account_id = $1 and id = any($2)", [accountId, over.map((one) => one.meetingId)])).map((one) => [one.id, one.title]));
  return { settings, use, calls, past: over.map((one) => ({ ...one, title: titles.get(one.meetingId) ?? "A call" })) };
}

// ---- for the worker ----

/** Everything `planVisits` needs to know about a mailbox. */
export async function visitFacts(db: Queryable, accountId: string, now = new Date()): Promise<{ wanted: WantedCall[]; visits: NotetakerVisit[]; refused: Set<string>; off: boolean; full: boolean; by: { id: string | null; name: string } }> {
  const [settings, use, coming, visits, [by]] = await Promise.all([
    getRecordSettings(db, accountId), notetakerUse(db, accountId), comingCalls(db, accountId, now), recentVisits(db, accountId),
    db.query<{ id: string; name: string }>("select u.id, coalesce(u.name, '') as name from meeting_settings s join users u on u.id = s.record_bot_by where s.mail_account_id = $1", [accountId]),
  ]);
  const refused = await db.query<{ id: string }>("select id from meetings where mail_account_id = $1 and record = false and id = any($2)", [accountId, visits.map((one) => one.meetingId)]);
  return {
    wanted: coming.flatMap(({ meeting, link, offered }) => (offered && link && notetakerCanJoin(link) ? [{ ref: meeting.ref, meetingId: meeting.id, link: link.url, start: meeting.start, end: meeting.end }] : [])),
    visits, refused: new Set(refused.map((one) => one.id)), off: !settings.bot || !use.ready || !use.inPlan, full: use.full, by: by ?? { id: null, name: "" },
  };
}
/** Written down before the service is asked, so that an answer that gets lost does not send a second one. Null: one is on its way already. */
export async function openVisit(db: Queryable, accountId: string, input: { meetingId: string; link: string; startsAt: Date; joinAt: Date }): Promise<NotetakerVisit | null> {
  const [row] = await db.query(
    `insert into notetaker_visits (id, mail_account_id, meeting_id, link, starts_at, join_at) values ($1, $2, $3, $4, $5, $6)
     on conflict (meeting_id) where state in ('booking', 'booked', 'joining', 'waiting', 'in_call', 'ended') do nothing returning *`, [`vis_${randomUUID()}`, accountId, input.meetingId, input.link, input.startsAt, input.joinAt]);
  return row ? toVisit(row) : null;
}
export type VisitChange = { state?: VisitState; botId?: string; transcriptId?: string; why?: string | null; link?: string; startsAt?: Date; joinAt?: Date; tried?: boolean; seconds?: number };
export async function changeVisit(db: Queryable, id: string, change: VisitChange): Promise<void> {
  const over = change.state !== undefined && !open.includes(change.state);
  await db.query(
    `update notetaker_visits set state = coalesce($2, state), bot_id = coalesce($3, bot_id), transcript_id = coalesce($4, transcript_id), why = coalesce($5, why), link = case when $6 then '' else coalesce($7, link) end,
       starts_at = coalesce($8, starts_at), join_at = coalesce($9, join_at), tries = case when $10 then tries + 1 else tries end, seconds = coalesce($11, seconds),
       changed_at = case when $2::text is distinct from state and $2::text is not null then now() else changed_at end where id = $1`,
    [id, change.state ?? null, change.botId ?? null, change.transcriptId ?? null, change.why ?? null, over, change.link ?? null, change.startsAt ?? null, change.joinAt ?? null, change.tried ?? false, change.seconds ?? null]);
}
/** What was said becomes a recording, and the notes are written like those of any other. */
export async function handOverVisit(db: Db, accountId: string, visit: NotetakerVisit, input: { lines: readonly Line[]; startedAt: Date; seconds: number; userId: string | null }): Promise<string | null> {
  return db.tx(async (tx) => {
    const [mine] = await tx.query("select 1 from notetaker_visits where id = $1 and state = 'ended' for update", [visit.id]);
    if (!mine) return null;
    const id = `rec_${randomUUID()}`;
    await tx.query(
      "insert into meeting_recordings (id, mail_account_id, meeting_id, source, started_by, started_at, heard_at, ended_at, seconds) values ($1, $2, $3, 'bot', $4, $5, now(), $6, $7)",
      [id, accountId, visit.meetingId, input.userId, input.startedAt, new Date(input.startedAt.getTime() + input.seconds * 1_000), input.seconds]);
    await tx.query(
      `insert into meeting_lines (recording_id, track, at_ms, long_ms, text, speaker)
       select $1, l.track, l.at_ms, l.long_ms, l.text, l.speaker from jsonb_to_recordset($2::jsonb) as l(track text, at_ms int, long_ms int, text text, speaker text) on conflict do nothing`,
      [id, JSON.stringify(input.lines.map((line) => ({ track: line.track, at_ms: line.atMs, long_ms: line.longMs, text: line.text.replaceAll("\u0000", ""), speaker: line.speaker.replaceAll("\u0000", "") })))]);
    await changeVisit(tx, visit.id, { state: "done", seconds: input.seconds });
    await tx.query("update notetaker_visits set recording_id = $2 where id = $1", [visit.id, id]);
    await queueNotes(tx, accountId, id);
    return id;
  });
}
