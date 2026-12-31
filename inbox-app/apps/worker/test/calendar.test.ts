import { wallParts } from "@app/core";
import {
  addCalendarSamples, calendarBusyTimes, connectSandboxCalendar, createCalendar, createCalendarEvent, deleteAccountData, deleteCalendar, deleteCalendarEvent, exportAccountData, exportIcs, getCalendarEvent, importIcs, listCalendarConnections, listCalendarImports,
  listCalendars, listOccurrences, removeCalendarConnection, requestCalendarSync, runUntilEmpty, saveCalendarCode, searchCalendarEvents, setDayHours, undoCalendarImport, updateAccountSettings, updateCalendar, updateCalendarEvent, updateCalendarSettings,
  type Db, type EventInput,
} from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { syncCalendars } from "../src/features/calendar";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const ZONE = "Europe/Madrid";
const event = (over: Partial<EventInput> = {}): EventInput => ({
  title: "Planning", description: "", location: "", allDay: false, startDay: "2026-03-26", startTime: "09:00", endDay: "2026-03-26", endTime: "10:00", timezone: ZONE, repeat: null, busy: true, people: [], ...over,
});
const add = async (over: Partial<EventInput> = {}) => { const made = await createCalendarEvent(db, ACCOUNT, event(over)); if (!made.ok) throw new Error(made.error); return made.id; };
const at = async (from: string, to: string, zone = ZONE, extra: object = {}) =>
  (await listOccurrences(db, ACCOUNT, { from: new Date(`${from}T00:00:00Z`), to: new Date(`${to}T00:00:00Z`), zone, ...extra })).map((one) => { const wall = wallParts(one.start, zone); return `${one.event.title} ${wall.day} ${wall.time}`; });
const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });

