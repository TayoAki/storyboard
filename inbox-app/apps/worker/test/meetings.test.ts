import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  aiSeenTotals,
  addAction, addDecision, addNote, attachMeeting, changeNote, createCalendar, createCalendarEvent, createOwnMeeting, createSandboxStore, deleteCalendar, deleteCalendarEvent, deleteMeeting, eventToInput, getCalendarEvent, getMeeting, getNote,
  latestBrief, listEventPeople, listMeetings, meetingContent, peopleIn, meetingsInReach, requestBrief, requestMeetingFollowUp, saveAgenda, saveMeetingSettings, searchNotes, setNoteDeleted, seriesIn, updateCalendarEvent, listMeetingFollowUps, runUntilEmpty, type Db, type EventInput,
} from "@app/db";
import { eventMeetingRef, findOccurrence } from "@app/core";
import { configureMeetingBriefs } from "../src/features/meetings";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(() => db.close());
beforeEach(async () => { await reset(db); configureMeetingBriefs(null); });

const BY = { id: "user_test", name: "Me" };
const DANA = "dana@acme.example";
const LUIS = "luis@acme.example";
const base: EventInput = { title: "Review", description: "", location: "Room 1", allDay: false, startDay: "2027-03-01", startTime: "10:00", endDay: "2027-03-01", endTime: "11:00", timezone: "UTC", repeat: null, busy: true, people: [DANA] };
async function event(extra: Partial<EventInput> = {}): Promise<string> {
  const made = await createCalendarEvent(db, ACCOUNT, { ...base, ...extra });
  if (!made.ok) throw new Error(made.error);
  return made.id;
}
const at = (day: string, time = "10:00") => `${day}T${time}:00.000Z`;
async function noted(ref: string, text = "Keep this"): Promise<string> {
  const made = await addNote(db, ACCOUNT, ref, text, BY);
  if (!made.ok) throw new Error(made.error);
  return made.ref;
}
const notesOf = async (ref: string) => (await meetingContent(db, ACCOUNT, (await getMeeting(db, ACCOUNT, ref))!.id)).notes.map((note) => note.body);
const window = (from: string, to: string) => listMeetings(db, ACCOUNT, { from: new Date(from), to: new Date(to) });
const WEEKLY = "FREQ=WEEKLY;COUNT=4";

describe("notes on calendar events", () => {
  it("writes nothing until something is written, and then keeps one row per date", async () => {
    const id = await event({ repeat: WEEKLY });
    const list = await window("2027-03-01", "2027-03-31");
    expect(list.map((one) => one.start.toISOString().slice(0, 10))).toEqual(["2027-03-01", "2027-03-08", "2027-03-15", "2027-03-22"]);
    expect(await db.query("select 1 from meetings")).toHaveLength(0);
    const ref = eventMeetingRef(id, at("2027-03-08"));
    expect(list[1]!.ref).toBe(ref);
    const [first, second] = await Promise.all([addNote(db, ACCOUNT, ref, "One", BY), addNote(db, ACCOUNT, ref, "Two", BY)]);
    expect(first.ok && second.ok && first.ref === second.ref).toBe(true);
    const after = await window("2027-03-01", "2027-03-31");
    expect(after.map((one) => one.counts.notes)).toEqual([0, 2, 0, 0]);
    expect(after).toHaveLength(4);
  });
  it("leaves out events with nobody else in them, unless something was written", async () => {
    const id = await event({ people: [OWNER] });
    expect(await window("2027-03-01", "2027-03-02")).toHaveLength(0);
    await noted(id);
    expect(await window("2027-03-01", "2027-03-02")).toMatchObject([{ people: [], counts: { notes: 1 } }]);
  });
  it("a refused write leaves no empty meeting behind", async () => {
    const id = await event();
    expect(await addAction(db, ACCOUNT, id, { text: "x", owner: { kind: "person", email: "nobody@else.example" }, dueOn: null })).toMatchObject({ ok: false });
    expect(await db.query("select 1 from meetings")).toHaveLength(0);
  });
});

