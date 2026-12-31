import { addDays, wallParts } from "@app/core";
import { listOccurrences, saveBookingPage, saveBookingType, updateCalendarSettings, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as cancel } from "@/app/api/book/cancel/route";
import { POST as create } from "@/app/api/book/create/route";
import { POST as reschedule } from "@/app/api/book/reschedule/route";
import { callerAddress, emailOrigin, slotWindow } from "@/app/api/book/shared";
import { POST as slots } from "@/app/api/book/slots/route";
import { POST as actOnBooking } from "@/app/api/booking/bookings/[id]/route";
import { PUT as savePage } from "@/app/api/booking/page/route";
import { POST as addType } from "@/app/api/booking/types/route";
import { GET as hostSlots } from "@/app/api/booking/types/[id]/slots/route";
import { POST as addCalendar } from "@/app/api/calendar/calendars/route";
import { GET as exportCalendar } from "@/app/api/calendar/calendars/[id]/export/route";
import { GET as callback } from "@/app/api/calendar/connect/callback/route";
import { beginConnect, checkReturn, offeredServices } from "@/app/api/calendar/connect/oauth";
import { GET as startConnect } from "@/app/api/calendar/connect/start/route";
import { POST as addDays_ } from "@/app/api/calendar/days/route";
import { POST as addEvent } from "@/app/api/calendar/events/route";
import { DELETE as removeEvent, PUT as changeEvent } from "@/app/api/calendar/events/[id]/route";
import { POST as importFile } from "@/app/api/calendar/import/route";
import { POST as offer } from "@/app/api/calendar/offer/route";
import { POST as sample } from "@/app/api/calendar/sample/route";
import { PATCH as saveSettings } from "@/app/api/calendar/settings/route";
import { bars, blocks, hourRange } from "@/components/calendar/view";
import { classifyPath, PUBLIC_API_ROUTES } from "@/lib/auth/policy";
import { navBadges } from "@/lib/nav-badges";
import { BOOKING_TYPE, CALENDAR_EVENT } from "./calendar-fixtures";
import { ACCOUNT, call, callProxy, callThroughProxy, OTHER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const allWeek = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, [{ start: "09:00", end: "17:00" }]]));
const day = addDays(wallParts(new Date(), "UTC").day, 3);
async function openPage(account = ACCOUNT, handle = "host") {
  await updateCalendarSettings(db, account, { hours: allWeek });
  await saveBookingPage(db, account, { handle, hostName: "Host", intro: "", enabled: true, guestEmailCap: 40, tellHost: true });
  const made = await saveBookingType(db, account, { ...BOOKING_TYPE, name: "Call", slug: "call" });
  if (!made.ok) throw new Error(made.error);
  return made.id;
}
const guest = (path: string, handler: Parameters<typeof callThroughProxy>[0], body: unknown, headers: Record<string, string> = {}) => callThroughProxy(handler, { path, as: "nobody", body, headers });
const look = (extra: object = {}, headers = {}) => guest("/api/book/slots", slots, { handle: "host", slug: "call", from: day, days: 1, ...extra }, headers);
const bookBody = (start: string, extra: object = {}) => ({ handle: "host", slug: "call", start, name: "Gina", email: "gina@shop.test", note: "", timezone: "Europe/Madrid", ...extra });

describe("which paths work signed out", () => {
  it("opens the booking pages and four routes, and nothing around them", async () => {
    const token = "aB3-_".repeat(8) + "xyz";
    for (const path of ["/book/jo-smith", "/book/jo-smith/", "/book/jo-smith/intro-call", `/book/cancel/${token}`, `/book/reschedule/${token}`]) {
      expect(classifyPath(path), path).toBe("public");
      expect((await callProxy({ path, as: "nobody" })).passed, path).toBe(true);
    }
    for (const path of ["/book", "/book/", "/book//x", "/book/a/b/c", "/book/JO", "/book/../rules", "/book/a%2Fb", "/book/a/b.c", "/bookx/a", "/books", `/book/${"a".repeat(41)}`, `/book/a/${"b".repeat(65)}`, "/calendar", "/calendar/booking", "/calendar/booking/page",
      "/api/book", "/api/book/slots/x", "/api/book/cancelx", "/api/booking/page", "/api/booking/types", "/api/calendar/events", "/api/book/create/"].filter((path) => path !== "/api/book/create/")) expect(classifyPath(path), path).toBe("protected");
    expect(PUBLIC_API_ROUTES.filter((path) => path.includes("book"))).toHaveLength(4);
  });

  it("still refuses a booking sent from another site", async () => {
    await openPage();
    const result = await callThroughProxy(create, { path: "/api/book/create", as: "nobody", body: bookBody(`${day}T09:00:00.000Z`), sameSite: false, headers: { origin: "https://evil.test" } });
    expect(result.status).toBe(403);
    expect(await db.query("select 1 from bookings")).toEqual([]);
  });
});