describe("events", () => {
  it("keeps a weekly event at its hour across a clock change, and finds it from any week", async () => {
    await add({ repeat: "FREQ=WEEKLY", people: [" Dana@Acme.test "] });
    expect(await at("2026-03-23", "2026-04-06")).toEqual(["Planning 2026-03-26 09:00", "Planning 2026-04-02 09:00"]);
    expect(await at("2026-10-19", "2026-11-02")).toEqual(["Planning 2026-10-22 09:00", "Planning 2026-10-29 09:00"]);
    expect(await at("2031-01-01", "2031-01-09")).toHaveLength(1);
    expect(await db.query("select email from calendar_event_people")).toEqual([{ email: "dana@acme.test" }]);
  });

  it("changes one date of a series, and only that one", async () => {
    const id = await add({ repeat: "FREQ=WEEKLY;COUNT=3" });
    const moved = await updateCalendarEvent(db, ACCOUNT, id, event({ title: "Moved", startDay: "2026-04-03", endDay: "2026-04-03", startTime: "16:00", endTime: "17:00" }), "2026-04-02T07:00:00.000Z");
    expect(moved.ok).toBe(true);
    expect(await at("2026-03-01", "2026-05-01")).toEqual(["Planning 2026-03-26 09:00", "Moved 2026-04-03 16:00", "Planning 2026-04-09 09:00"]);
    // A window that has only the original date in it shows nothing there.
    expect(await at("2026-04-02", "2026-04-03")).toEqual([]);
    expect(await updateCalendarEvent(db, ACCOUNT, id, event(), "2026-04-02T07:00:00.000Z")).toMatchObject({ ok: false });
    expect(await updateCalendarEvent(db, ACCOUNT, id, event(), "2026-04-03T07:00:00.000Z")).toMatchObject({ ok: false });
    // Deleting the changed date does not bring the original back.
    expect((await deleteCalendarEvent(db, ACCOUNT, (moved as { id: string }).id)).ok).toBe(true);
    expect(await at("2026-03-01", "2026-05-01")).toEqual(["Planning 2026-03-26 09:00", "Planning 2026-04-09 09:00"]);
    // A new title keeps the dates taken out; a new time starts the series afresh.
    await updateCalendarEvent(db, ACCOUNT, id, event({ title: "Renamed", repeat: "FREQ=WEEKLY;COUNT=3" }));
    expect(await at("2026-03-01", "2026-05-01")).toHaveLength(2);
    await updateCalendarEvent(db, ACCOUNT, id, event({ startTime: "08:00", repeat: "FREQ=WEEKLY;COUNT=3" }));
    expect(await at("2026-03-01", "2026-05-01")).toHaveLength(3);
  });

  it("deletes one date, a date and those after it, or everything", async () => {
    const id = await add({ repeat: "FREQ=DAILY;COUNT=6" });
    await deleteCalendarEvent(db, ACCOUNT, id, "one", "2026-03-27T08:00:00.000Z");
    expect(await at("2026-03-01", "2026-05-01")).toHaveLength(5);
    await updateCalendarEvent(db, ACCOUNT, id, event({ title: "Late", startDay: "2026-03-30", endDay: "2026-03-30", startTime: "20:00", endTime: "21:00" }), "2026-03-30T07:00:00.000Z");
    await deleteCalendarEvent(db, ACCOUNT, id, "following", "2026-03-29T07:00:00.000Z");
    expect(await at("2026-03-01", "2026-05-01")).toEqual(["Planning 2026-03-26 09:00", "Planning 2026-03-28 09:00"]);
    expect(await deleteCalendarEvent(db, ACCOUNT, id, "following", "2026-04-29T07:00:00.000Z")).toMatchObject({ ok: false });
    await deleteCalendarEvent(db, ACCOUNT, id, "following", "2026-03-26T08:00:00.000Z");
    expect(await db.query("select 1 from calendar_events")).toEqual([]);

    const days = await add({ allDay: true, startDay: "2026-03-28", endDay: "2026-03-28", repeat: "FREQ=DAILY" });
    await deleteCalendarEvent(db, ACCOUNT, days, "following", "2026-03-31");
    expect((await at("2026-03-01", "2026-05-01")).map((text) => text.slice(9, 19))).toEqual(["2026-03-28", "2026-03-29", "2026-03-30"]);
  });

  it("shows an all-day event on its date in every zone, and nothing on the next", async () => {
    await add({ title: "Holiday", allDay: true, startDay: "2026-03-29", endDay: "2026-03-29" });
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kathmandu"]) expect(await at("2026-03-27", "2026-04-01", zone), zone).toEqual([`Holiday 2026-03-29 00:00`]);
  });

  it("refuses what makes no sense", async () => {
    for (const bad of [{ title: " " }, { endTime: "08:00" }, { startDay: "2026-02-30" }, { timezone: "Mars/Base" }, { repeat: "FREQ=SECONDLY" }, { repeat: "FREQ=DAILY;UNTIL=20200101" }, { people: ["nobody"] }, { endDay: "2028-03-26" }, { startTime: "25:00" }, { calendarId: "invented" }])
      expect(await createCalendarEvent(db, ACCOUNT, event(bad)), JSON.stringify(bad)).toMatchObject({ ok: false });
    expect(await db.query("select 1 from calendar_events")).toEqual([]);
  });

  it("searches title, place, notes and people, with wildcards taken as plain characters", async () => {
    await add({ title: "100% review", people: ["dana@acme.test"] });
    await add({ title: "Other", location: "Harbour", repeat: "FREQ=WEEKLY" });
    const search = async (query: string, extra: object = {}) => (await searchCalendarEvents(db, ACCOUNT, { query, ...extra }, ZONE)).events.map((one) => one.title);
    expect(await search("0% r")).toEqual(["100% review"]);
    expect(await search("%")).toEqual(["100% review"]);
    expect(await search("dana@")).toEqual(["100% review"]);
    expect(await search("harb")).toEqual(["Other"]);
    expect(await search("", { fromDay: "2027-01-01" })).toEqual(["Other"]); // still repeating
  });
});