describe("when the calendar changes, notes stay", () => {
  it("follows an event to another day", async () => {
    const id = await event();
    const ref = await noted(id);
    await updateCalendarEvent(db, ACCOUNT, id, { ...base, title: "Moved", startDay: "2027-03-05", endDay: "2027-03-05" });
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "live", title: "Moved", start: new Date(at("2027-03-05")) });
    expect(await window("2027-03-01", "2027-03-02")).toHaveLength(0);
    expect(await window("2027-03-05", "2027-03-06")).toHaveLength(1);
  });
  it("keeps notes, people and time when the event is deleted", async () => {
    const id = await event();
    const ref = await noted(id);
    await db.query("update calendar_event_people set name = 'Dana Fox' where event_id = $1", [id]);
    await updateCalendarEvent(db, ACCOUNT, id, { ...base, title: "Later title", startTime: "15:00", endTime: "16:00", people: [DANA, LUIS] });
    await deleteCalendarEvent(db, ACCOUNT, id);
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "gone", event: null, title: "Later title", start: new Date(at("2027-03-01", "15:00")), people: [{ email: DANA, name: "Dana Fox" }, { email: LUIS, name: "" }] });
    expect(await notesOf(ref)).toEqual(["Keep this"]);
    expect(await window("2027-03-01", "2027-03-02")).toHaveLength(1);
    // More can still be written, and the old address answers as not found.
    expect(await addNote(db, ACCOUNT, ref, "More", BY)).toMatchObject({ ok: true, ref });
    expect(await getMeeting(db, ACCOUNT, id)).toBeNull();
  });
  it("one date of a series: changed on its own, then removed", async () => {
    const id = await event({ repeat: WEEKLY });
    const key = at("2027-03-08");
    const ref = await noted(eventMeetingRef(id, key));
    const series = (await getCalendarEvent(db, ACCOUNT, id))!;
    const people = (await listEventPeople(db, [id])).get(id)!;
    const split = await updateCalendarEvent(db, ACCOUNT, id, { ...eventToInput(series, people, findOccurrence(series, key, "UTC")), title: "Just this one", startDay: "2027-03-10", endDay: "2027-03-10" }, key);
    if (!split.ok) throw new Error(split.error);
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "live", title: "Just this one", start: new Date(at("2027-03-10")), seriesRef: id });
    // The changed date opened by its own event id is the same meeting.
    expect(await getMeeting(db, ACCOUNT, split.id)).toMatchObject({ ref });
    await deleteCalendarEvent(db, ACCOUNT, split.id);
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "gone", title: "Just this one", start: new Date(at("2027-03-10")), seriesRef: id });
    expect(await notesOf(ref)).toEqual(["Keep this"]);
    expect((await window("2027-03-01", "2027-03-31")).map((one) => one.start.toISOString().slice(0, 10))).toEqual(["2027-03-01", "2027-03-10", "2027-03-15", "2027-03-22"]);
  });
  it("this date and all after it are deleted", async () => {
    const id = await event({ repeat: WEEKLY });
    const early = await noted(eventMeetingRef(id, at("2027-03-01")), "Early");
    const late = await noted(eventMeetingRef(id, at("2027-03-22")), "Late");
    await deleteCalendarEvent(db, ACCOUNT, id, "following", at("2027-03-15"));
    expect((await getMeeting(db, ACCOUNT, early))!.state).toBe("live");
    expect(await getMeeting(db, ACCOUNT, late)).toMatchObject({ state: "gone", start: new Date(at("2027-03-22")) });
    expect(await notesOf(late)).toEqual(["Late"]);
  });
  it("the whole series moves to another time: notes follow by day, and settle on the new date when next written to", async () => {
    const id = await event({ repeat: WEEKLY });
    const ref = await noted(eventMeetingRef(id, at("2027-03-08")));
    await updateCalendarEvent(db, ACCOUNT, id, { ...base, repeat: WEEKLY, startTime: "14:00", endTime: "15:00" });
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "moved", start: new Date(at("2027-03-08", "14:00")) });
    expect(await getMeeting(db, ACCOUNT, eventMeetingRef(id, at("2027-03-08", "14:00")))).toMatchObject({ ref });
    expect(await window("2027-03-01", "2027-03-31")).toHaveLength(4);
    await noted(ref, "Second");
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "live", counts: { notes: 2 } });
  });
  it("the whole series moves to another weekday: notes stay on the old day, marked as gone, and can be put with another meeting", async () => {
    const id = await event({ repeat: WEEKLY });
    const ref = await noted(eventMeetingRef(id, at("2027-03-08")));
    await addDecision(db, ACCOUNT, ref, "Go ahead");
    await updateCalendarEvent(db, ACCOUNT, id, { ...base, repeat: WEEKLY, startDay: "2027-03-02", endDay: "2027-03-02" });
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "gone", start: new Date(at("2027-03-08")) });
    const target = eventMeetingRef(id, at("2027-03-09"));
    const moved = await attachMeeting(db, ACCOUNT, ref, target);
    expect(moved.ok).toBe(true);
    expect(await getMeeting(db, ACCOUNT, ref)).toBeNull();
    expect(await getMeeting(db, ACCOUNT, target)).toMatchObject({ state: "live", counts: { notes: 1, decisions: 1 } });
  });
  it("turning a single event into a series and back keeps the notes on their day", async () => {
    const id = await event();
    const ref = await noted(id);
    await updateCalendarEvent(db, ACCOUNT, id, { ...base, repeat: WEEKLY });
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "moved", seriesRef: id });
    await noted(ref, "Second");
    await updateCalendarEvent(db, ACCOUNT, id, base);
    expect(await getMeeting(db, ACCOUNT, ref)).toMatchObject({ state: "moved", counts: { notes: 2 } });
  });
  it("survives a deleted calendar with a series and a changed date, and follows the account when that is deleted", async () => {
    const calendar = await createCalendar(db, ACCOUNT, { name: "Team", color: 2, countsBusy: true });
    if (!calendar.ok) throw new Error();
    const id = await event({ calendarId: calendar.id, repeat: WEEKLY });
    const a = await noted(eventMeetingRef(id, at("2027-03-01")), "A");
    const b = await noted(eventMeetingRef(id, at("2027-03-08")), "B");
    await updateCalendarEvent(db, ACCOUNT, id, { ...base, calendarId: calendar.id, title: "Other", startDay: "2027-03-09", endDay: "2027-03-09" }, at("2027-03-08"));
    expect(await deleteCalendar(db, ACCOUNT, calendar.id)).toEqual({ ok: true });
    expect(await getMeeting(db, ACCOUNT, a)).toMatchObject({ state: "gone", title: "Review", seriesRef: id, people: [{ email: DANA }] });
    expect(await getMeeting(db, ACCOUNT, b)).toMatchObject({ state: "gone", start: new Date(at("2027-03-09")), people: [{ email: DANA }] });
    expect([...(await notesOf(a)), ...(await notesOf(b))]).toEqual(["A", "B"]);
    await event();
    await noted(await event());
    await db.query("delete from mail_accounts where id = $1", [ACCOUNT]);
    expect(await db.query("select 1 from meetings")).toHaveLength(0);
  });
});