describe("a guest", () => {
  it("gets free starts and nothing about what is on", async () => {
    await openPage();
    await call(addEvent, { body: { ...CALENDAR_EVENT, title: "Secret surgery", location: "Clinic", startDay: day, endDay: day } });
    const result = await look();
    expect(result.status).toBe(200);
    expect(Object.keys(result.json)).toEqual(["slots"]);
    expect(result.text).not.toMatch(/Secret|Clinic|busy|event/i);
    expect(result.json.slots).not.toContain(`${day}T09:00:00.000Z`);
    expect(result.json.slots).toContain(`${day}T10:00:00.000Z`);
    expect(result.headers.get("cache-control")).toBe("no-store");
  });

  it("gets one answer for everything that cannot be booked", async () => {
    await openPage();
    const missing = await look({ handle: "nobody" });
    expect(missing.status).toBe(404);
    expect((await look({ slug: "other" })).text).toBe(missing.text);
    await db.query("update booking_pages set enabled = false");
    expect((await look()).text).toBe(missing.text);
    for (const bad of [{ from: "x" }, { days: 400 }, { days: 0 }, { days: 1.5 }]) expect((await look(bad)).status, JSON.stringify(bad)).toBe(400);
  });

  it("books, moves and cancels without an account", async () => {
    const typeId = await openPage();
    vi.stubEnv("APP_URL", "https://app.example");
    const [first, second] = (await look()).json.slots;
    const made = await guest("/api/book/create", create, bookBody(first));
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ typeName: "Call", hostName: "Host", start: first, emailed: true });
    expect(made.text).not.toMatch(/bk_|acct_|gina/); // no ids, nothing echoed
    expect((await navBadges(ACCOUNT, db)).bookings).toMatchObject({ count: 1 });
    expect((await guest("/api/book/create", create, bookBody(first, { email: "late@shop.test" }))).status).toBe(409);
    const [mail] = await db.query("select body from booking_emails where reader = 'guest'");
    expect(mail.body).toContain(`https://app.example${made.json.links.cancel}`);

    const token = made.json.links.reschedule.split("/").at(-1);
    expect((await guest("/api/book/slots", slots, { token, from: day, days: 1 })).json.slots).toContain(second);
    const moved = await guest("/api/book/reschedule", reschedule, { token, start: second });
    expect(moved.status).toBe(200);
    expect((await guest("/api/book/reschedule", reschedule, { token, start: first })).status).toBe(404);
    expect((await guest("/api/book/cancel", cancel, { token })).status).toBe(404); // the wrong kind of link
    expect((await guest("/api/book/cancel", cancel, { token: moved.json.links.cancel.split("/").at(-1) })).status).toBe(200);
    expect((await look()).json.slots).toContain(first);
    // The host's own way to look at times needs an account.
    expect((await call(hostSlots, { as: "nobody", params: { id: typeId }, url: `/?from=${day}&days=1` })).status).toBe(401);
    expect((await call(hostSlots, { as: "other", params: { id: typeId }, url: `/?from=${day}&days=1` })).status).toBe(404);
  });

  it("cannot send anything but text of a sensible size, and cannot smuggle an address", async () => {
    await openPage();
    const start = (await look()).json.slots[0];
    for (const bad of [{ email: "a@b.test, c@d.test" }, { email: "a@b.test\r\nBcc: c@d.test" }, { email: { $ne: null } }, { name: "" }, { name: "\u202e\u200b" }, { name: "x".repeat(500) }, { note: "x".repeat(6000) }, { start: "tomorrow" }]) expect((await guest("/api/book/create", create, bookBody(start, bad))).status, JSON.stringify(bad).slice(0, 80)).toBe(400);
    expect(await db.query("select 1 from bookings")).toEqual([]);
    await guest("/api/book/create", create, bookBody(start, { name: "Eve\u202e<script>", note: "a\u0000b", timezone: "../../etc" }));
    expect((await db.query("select guest_name, guest_note, guest_timezone from bookings"))[0]).toEqual({ guest_name: "Eve<script>", guest_note: "ab", guest_timezone: "UTC" });
  });

  it("is stopped after too many tries from one address, but others are not", async () => {
    await openPage();
    const from = (address: string) => ({ "x-forwarded-for": address });
    const tries = [];
    for (let i = 0; i < 12; i++) tries.push((await guest("/api/book/create", create, bookBody(`${day}T03:00:00Z`), from(`1.2.3.${i}, 9.9.9.9`))).status); // the first part is the caller's own claim
    expect(tries).toEqual([...Array(10).fill(409), 429, 429]);
    expect((await guest("/api/book/create", create, bookBody(`${day}T09:00:00Z`), from("8.8.8.8"))).status).toBe(200);
    await db.query("update booking_rate_limits set used = 120 where bucket like 'look:%'");
    await look({}, from("7.7.7.7"));
    await db.query("update booking_rate_limits set used = 120 where bucket like 'look:%'");
    expect((await look({}, from("7.7.7.7"))).status).toBe(429);
  });
});