describe("calendars and hours", () => {
  it("hides, counts and deletes by calendar", async () => {
    const made = await createCalendar(db, ACCOUNT, { name: "Side", color: 2, countsBusy: false });
    const id = (made as { id: string }).id;
    await add({ title: "Side job", calendarId: id });
    await add({ title: "Work" });
    const busy = () => calendarBusyTimes(db, ACCOUNT, { from: new Date("2026-03-01"), to: new Date("2026-05-01"), zone: ZONE });
    expect(await busy()).toHaveLength(1);
    await updateCalendar(db, ACCOUNT, id, { visible: false, countsBusy: true });
    expect(await busy()).toHaveLength(2); // hidden is only about looking
    expect(await at("2026-03-01", "2026-05-01")).toEqual(["Work 2026-03-26 09:00"]);
    expect(await at("2026-03-01", "2026-05-01", ZONE, { calendarId: id })).toHaveLength(1);
    const main = (await listCalendars(db, ACCOUNT)).find((calendar) => calendar.isDefault)!;
    expect(await deleteCalendar(db, ACCOUNT, main.id)).toMatchObject({ ok: false });
    expect(await updateCalendar(db, ACCOUNT, id, { isDefault: true })).toEqual({ ok: true });
    expect(await deleteCalendar(db, ACCOUNT, main.id)).toEqual({ ok: true });
    expect(await at("2026-03-01", "2026-05-01", ZONE, { includeHidden: true })).toEqual(["Side job 2026-03-26 09:00"]);
  });

  it("checks settings and days off", async () => {
    expect(await updateCalendarSettings(db, ACCOUNT, { timezone: "Nowhere/Land" })).toMatchObject({ ok: false });
    expect(await updateCalendarSettings(db, ACCOUNT, { hours: { "1": [{ start: "12:00", end: "10:00" }] } })).toMatchObject({ ok: false });
    expect(await updateCalendarSettings(db, ACCOUNT, { weekStart: 0 })).toEqual({ ok: true });
    expect(await setDayHours(db, ACCOUNT, { days: ["2026-02-31"], hours: [], note: "" })).toMatchObject({ ok: false });
    await setDayHours(db, ACCOUNT, { days: ["2026-05-01"], hours: [], note: "Off" });
    await setDayHours(db, ACCOUNT, { days: ["2026-05-01", "2026-05-02"], hours: [{ start: "10:00", end: "12:00" }], note: "" });
    expect(await db.query("select count(*)::int as n from calendar_day_hours")).toEqual([{ n: 2 }]);
  });
});