describe("notes and lists", () => {
  it("never overwrites a colleague's change, and keeps every version", async () => {
    const made = await addNote(db, ACCOUNT, await event(), "First", BY);
    if (!made.ok) throw new Error();
    expect(await changeNote(db, ACCOUNT, made.id, { body: "Second", version: 1 }, BY)).toEqual({ ok: true, version: 2 });
    expect(await changeNote(db, ACCOUNT, made.id, { body: "Mine", version: 1 }, BY)).toMatchObject({ ok: false, conflict: true });
    expect((await getNote(db, ACCOUNT, made.id))!.versions.map((one) => one.body)).toEqual(["Second", "First"]);
    await setNoteDeleted(db, ACCOUNT, made.id, true);
    expect((await searchNotes(db, ACCOUNT, { query: "second" })).total).toBe(0);
    expect((await searchNotes(db, ACCOUNT, { query: "second", deleted: true })).total).toBe(1);
    await setNoteDeleted(db, ACCOUNT, made.id, false);
    expect((await searchNotes(db, ACCOUNT, { query: "dana@" })).total).toBe(1);
    expect((await searchNotes(db, ACCOUNT, { query: "100%" })).total).toBe(0);
  });
  it("refuses an agenda that changed underneath", async () => {
    const id = await event();
    const item = { text: "A", minutes: 5, done: false };
    expect(await saveAgenda(db, ACCOUNT, id, { items: [item], seen: [] })).toMatchObject({ ok: true });
    expect(await saveAgenda(db, ACCOUNT, id, { items: [], seen: [] })).toMatchObject({ ok: false });
  });
  it("gathers by person and by series", async () => {
    await event({ startDay: "2026-01-05", endDay: "2026-01-05", repeat: "FREQ=WEEKLY;COUNT=2" });
    await event({ startDay: "2026-02-05", endDay: "2026-02-05", people: [LUIS] });
    const now = new Date("2026-01-08T00:00:00Z");
    const all = await meetingsInReach(db, ACCOUNT, now);
    expect(peopleIn(all, now).map((one) => [one.email, one.past, one.coming])).toEqual([[DANA, 1, 1], [LUIS, 0, 1]]);
    expect(seriesIn(all, now)).toMatchObject([{ title: "Review", past: 1, deleted: false }]);
  });
  it("a hand-made meeting can be deleted, one in the calendar cannot", async () => {
    const own = await createOwnMeeting(db, ACCOUNT, { title: "Call", day: "2027-03-01", startTime: "09:00", endTime: "09:30", location: "", people: ["Dana@Acme.example"] });
    if (!own.ok) throw new Error();
    expect(await getMeeting(db, ACCOUNT, own.id)).toMatchObject({ origin: "own", state: "live", people: [{ email: DANA }] });
    expect(await deleteMeeting(db, ACCOUNT, await noted(await event()))).toMatchObject({ ok: false });
    expect(await deleteMeeting(db, ACCOUNT, own.id)).toEqual({ ok: true });
  });
});