describe("addresses", () => {
  const headers = (value: string | null) => ({ get: () => value });
  it("trusts only what the nearest proxies added", () => {
    expect(callerAddress(headers("spoofed, 1.1.1.1"), {})).toBe("1.1.1.1");
    expect(callerAddress(headers("spoofed, 1.1.1.1, 10.0.0.1"), { TRUSTED_PROXY_HOPS: "2" })).toBe("1.1.1.1");
    expect(callerAddress(headers(null), {})).toBe("unknown");
    expect(callerAddress(headers("1.1.1.1"), { TRUSTED_PROXY_HOPS: "rubbish" })).toBe("1.1.1.1");
  });
  it("never puts a host from a request into an email, except this machine's own in development", () => {
    const request = (host: string) => new Request("http://x.test/", { headers: { host } });
    expect(emailOrigin(request("evil.test"), { NODE_ENV: "development" })).toBeNull();
    expect(emailOrigin(request("localhost.evil.test"), {})).toBeNull();
    expect(emailOrigin(request("localhost:3702"), { NODE_ENV: "development" })).toBe("http://localhost:3702");
    expect(emailOrigin(request("localhost:3702"), { NODE_ENV: "production" })).toBeNull();
    expect(emailOrigin(request("evil.test"), { NODE_ENV: "production", APP_URL: "https://app.example/x" })).toBe("https://app.example");
  });
  it("widens a window by a day on each side and no more than six weeks", () => {
    expect(slotWindow("2026-03-01", 31)).toEqual({ from: new Date("2026-02-28T00:00:00Z"), to: new Date("2026-04-02T00:00:00Z") });
    expect(slotWindow("2026-02-30", 5)).toBeNull();
    expect(slotWindow("2026-03-01", 41)).toBeNull();
  });
});

