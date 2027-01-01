import { randomUUID } from "node:crypto";
import { isRealDay, MEETING_LIMITS, plainAddress, plainLine, plainText } from "@app/core";
import { calRefuse, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";
import { ensureMeeting, MEETING_NOT_FOUND } from "./meeting-store";

/** What is written for a meeting: notes, the agenda, decisions and action items. Every id is looked up through the account's own meetings. */

export type MeetingNote = { id: string; meetingId: string; body: string; version: number; author: string; createdAt: Date; updatedAt: Date; deletedAt: Date | null };
export type AgendaItem = { id: string; text: string; minutes: number | null; done: boolean };
/** Where a line came from, when the AI took it from a recording. */
export type FromRecording = { recordingId: string; atMs: number } | null;
export type Decision = { id: string; meetingId: string; text: string; reversedAt: Date | null; createdAt: Date; from: FromRecording };
export type ActionItem = {
  id: string; meetingId: string; text: string;
  /** Null email and empty name: the mailbox's own side. */
  ownerEmail: string | null; ownerName: string; dueOn: string | null; doneAt: Date | null; createdAt: Date; from: FromRecording;
};
export type Writer = { id: string; name: string };

const toNote = (row: any): MeetingNote => ({ id: row.id, meetingId: row.meeting_id, body: row.body, version: row.version, author: row.author, createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at });
const fromOf = (row: any): FromRecording => (row.recording_id && row.at_ms !== null ? { recordingId: row.recording_id, atMs: row.at_ms } : null);
const toDecision = (row: any): Decision => ({ id: row.id, meetingId: row.meeting_id, text: row.text, reversedAt: row.reversed_at, createdAt: row.created_at, from: fromOf(row) });
const toAction = (row: any): ActionItem => ({ id: row.id, meetingId: row.meeting_id, text: row.text, ownerEmail: row.owner_email, ownerName: row.owner_name, dueOn: row.due_day, doneAt: row.done_at, createdAt: row.created_at, from: fromOf(row) });
const ACTION = "select a.*, to_char(a.due_on, 'YYYY-MM-DD') as due_day from meeting_actions a join meetings m on m.id = a.meeting_id where m.mail_account_id = $1";
const NOTE = "select n.* from meeting_notes n join meetings m on m.id = n.meeting_id where m.mail_account_id = $1";
const DECISION = "select d.* from meeting_decisions d join meetings m on m.id = d.meeting_id where m.mail_account_id = $1";

export type MeetingContent = { notes: MeetingNote[]; agenda: AgendaItem[]; decisions: Decision[]; actions: ActionItem[] };
export async function meetingContent(db: Queryable, accountId: string, meetingId: string | null): Promise<MeetingContent> {
  if (!meetingId) return { notes: [], agenda: [], decisions: [], actions: [] };
  const args = [accountId, meetingId];
  const notes = await db.query(`${NOTE} and n.meeting_id = $2 and n.deleted_at is null order by n.created_at, n.id`, args);
  const agenda = await db.query("select i.* from meeting_agenda_items i join meetings m on m.id = i.meeting_id where m.mail_account_id = $1 and i.meeting_id = $2 order by i.position, i.id", args);
  const decisions = await db.query(`${DECISION} and d.meeting_id = $2 order by d.created_at, d.at_ms, d.id`, args);
  const actions = await db.query(`${ACTION} and a.meeting_id = $2 order by a.created_at, a.at_ms, a.id`, args);
  return { notes: notes.map(toNote), agenda: agenda.map((row) => ({ id: row.id, text: row.text, minutes: row.minutes, done: row.done })), decisions: decisions.map(toDecision), actions: actions.map(toAction) };
}

/** Do something to a meeting's row, making the row first if this is the first thing written. */
async function writing<T extends object>(db: Db, accountId: string, ref: string, work: (tx: Queryable, meetingId: string) => Promise<CalResult<T>>): Promise<CalResult<T & { ref: string }>> {
  // A refusal has to undo the row that was made for it.
  const refused: { value: { ok: false; error: string } | null } = { value: null };
  try {
    return await db.tx(async (tx) => {
      const meeting = await ensureMeeting(tx, accountId, ref);
      const result = meeting ? await work(tx, meeting.id!) : calRefuse(MEETING_NOT_FOUND);
      if (!result.ok) { refused.value = result; throw new Error("refused"); }
      return { ...result, ref: meeting!.id! };
    });
  } catch (error) {
    if (refused.value) return refused.value;
    throw error;
  }
}

// ---- notes ----

function noteText(body: string): CalResult<{ text: string }> {
  if (body.length > MEETING_LIMITS.note) return calRefuse(`A note can have up to ${MEETING_LIMITS.note.toLocaleString("en-US")} characters. Split it in two.`);
  const text = plainText(body, MEETING_LIMITS.note);
  return text ? { ok: true, text } : calRefuse("Write something first.");
}
const keepVersion = (tx: Queryable, id: string, version: number, body: string, by: Writer) => tx.query("insert into meeting_note_versions (note_id, version, body, saved_by) values ($1, $2, $3, $4)", [id, version, body, by.name]);

export async function addNote(db: Db, accountId: string, ref: string, body: string, by: Writer): Promise<CalResult<{ id: string; ref: string }>> {
  const text = noteText(body);
  if (!text.ok) return text;
  return writing(db, accountId, ref, async (tx, meetingId) => {
    const id = `note_${randomUUID()}`;
    await tx.query("insert into meeting_notes (id, meeting_id, body, created_by, author) values ($1, $2, $3, $4, $5)", [id, meetingId, text.text, by.id, by.name]);
    await keepVersion(tx, id, 1, text.text, by);
    return { ok: true, id };
  });
}

export const NOTE_CONFLICT = "Someone changed this note after you opened it. Copy your text, load the page again, and put the two together.";
export const NOTE_NOT_FOUND = "That note was not found.";
async function lockNote(tx: Queryable, accountId: string, id: string): Promise<MeetingNote | null> {
  const [row] = await tx.query(`${NOTE} and n.id = $2 for update of n`, [accountId, id]);
  return row ? toNote(row) : null;
}
/** Save over the version that was read. A note changed by someone else in between is not overwritten. */
export async function changeNote(db: Db, accountId: string, id: string, input: { body: string; version: number }, by: Writer): Promise<CalResult<{ version: number }> | { ok: false; error: string; conflict: true }> {
  const text = noteText(input.body);
  if (!text.ok) return text;
  return db.tx(async (tx) => {
    const note = await lockNote(tx, accountId, id);
    if (!note || note.deletedAt) return calRefuse(NOTE_NOT_FOUND);
    if (note.version !== input.version) return { ok: false as const, error: NOTE_CONFLICT, conflict: true as const };
    if (note.body === text.text) return { ok: true as const, version: note.version };
    const version = note.version + 1;
    await tx.query("update meeting_notes set body = $2, version = $3, updated_at = now() where id = $1", [id, text.text, version]);
    await keepVersion(tx, id, version, text.text, by);
    return { ok: true as const, version };
  });
}
/** Out of sight, not gone: it can be brought back from the notes screen. */
export async function setNoteDeleted(db: Db, accountId: string, id: string, deleted: boolean): Promise<CalResult> {
  const rows = await db.query("update meeting_notes n set deleted_at = case when $3 then coalesce(n.deleted_at, now()) end from meetings m where m.id = n.meeting_id and m.mail_account_id = $1 and n.id = $2 returning n.id", [accountId, id, deleted]);
  return rows.length ? { ok: true } : calRefuse(NOTE_NOT_FOUND);
}
export type NoteVersion = { version: number; body: string; savedBy: string; savedAt: Date };
export async function getNote(db: Queryable, accountId: string, id: string): Promise<{ note: MeetingNote; versions: NoteVersion[] } | null> {
  const [row] = await db.query(`${NOTE} and n.id = $2`, [accountId, id]);
  if (!row) return null;
  const versions = await db.query("select * from meeting_note_versions where note_id = $1 order by version desc", [id]);
  return { note: toNote(row), versions: versions.map((one) => ({ version: one.version, body: one.body, savedBy: one.saved_by, savedAt: one.saved_at })) };
}

const contains = (query: string) => `%${query.trim().slice(0, 200).replace(/[\\%_]/g, "\\$&")}%`;
export const NOTE_PAGE = 20;
/** Notes whose text holds the words, or whose meeting has them in its title or people. Newest meeting first. */
export async function searchNotes(db: Queryable, accountId: string, input: { query: string; deleted?: boolean; page?: number }): Promise<{ notes: MeetingNote[]; total: number }> {
  const where = `m.mail_account_id = $1 and (n.deleted_at is not null) = $3 and (n.body ilike $2 or m.title ilike $2 or exists (select 1 from meeting_people p where p.meeting_id = m.id and (p.email ilike $2 or p.name ilike $2)))`;
  const args = [accountId, contains(input.query), input.deleted ?? false];
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from meeting_notes n join meetings m on m.id = n.meeting_id where ${where}`, args);
  const rows = await db.query(`select n.* from meeting_notes n join meetings m on m.id = n.meeting_id where ${where} order by m.starts_at desc, n.created_at desc, n.id limit ${NOTE_PAGE} offset $4`, [...args, (Math.max(1, input.page ?? 1) - 1) * NOTE_PAGE]);
  return { notes: rows.map(toNote), total: count!.n };
}

// ---- agenda ----

export type AgendaInput = { id?: string; text: string; minutes: number | null; done: boolean };
/** Store the whole agenda as it stands on the screen. `seen` are the ids that were there when it was opened. */
export async function saveAgenda(db: Db, accountId: string, ref: string, input: { items: AgendaInput[]; seen: string[] }): Promise<CalResult<{ ref: string }>> {
  if (input.items.length > MEETING_LIMITS.agendaItems) return calRefuse(`An agenda can have up to ${MEETING_LIMITS.agendaItems} points.`);
  const items = input.items.map((item) => ({ ...item, text: plainLine(item.text, MEETING_LIMITS.line) })).filter((item) => item.text);
  if (items.some((item) => item.minutes !== null && !(Number.isInteger(item.minutes) && item.minutes >= 1 && item.minutes <= 480))) return calRefuse("Minutes must be from 1 to 480.");
  return writing(db, accountId, ref, async (tx, meetingId) => {
    const now = (await tx.query<{ id: string }>("select id from meeting_agenda_items where meeting_id = $1 for update", [meetingId])).map((row) => row.id);
    if (now.length !== input.seen.length || now.some((id) => !input.seen.includes(id))) return calRefuse("Someone changed this agenda after you opened it. Load the page again.");
    await tx.query("delete from meeting_agenda_items where meeting_id = $1", [meetingId]);
    const used = new Set<string>();
    for (const [position, item] of items.entries()) {
      const id = item.id && now.includes(item.id) && !used.has(item.id) ? item.id : `agi_${randomUUID()}`;
      used.add(id);
      await tx.query("insert into meeting_agenda_items (id, meeting_id, position, text, minutes, done) values ($1, $2, $3, $4, $5, $6)", [id, meetingId, position, item.text, item.minutes, item.done]);
    }
    return { ok: true };
  });
}

// ---- decisions ----

const MAX_LINES = 200;
const DECISION_NOT_FOUND = "That decision was not found.";
export async function addDecision(db: Db, accountId: string, ref: string, text: string): Promise<CalResult<{ id: string; ref: string }>> {
  const line = plainLine(text, MEETING_LIMITS.line);
  if (!line) return calRefuse("Write what was decided.");
  return writing(db, accountId, ref, async (tx, meetingId) => {
    if ((await tx.query<{ n: number }>("select count(*)::int as n from meeting_decisions where meeting_id = $1", [meetingId]))[0]!.n >= MAX_LINES) return calRefuse("This meeting has too many decisions already.");
    const id = `dec_${randomUUID()}`;
    await tx.query("insert into meeting_decisions (id, meeting_id, text) values ($1, $2, $3)", [id, meetingId, line]);
    return { ok: true, id };
  });
}
export async function changeDecision(db: Db, accountId: string, id: string, patch: { text?: string; reversed?: boolean }): Promise<CalResult> {
  const line = patch.text === undefined ? null : plainLine(patch.text, MEETING_LIMITS.line);
  if (line === "") return calRefuse("Write what was decided.");
  const rows = await db.query(
    `update meeting_decisions d set touched = true, text = coalesce($3, d.text), reversed_at = case when $4::boolean is null then d.reversed_at when $4 then coalesce(d.reversed_at, now()) end
     from meetings m where m.id = d.meeting_id and m.mail_account_id = $1 and d.id = $2 returning d.id`,
    [accountId, id, line, patch.reversed ?? null],
  );
  return rows.length ? { ok: true } : calRefuse(DECISION_NOT_FOUND);
}
export async function removeDecision(db: Db, accountId: string, id: string): Promise<CalResult> {
  const rows = await db.query("delete from meeting_decisions d using meetings m where m.id = d.meeting_id and m.mail_account_id = $1 and d.id = $2 returning d.id", [accountId, id]);
  return rows.length ? { ok: true } : calRefuse(DECISION_NOT_FOUND);
}
export const LINE_PAGE = 50;
export async function listDecisions(db: Queryable, accountId: string, input: { query?: string; page?: number } = {}): Promise<{ decisions: Decision[]; total: number }> {
  const args = [accountId, contains(input.query ?? "")];
  const where = "m.mail_account_id = $1 and (d.text ilike $2 or m.title ilike $2)";
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from meeting_decisions d join meetings m on m.id = d.meeting_id where ${where}`, args);
  const rows = await db.query(`select d.* from meeting_decisions d join meetings m on m.id = d.meeting_id where ${where} order by m.starts_at desc, d.created_at, d.id limit ${LINE_PAGE} offset $3`, [...args, (Math.max(1, input.page ?? 1) - 1) * LINE_PAGE]);
  return { decisions: rows.map(toDecision), total: count!.n };
}