describe("files", () => {
  const FILE = ["BEGIN:VCALENDAR", "X-WR-CALNAME:Club", "BEGIN:VEVENT", "UID:s1", "SUMMARY:<b>Training</b>", "DTSTART;TZID=Europe/Madrid:20260326T190000", "DTEND;TZID=Europe/Madrid:20260326T200000", "RRULE:FREQ=WEEKLY;COUNT=3", "END:VEVENT",
    "BEGIN:VEVENT", "UID:s1", "RECURRENCE-ID:20260402T170000Z", "SUMMARY:Training, other hall", "DTSTART:20260402T180000Z", "DTEND:20260402T190000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:x", "SUMMARY:Never", "DTSTART:nonsense", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const load = async () => { await add({ title: "Mine" }); const [calendar] = await listCalendars(db, ACCOUNT); return importIcs(db, ACCOUNT, { calendarId: calendar!.id, fileName: "../../club.ics", text: FILE }); };

  it("adds a file once, says what it skipped, and takes it back", async () => {
    await updateAccountSettings(db, ACCOUNT, { timezone: ZONE });
    expect(await load()).toMatchObject({ ok: true, added: 2, alreadyThere: 0, skipped: 1 });
    expect((await at("2026-03-01", "2026-05-01")).filter((text) => !text.startsWith("Mine"))).toEqual(["<b>Training</b> 2026-03-26 19:00", "Training, other hall 2026-04-02 20:00", "<b>Training</b> 2026-04-09 19:00"]);
    const [calendar] = await listCalendars(db, ACCOUNT);
    expect(await importIcs(db, ACCOUNT, { calendarId: calendar!.id, fileName: "club.ics", text: FILE })).toMatchObject({ ok: true, added: 1, alreadyThere: 1 }); // the changed date stands alone the second time
    const [second, first] = await listCalendarImports(db, ACCOUNT);
    expect(await undoCalendarImport(db, ACCOUNT, second!.id)).toBe(1);
    expect(await undoCalendarImport(db, ACCOUNT, first!.id)).toBe(2);
    expect(await undoCalendarImport(db, ACCOUNT, first!.id)).toBeNull();
    expect(await at("2026-03-01", "2026-05-01")).toEqual(["Mine 2026-03-26 09:00"]);
  });

  it("exports what another calendar reads back the same", async () => {
    await load();
    const before = await at("2026-03-01", "2026-05-01");
    const [calendar] = await listCalendars(db, ACCOUNT);
    const file = (await exportIcs(db, ACCOUNT, { calendarId: calendar!.id }))!;
    const copy = await createCalendar(db, ACCOUNT, { name: "Copy", color: 1, countsBusy: true });
    expect(await importIcs(db, ACCOUNT, { calendarId: (copy as { id: string }).id, fileName: "copy.ics", text: file.text })).toMatchObject({ ok: true, added: 3, skipped: 0 });
    expect(await at("2026-03-01", "2026-05-01", ZONE, { calendarId: (copy as { id: string }).id })).toEqual(before);
    expect(await exportIcs(db, "acct_invented", { calendarId: calendar!.id })).toBeNull();
  });
});

describe("outside calendars", () => {
  it("copies the test service, follows its changes and forgets it when removed", async () => {
    const made = await connectSandboxCalendar(db, ACCOUNT);
    const id = (made as { id: string }).id;
    expect(await connectSandboxCalendar(db, ACCOUNT)).toMatchObject({ ok: false });
    await drain();
    expect((await listCalendarConnections(db, ACCOUNT))[0]).toMatchObject({ status: "active", calendars: 1, events: 4, lastError: null });
    // The next read is waiting, once.
    expect(await db.query("select status from jobs where type = 'calendar-sync' and status = 'queued' and run_at > now()")).toHaveLength(1);
    const [copy] = await db.query("select id from calendar_events where title = 'Dentist'");
    expect(await updateCalendarEvent(db, ACCOUNT, copy.id, event())).toMatchObject({ ok: false });
    expect(await deleteCalendarEvent(db, ACCOUNT, copy.id)).toMatchObject({ ok: false });

    await db.query("delete from sandbox_calendar_events where title = 'Dentist'");
    await db.query("update sandbox_calendar_events set title = 'Car service, later' where title = 'Car service'");
    await requestCalendarSync(db, ACCOUNT, id);
    await drain();
    expect((await db.query("select title from calendar_events order by title")).map((row) => row.title)).toEqual(["Car service, later", "Dinner with Rosa", "School concert"]);
    expect(await db.query("select 1 from jobs where type = 'calendar-sync' and status = 'queued'")).toHaveLength(1);
    expect(await removeCalendarConnection(db, ACCOUNT, id)).toBe(true);
    expect(await db.query("select 1 from calendar_events")).toEqual([]);
    expect(await db.query("select 1 from jobs where type = 'calendar-sync' and status = 'queued'")).toEqual([]);
  });

  it("connects Google with a stubbed service: exchanges the code once, stores only an encrypted key, reads and stops when access is lost", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", "ab".repeat(32));
    vi.stubEnv("CALENDAR_GOOGLE_CLIENT_ID", "client");
    vi.stubEnv("CALENDAR_GOOGLE_CLIENT_SECRET", ["not", "real"].join("-"));
    const { id } = (await saveCalendarCode(db, ACCOUNT, { provider: "google", code: "one-time", verifier: "v", redirectUri: "https://app.test/cb" })) as { id: string };
    const calls: string[] = [];
    let lost = false;
    const service = async (url: string, init?: RequestInit) => {
      calls.push(`${new URL(url).pathname} ${new URLSearchParams(String(init?.body ?? "")).get("grant_type") ?? ""}`.trim());
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.includes("/token")) return lost ? json({ error: "invalid_grant" }, 400) : json({ access_token: "access", refresh_token: calls.length === 1 ? "keep-me" : undefined });
      if (url.includes("calendarList")) return json({ items: [{ id: "me@x.test", summary: "Work" }] });
      return json({ timeZone: ZONE, items: [{ id: "e1", summary: "From Google", start: { dateTime: "2026-03-26T09:00:00+01:00" }, end: { dateTime: "2026-03-26T10:00:00+01:00" } }] });
    };
    const now = new Date("2026-03-20T00:00:00Z");
    await syncCalendars(db, { accountId: ACCOUNT, connectionId: id }, now, service);
    await syncCalendars(db, { accountId: ACCOUNT, connectionId: id }, now, service);
    expect(calls).toEqual(["/token authorization_code", "/calendar/v3/users/me/calendarList", "/calendar/v3/calendars/me%40x.test/events", "/token refresh_token", "/calendar/v3/users/me/calendarList", "/calendar/v3/calendars/me%40x.test/events"]);
    expect(await at("2026-03-01", "2026-05-01")).toEqual(["From Google 2026-03-26 09:00"]);
    const [row] = await db.query("select * from calendar_connections");
    expect(row.auth_code_enc).toBeNull();
    expect(JSON.stringify(row)).not.toContain("keep-me");
    expect(JSON.stringify(await exportAccountData(db, ACCOUNT))).not.toContain(row.refresh_token_enc);

    lost = true;
    await db.query("delete from jobs");
    await syncCalendars(db, { accountId: ACCOUNT, connectionId: id }, now, service);
    expect((await listCalendarConnections(db, ACCOUNT))[0]).toMatchObject({ status: "error", lastError: expect.stringContaining("connect again") });
    expect(await db.query("select 1 from jobs")).toEqual([]); // no point in asking again
    expect(await at("2026-03-01", "2026-05-01")).toHaveLength(1); // the copy stays until the person decides
  });
});