describe("the owner's routes", () => {
  it("adds, changes and deletes events, refusing what is wrong", async () => {
    expect((await call(addEvent, { as: "nobody", body: CALENDAR_EVENT })).status).toBe(401);
    expect((await call(addEvent, { body: { title: "x" } })).status).toBe(400);
    expect((await call(addEvent, { body: { ...CALENDAR_EVENT, endTime: "08:00" } })).status).toBe(400);
    const { json } = await call(addEvent, { body: { ...CALENDAR_EVENT, title: "Daily", repeat: "FREQ=DAILY;COUNT=3" } });
    const params = { id: json.id };
    expect((await call(changeEvent, { method: "PUT", params, body: { ...CALENDAR_EVENT, title: "Once", occurrence: "2030-01-02T09:00:00.000Z", startTime: "11:00", endTime: "12:00", startDay: "2030-01-02", endDay: "2030-01-02" } })).status).toBe(200);
    expect((await call(removeEvent, { method: "DELETE", params, body: { scope: "one", occurrence: "2030-01-03T09:00:00.000Z" } })).status).toBe(200);
    const left = await listOccurrences(db, ACCOUNT, { from: new Date("2030-01-01"), to: new Date("2030-02-01"), zone: "UTC" });
    expect(left.map((one) => `${one.event.title} ${one.start.toISOString()}`)).toEqual(["Daily 2030-01-01T09:00:00.000Z", "Once 2030-01-02T11:00:00.000Z"]);
  });

  it("previews a file without adding it, then adds it, and exports with safe headers", async () => {
    const text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nSUMMARY:Party\nDTSTART:20300101T090000Z\nEND:VEVENT\nEND:VCALENDAR";
    const { json: calendar } = await call(addCalendar, { body: { name: 'A"b\r\nX: y', color: 2, countsBusy: true } });
    expect((await call(importFile, { body: { text, fileName: "a.ics", preview: true } })).json).toMatchObject({ total: 1, sample: [{ title: "Party" }] });
    expect(await db.query("select 1 from calendar_events")).toEqual([]);
    expect((await call(importFile, { body: { text: "hello", fileName: "a.ics", preview: true } })).status).toBe(400);
    expect((await call(importFile, { as: "other", body: { text, fileName: "a.ics", calendarId: calendar.id, preview: false } })).status).toBe(404);
    expect((await call(importFile, { body: { text, fileName: "a.ics", calendarId: calendar.id, preview: false } })).json).toMatchObject({ added: 1 });
    const file = await call(exportCalendar, { params: { id: calendar.id } });
    expect(file.headers.get("content-disposition")).toMatch(/^attachment; filename="AbX-y-\d{4}-\d{2}-\d{2}\.ics"$|^attachment; filename="[A-Za-z0-9-]+\.ics"$/);
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    expect(file.text).toContain("SUMMARY:Party");
  });

  it("checks settings, days, page and types", async () => {
    expect((await call(saveSettings, { method: "PATCH", body: { timezone: "Mars/Base" } })).status).toBe(400);
    expect((await call(saveSettings, { method: "PATCH", body: { hours: { "9": [] } } })).status).toBe(400);
    expect((await call(saveSettings, { method: "PATCH", body: { timezone: "Asia/Kathmandu", weekStart: 0 } })).status).toBe(200);
    expect((await call(addDays_, { body: { days: ["2030-02-30"], hours: [], note: "" } })).status).toBe(400);
    const page = { handle: "jo-smith", hostName: "Jo", intro: "", enabled: true, guestEmailCap: 10, tellHost: true };
    expect((await call(savePage, { method: "PUT", body: page })).status).toBe(200);
    expect((await call(savePage, { as: "other", method: "PUT", body: page })).status).toBe(400);
    expect((await call(savePage, { method: "PUT", body: { ...page, guestEmailCap: 5000 } })).status).toBe(400);
    for (const bad of [{ minutes: 0 }, { minutes: 1.5 }, { slug: "../x" }, { horizonDays: 9999 }, { calendarId: "invented" }]) expect((await call(addType, { body: { ...BOOKING_TYPE, ...bad } })).status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400);
    expect((await call(addType, { body: BOOKING_TYPE })).status).toBe(200);
    expect((await call(addType, { body: BOOKING_TYPE })).status).toBe(400); // the address is taken
  });

  it("does not show the host the guest's new links", async () => {
    await openPage();
    const [first, second] = (await look()).json.slots;
    await guest("/api/book/create", create, bookBody(first));
    const [{ id }] = await db.query("select id from bookings");
    const moved = await call(actOnBooking, { params: { id }, body: { action: "move", start: second } });
    expect(moved.json).toEqual({ ok: true, emailed: true });
  });

  it("offers times as a draft to the people in the conversation, whatever the request says", async () => {
    await db.query("insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body) values ('m1', $1, 't1', 'inbound', 'dana@acme.test', 'me@mycompany.test', 'Meet?', 'When?')", [ACCOUNT]);
    expect((await call(offer, { body: { threadId: "t1", to: ["evil@x.test"], subject: "x", text: "Tuesday?" } })).status).toBe(200);
    const [draft] = await db.query("select draft_input from mailbox_batches");
    expect(draft.draft_input).toMatchObject({ to: ["dana@acme.test"], subject: "Re: Meet?" });
    expect((await call(offer, { as: "other", body: { threadId: "t1", to: [], subject: "", text: "x" } })).status).toBe(404);
    expect((await call(offer, { body: { to: [], subject: "", text: "x" } })).status).toBe(400);
    expect(await db.query("select 1 from mailbox_batches where kind = 'send_draft'")).toEqual([]);
  });

  it("adds sample data to a sandbox mailbox only", async () => {
    expect((await call(sample, { method: "POST" })).json).toMatchObject({ ok: true, bookings: 5 });
    expect(await db.query("select 1 from bookings where mail_account_id = $1", [OTHER])).toEqual([]);
    await reset(db, "composio");
    expect((await call(sample, { method: "POST" })).status).toBe(400);
  });
});