// ---- action items ----

export type ActionInput = { text: string; owner: { kind: "us" } | { kind: "person"; email: string } | { kind: "name"; name: string }; dueOn: string | null };
const ACTION_NOT_FOUND = "That action item was not found.";
async function actionFields(tx: Queryable, meetingId: string, input: ActionInput): Promise<CalResult<{ text: string; email: string | null; name: string }>> {
  const text = plainLine(input.text, MEETING_LIMITS.line);
  if (!text) return calRefuse("Write what has to be done.");
  if (input.dueOn !== null && !isRealDay(input.dueOn)) return calRefuse("That due date is not a date.");
  if (input.owner.kind === "us") return { ok: true, text, email: null, name: "" };
  if (input.owner.kind === "name") {
    const name = plainLine(input.owner.name, 80);
    return name ? { ok: true, text, email: null, name } : calRefuse("Say who will do it.");
  }
  const email = plainAddress(input.owner.email);
  if (!email) return calRefuse("Choose who will do it.");
  const [person] = await tx.query<{ name: string }>("select name from meeting_people where meeting_id = $1 and email = $2", [meetingId, email]);
  return person ? { ok: true, text, email, name: person.name } : calRefuse("That person is not in this meeting. Type their name instead.");
}
export async function addAction(db: Db, accountId: string, ref: string, input: ActionInput): Promise<CalResult<{ id: string; ref: string }>> {
  return writing(db, accountId, ref, async (tx, meetingId) => {
    const ready = await actionFields(tx, meetingId, input);
    if (!ready.ok) return ready;
    if ((await tx.query<{ n: number }>("select count(*)::int as n from meeting_actions where meeting_id = $1", [meetingId]))[0]!.n >= MAX_LINES) return calRefuse("This meeting has too many action items already.");
    const id = `act_${randomUUID()}`;
    await tx.query("insert into meeting_actions (id, meeting_id, text, owner_email, owner_name, due_on) values ($1, $2, $3, $4, $5, $6)", [id, meetingId, ready.text, ready.email, ready.name, input.dueOn]);
    return { ok: true, id };
  });
}
export async function changeAction(db: Db, accountId: string, id: string, patch: { done: boolean } | ActionInput): Promise<CalResult> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select a.meeting_id from meeting_actions a join meetings m on m.id = a.meeting_id where m.mail_account_id = $1 and a.id = $2 for update of a", [accountId, id]);
    if (!row) return calRefuse(ACTION_NOT_FOUND);
    if ("done" in patch) {
      await tx.query("update meeting_actions set touched = true, done_at = case when $2 then coalesce(done_at, now()) end where id = $1", [id, patch.done]);
      return { ok: true as const };
    }
    const ready = await actionFields(tx, row.meeting_id, patch);
    if (!ready.ok) return ready;
    await tx.query("update meeting_actions set touched = true, text = $2, owner_email = $3, owner_name = $4, due_on = $5 where id = $1", [id, ready.text, ready.email, ready.name, patch.dueOn]);
    return { ok: true as const };
  });
}
export async function removeAction(db: Db, accountId: string, id: string): Promise<CalResult> {
  const rows = await db.query("delete from meeting_actions a using meetings m where m.id = a.meeting_id and m.mail_account_id = $1 and a.id = $2 returning a.id", [accountId, id]);
  return rows.length ? { ok: true } : calRefuse(ACTION_NOT_FOUND);
}
export type ActionFilter = { show: "open" | "done"; owner: "all" | "us" | "others"; email?: string; page?: number };
export async function listActions(db: Queryable, accountId: string, input: ActionFilter): Promise<{ actions: ActionItem[]; total: number }> {
  const where = `m.mail_account_id = $1 and (a.done_at is not null) = $2 and ($3 = 'all' or (a.owner_email is null and a.owner_name = '') = ($3 = 'us')) and ($4::text is null or a.owner_email = $4)`;
  const args = [accountId, input.show === "done", input.owner, input.email ?? null];
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from meeting_actions a join meetings m on m.id = a.meeting_id where ${where}`, args);
  const order = input.show === "done" ? "a.done_at desc" : "a.due_on nulls last, a.created_at";
  const rows = await db.query(`select a.*, to_char(a.due_on, 'YYYY-MM-DD') as due_day from meeting_actions a join meetings m on m.id = a.meeting_id where ${where} order by ${order}, a.id limit ${LINE_PAGE} offset $5`, [...args, (Math.max(1, input.page ?? 1) - 1) * LINE_PAGE]);
  return { actions: rows.map(toAction), total: count!.n };
}
/** What was decided, promised and finished in a period, for the weekly review. */
export async function writtenBetween(db: Queryable, accountId: string, from: Date, to: Date): Promise<{ decisions: Decision[]; added: ActionItem[]; finished: ActionItem[] }> {
  const args = [accountId, from, to];
  const decisions = await db.query(`${DECISION} and m.starts_at >= $2 and m.starts_at < $3 order by m.starts_at, d.created_at limit 200`, args);
  const added = await db.query(`${ACTION} and m.starts_at >= $2 and m.starts_at < $3 order by m.starts_at, a.created_at limit 200`, args);
  const finished = await db.query(`${ACTION} and a.done_at >= $2 and a.done_at < $3 order by a.done_at limit 200`, args);
  return { decisions: decisions.map(toDecision), added: added.map(toAction), finished: finished.map(toAction) };
}