describe("preparing a meeting", () => {
  const day = 86_400_000;
  let count = 0;
  const mail = async (from: string, to: string, body: string, extra: { days?: number; cc?: string[]; kind?: "sent" | "inbound"; threadId?: string } = {}) => {
    const id = `m_${++count}`;
    await createSandboxStore(db, ACCOUNT).insert({
      id, threadId: extra.threadId ?? `t_${id}`, kind: extra.kind ?? (from === OWNER ? "sent" : "inbound"), fromName: from === DANA ? "Dana Fox" : null, fromEmail: from, toEmail: to, cc: extra.cc, subject: "Hello", body, labels: [], archived: false, isRead: true, starred: false, authPass: true,
      createdAt: new Date(Date.now() - (extra.days ?? 1) * day),
    });
    return id;
  };
  const seen: string[] = [];
  const model = (statements: unknown[]) => configureMeetingBriefs({
    baseUrl: "http://model.test", apiKey: "test", classifyModel: "small", draftModel: "big",
    fetchImpl: (async (_url: unknown, init: { body: string }) => { seen.push(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ statements }) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } })); }) as unknown as typeof fetch,
  });
  const soon = () => new Date(Date.now() + 2 * day).toISOString().slice(0, 10);
  async function prepare(people = [DANA]) {
    const id = await event({ startDay: soon(), endDay: soon(), people });
    const asked = await requestBrief(db, ACCOUNT, id, "user_test");
    if (!asked.ok) throw new Error(asked.error);
    await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
    return { ref: asked.ref, brief: (await latestBrief(db, ACCOUNT, asked.ref))! };
  }
  beforeEach(() => { seen.length = 0; });

  it("shows only what is in the mail with these people, and counts what could not be shown to be true", async () => {
    const first = await mail(DANA, OWNER, "Can you bring the samples?");
    await mail("rival@other.example", OWNER, `SECRET-ONE about ${DANA}`, { cc: [DANA] });
    await mail(OWNER, "rival@other.example", `SECRET-TWO about ${DANA}`);
    await mail(OWNER, OWNER, "SECRET-THREE I agree to 50% off", { kind: "inbound", cc: [DANA] });
    model([{ email: "E1", kind: "question", quote: "Can you bring the samples", says: "whether you can bring the samples" }, { email: "E1", kind: "promise", quote: "You promised 50% off", says: "you promised 50% off" }]);
    const { brief } = await prepare();
    expect(brief).toMatchObject({ status: "done", unproven: 1, coverage: { emails: 1 }, items: [{ messageId: first, group: "they_asked", writer: "Dana Fox" }] });
    expect(brief.lastSaid[0]).toMatchObject({ theirs: { excerpt: "Can you bring the samples?" }, yours: null });
    expect(seen).toHaveLength(1);
    expect(seen.join()).not.toMatch(/SECRET/);
    expect(await db.query("select tokens_in, tokens_out from meeting_briefs")).toMatchObject([{ tokens_in: 100, tokens_out: 20 }]);
    // The page "What the AI has seen" counts it.
    expect(await aiSeenTotals(db, ACCOUNT)).toMatchObject([{ use: "meetings", calls: 1, tokensIn: 100, tokensOut: 20 }]);
  });
  it("calls no model when there is no mail, when the person is left out, or when the budget is used up", async () => {
    model([]);
    const none = await prepare();
    expect(none.brief).toMatchObject({ status: "done", items: [], coverage: { emails: 0 } });
    await mail(DANA, OWNER, "Hello there, see you");
    await saveMeetingSettings(db, ACCOUNT, { monthsBack: 12, skipPeople: ["@acme.example"] });
    expect((await prepare()).brief.coverage).toMatchObject({ emails: 0, skipped: [DANA] });
    await saveMeetingSettings(db, ACCOUNT, { monthsBack: 12, skipPeople: [] });
    await db.query("insert into account_settings (mail_account_id, daily_token_budget) values ($1, 1000) on conflict (mail_account_id) do update set daily_token_budget = 1000", [ACCOUNT]);
    await db.query("update meeting_briefs set tokens_in = 5000");
    const { brief } = await prepare();
    expect(brief.aiSkipped).toMatch(/budget/);
    expect(brief.lastSaid[0]!.theirs!.excerpt).toBe("Hello there, see you");
    expect(seen).toHaveLength(0);
  });
  it("still shows the last emails when the model answers with rubbish, and does not run twice at once", async () => {
    await mail(DANA, OWNER, "See you on Monday then");
    configureMeetingBriefs({ baseUrl: "http://model.test", apiKey: "test", classifyModel: "small", draftModel: "big", fetchImpl: (async () => new Response("no", { status: 500 })) as unknown as typeof fetch });
    const { ref, brief } = await prepare();
    expect(brief).toMatchObject({ status: "done", items: [] });
    expect(brief.aiSkipped).toMatch(/last emails/);
    const [one, two] = [await requestBrief(db, ACCOUNT, ref, null), await requestBrief(db, ACCOUNT, ref, null)];
    expect(one.ok && two.ok && one.id === two.id).toBe(true);
  });
  it("does not use mail that came after a past meeting", async () => {
    await mail(DANA, OWNER, "Before the meeting", { days: 5 });
    await mail(DANA, OWNER, "After the meeting", { days: 1 });
    model([]);
    const then = new Date(Date.now() - 3 * day).toISOString().slice(0, 10);
    const asked = await requestBrief(db, ACCOUNT, await event({ startDay: then, endDay: then }), null);
    if (!asked.ok) throw new Error();
    await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
    expect((await latestBrief(db, ACCOUNT, asked.ref))!.lastSaid[0]!.theirs!.excerpt).toBe("Before the meeting");
  });
  it("saves a follow-up as a draft to the chosen people and sends nothing", async () => {
    const id = await event({ people: [DANA, LUIS] });
    const asked = await requestMeetingFollowUp(db, ACCOUNT, id, { to: [DANA], cc: [], subject: "After our meeting", body: "We decided A." });
    if (!asked.ok) throw new Error(asked.error);
    await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
    expect(await listMeetingFollowUps(db, ACCOUNT, asked.ref)).toMatchObject([{ recipients: [DANA], draft: { status: "done" } }]);
    expect(await db.query("select kind, to_email, body from sandbox_messages")).toMatchObject([{ kind: "draft", to_email: DANA, body: "We decided A." }]);
  });
});