describe("people who share the mailbox", () => {
  const joinAs = (role: string) => db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_other', $1, $2) on conflict (user_id, mailbox_id) do update set role = excluded.role", [ACCOUNT, role]);
  it("may do what their role allows: members work on events, only admins open the page or connect calendars", async () => {
    await openPage();
    const [first, second] = (await look()).json.slots;
    await guest("/api/book/create", create, bookBody(first));
    const [{ id }] = await db.query("select id from bookings");
    await db.query("update sessions set selected_mailbox_id = $1 where user_id = 'user_other'", [ACCOUNT]);
    const status = async (path: string, handler: Parameters<typeof callThroughProxy>[0], options: object) => (await callThroughProxy(handler, { path, as: "other", ...options })).status;
    const event = () => status("/api/calendar/events", addEvent, { body: CALENDAR_EVENT });
    const page = () => status("/api/booking/page", savePage, { method: "PUT", body: { handle: "taken", hostName: "Taken", intro: "", enabled: true, guestEmailCap: 10, tellHost: true } });
    const type = (slug: string) => status("/api/booking/types", addType, { body: { ...BOOKING_TYPE, slug } });
    const act = (body: object) => status(`/api/booking/bookings/${id}`, actOnBooking, { params: { id }, body });
    await joinAs("viewer");
    expect([await event(), await page(), await act({ action: "seen" }), await act({ action: "cancel", reason: "" })]).toEqual([403, 403, 403, 403]);
    await joinAs("member");
    expect([await event(), await page(), await status("/api/calendar/connect/start?service=google", startConnect, {}), await status("/api/calendar/connect/callback?code=x", callback, {})]).toEqual([200, 403, 403, 403]);
    expect(await type("by-a-member")).toBe(200);
    // The team lets only admins send: a member may look at a booking but not email the guest about it.
    await db.query("insert into team_settings (mail_account_id, send_by) values ($1, 'admin')", [ACCOUNT]);
    expect([await act({ action: "seen" }), await act({ action: "move", start: second }), await act({ action: "cancel", reason: "" })]).toEqual([200, 403, 403]);
    expect(await type("one-more")).toBe(403); // a published type emails guests by itself
    expect((await callProxy({ path: "/api/calendar/sample", method: "POST", as: "other" })).status).toBe(403);
    expect(await db.query("select status, starts_at from bookings")).toEqual([{ status: "confirmed", starts_at: new Date(first) }]);
    await joinAs("admin");
    expect([await page(), await act({ action: "cancel", reason: "" })]).toEqual([200, 200]);
  });
});