describe("sample data, export and deletion", () => {
  it("fills a sandbox account once, and only a sandbox account", async () => {
    const made = await addCalendarSamples(db, ACCOUNT);
    expect(made).toMatchObject({ ok: true, events: 14, bookings: 5 });
    expect(await addCalendarSamples(db, ACCOUNT)).toMatchObject({ ok: false });
    expect(await db.query("select 1 from booking_emails")).toEqual([]);
    await db.query("update mail_accounts set provider = 'composio' where id = $1", [ACCOUNT]);
    expect(await addCalendarSamples(db, ACCOUNT)).toMatchObject({ ok: false });
  });

  it("covers every calendar and booking table in the export and in deletion", async () => {
    await addCalendarSamples(db, ACCOUNT);
    await connectSandboxCalendar(db, ACCOUNT);
    const names = ["bookings", "booking_emails", "booking_history", "booking_pages", "booking_rate_limits", "booking_types", "calendar_connections", "calendar_day_hours", "calendar_event_people", "calendar_events", "calendar_imports", "calendar_settings", "calendars", "sandbox_calendar_events"];
    const exported = (await exportAccountData(db, ACCOUNT))!;
    expect(Object.keys(exported.tables)).toEqual(expect.arrayContaining(names));
    expect(exported.tables.bookings![0]).toMatchObject({ cancel_token_hash: "[not exported]" });
    const known = (await db.query("select table_name as t from information_schema.tables where table_schema = 'public' and (table_name like 'calendar%' or table_name like 'booking%' or table_name = 'sandbox_calendar_events')")).map((row) => row.t).sort();
    expect(known).toEqual([...names].sort());
    await deleteAccountData(db, ACCOUNT);
    for (const name of names) expect(await db.query(`select 1 from ${name}`), name).toEqual([]);
    expect(await getCalendarEvent(db, ACCOUNT, "x")).toBeNull();
  });
});