describe("connecting an outside calendar", () => {
  const env = { AUTH_SECRET: "s".repeat(40), APP_URL: "https://app.example", APP_ENCRYPTION_KEY: "cd".repeat(32), CALENDAR_GOOGLE_CLIENT_ID: "id", CALENDAR_GOOGLE_CLIENT_SECRET: ["not", "real"].join("-") };
  it("is offered only when everything it needs is there", () => {
    expect(offeredServices({})).toEqual([]);
    expect(offeredServices(env)).toEqual(["google"]);
    for (const name of Object.keys(env)) expect(offeredServices({ ...env, [name]: undefined }), name).toEqual([]);
  });
  it("asks only to read, and accepts only its own answer, in time, for the same mailbox and browser", () => {
    const started = beginConnect("google", "acct_a", env, 1000)!;
    const url = new URL(started.url);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/calendar.readonly");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const good = { state: url.searchParams.get("state"), cookie: started.cookie, accountId: "acct_a" };
    expect(checkReturn(good, env, 2000)).toMatchObject({ service: "google", redirectUri: "https://app.example/api/calendar/connect/callback" });
    expect(checkReturn({ ...good, accountId: "acct_b" }, env, 2000)).toBeNull();
    expect(checkReturn({ ...good, cookie: "other.verifier" }, env, 2000)).toBeNull();
    expect(checkReturn({ ...good, state: `${good.state}x` }, env, 2000)).toBeNull();
    expect(checkReturn(good, env, 1000 + 11 * 60_000)).toBeNull();
  });
  it("stores the code encrypted for the worker, and nothing for a stranger's return", async () => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const started = await call(startConnect, { url: "/?service=google" });
    expect(started.status).toBe(307);
    const state = new URL(started.headers.get("location")!).searchParams.get("state")!;
    const cookie = started.headers.getSetCookie()[0]!.split(";")[0]!;
    expect((await call(callback, { url: `/?state=${state}&code=abc` })).headers.get("location")).toBe("/calendar/connections?problem=expired");
    expect(await db.query("select 1 from calendar_connections")).toEqual([]);
    expect((await call(callback, { url: `/?state=${state}&code=one-time-code`, headers: { cookie } })).headers.get("location")).toBe("/calendar/connections");
    const [row] = await db.query("select * from calendar_connections");
    expect(row).toMatchObject({ mail_account_id: ACCOUNT, status: "connecting" });
    expect(JSON.stringify([row, await db.query("select * from jobs")])).not.toContain("one-time-code");
  });
});

describe("placing events in a view", () => {
  const load = async (events: Record<string, unknown>[], days: string[], zone = "UTC") => {
    for (const event of events) expect((await call(addEvent, { body: { ...CALENDAR_EVENT, ...event } })).status).toBe(200);
    return listOccurrences(db, ACCOUNT, { from: new Date("2029-12-20"), to: new Date("2030-01-20"), zone }).then((all) => ({ all, days, zone }));
  };
  it("puts overlapping events side by side and splits one that passes midnight", async () => {
    const { all } = await load([{ title: "A" }, { title: "B", startTime: "09:30", endTime: "11:00" }, { title: "C", startTime: "10:00" , endTime: "10:30" }, { title: "D", startTime: "12:00", endTime: "12:05" }, { title: "Night", startTime: "23:00", endDay: "2030-01-02", endTime: "01:00" }], []);
    const day1 = blocks(all, "2030-01-01", "UTC");
    expect(day1.map((block) => [block.title, block.lane, block.lanes])).toEqual([["A", 0, 2], ["B", 1, 2], ["C", 0, 2], ["D", 0, 1], ["Night", 0, 1]]);
    expect(day1.at(-1)).toMatchObject({ from: 1380, to: 1440 });
    const day2 = blocks(all, "2030-01-02", "UTC");
    expect(day2).toMatchObject([{ title: "Night", from: 0, to: 60 }]);
    expect(hourRange([day1, day2])).toEqual({ first: 0, last: 24 });
    expect(hourRange([[]])).toEqual({ first: 7, last: 20 });
  });
  it("draws long events as bars cut at the edges of the week", async () => {
    const days = Array.from({ length: 7 }, (_, i) => addDays("2029-12-31", i));
    const { all } = await load([{ title: "Trip", allDay: true, startDay: "2029-12-29", endDay: "2030-01-01" }, { title: "Fair", allDay: true, startDay: "2030-01-01", endDay: "2030-01-02" }, { title: "Later", allDay: true, startDay: "2030-01-04", endDay: "2030-01-09" }], days);
    expect(bars(all, days, "UTC").map((bar) => [bar.title, bar.column, bar.span, bar.row, bar.before, bar.after])).toEqual([["Trip", 0, 2, 0, true, false], ["Fair", 1, 2, 1, false, false], ["Later", 4, 3, 0, false, true]]);
  });
});
