import { DAY_MS, DEFAULT_POLICY, MINUTE_MS, wallParts } from "@app/core";
import {
  bookingByToken, cancelByToken, createBooking, createCalendarEvent, createDb, deleteBookingType, deleteCalendarEvent, findPublicPage, findPublicType, getBooking, getBookingType, hostCancelBooking, hostMoveBooking, listBookings, listCalendars, markBookingSeen,
  listBookingTypes, rescheduleByToken, resendBookingEmail, runUntilEmpty, saveBookingPage, saveBookingType, setDayHours, sourceFingerprint, switchBookingType, typeSlots, updateAccountSettings, updateCalendar, updateCalendarEvent, updateCalendarSettings, withActor, withinRate,
  type BookingTypeInput, type Db, type EventInput,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER, reset, sent, setupDb, TEST_URL } from "./harness";

let db: Db;
let typeId: string;
const ZONE = "Europe/Madrid";
const ORIGIN = "https://app.test";
const everyDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, [{ start: "09:00", end: "17:00" }]]));
const page = { handle: "joan", hostName: "Jo", intro: "", enabled: true, guestEmailCap: 40, tellHost: true };
const callType: BookingTypeInput = { name: "Call", slug: "call", description: "", location: "By phone", minutes: 30, stepMinutes: 30, bufferBefore: 0, bufferAfter: 0, noticeMinutes: 0, horizonDays: 60, dailyLimit: null, hours: null, calendarId: null };
const saveType = async (over: Partial<BookingTypeInput>, id?: string) => { const made = await saveBookingType(db, ACCOUNT, { ...callType, ...over }, id); if (!made.ok) throw new Error(made.error); return made.id; };

beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await updateAccountSettings(db, ACCOUNT, { timezone: ZONE });
  await updateCalendarSettings(db, ACCOUNT, { hours: everyDay });
  expect(await saveBookingPage(db, ACCOUNT, page)).toEqual({ ok: true });
  typeId = await saveType({});
});
afterAll(() => db.close());

/** Free starts on the day after tomorrow and later, so the tests never depend on the hour they run at. */
const free = async (id = typeId, days = 3) => typeSlots(db, ACCOUNT, (await getBookingType(db, ACCOUNT, id))!, { from: new Date(Date.now() + 2 * DAY_MS), to: new Date(Date.now() + (2 + days) * DAY_MS), now: new Date() });
let caller = 0;
const book = (start: Date, over: { slug?: string; email?: string; name?: string; note?: string; source?: string; zone?: string; on?: Db; origin?: string | null } = {}) =>
  createBooking(over.on ?? db, { handle: "joan", slug: over.slug ?? "call", start, guest: { name: over.name ?? "Dana", email: over.email ?? `dana${++caller}@acme.test`, note: over.note ?? "", timezone: over.zone ?? "Asia/Kathmandu" }, source: over.source ?? `10.0.${caller >> 8}.${caller & 255}`, origin: over.origin === undefined ? ORIGIN : over.origin });
const drain = (wrap?: (provider: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), wrap)), { backoffSeconds: 0 });
const mails = async () => (await sent(db)).map((row) => ({ to: row.to_email as string, subject: row.subject as string, body: row.body as string }));
const link = (body: string, purpose: "cancel" | "reschedule") => new RegExp(`${ORIGIN}/book/${purpose}/([A-Za-z0-9_-]{43})`).exec(body)![1]!;
const good = async (start: Date, over: Parameters<typeof book>[1] = {}) => { const made = await book(start, over); if (!made.ok) throw new Error(made.error); return made; };

describe("double booking", () => {
  it("gives one time to exactly one of many guests asking at once, on several connection pools", async () => {
    const [slot] = await free();
    const pools = [createDb(TEST_URL), createDb(TEST_URL), createDb(TEST_URL)];
    try {
      const results = await Promise.all(Array.from({ length: 30 }, (_, i) => book(slot!, { on: pools[i % 3] })));
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok).every((result) => !result.ok && result.why === "taken")).toBe(true);
    } finally {
      await Promise.all(pools.map((pool) => pool.close()));
    }
    expect(await db.query("select 1 from bookings")).toHaveLength(1);
    expect(await db.query("select 1 from calendar_events")).toHaveLength(1); // nothing left behind by the ones refused
    expect(await db.query("select 1 from booking_emails where reader = 'guest'")).toHaveLength(1);
  });

  it("holds between types of different lengths booked at the same moment", async () => {
    const long = await saveType({ name: "Long", slug: "long", minutes: 120 });
    const [slot] = await free(long);
    const starts = [0, 30, 60, 90].map((minutes) => new Date(slot!.getTime() + minutes * MINUTE_MS));
    await Promise.all([book(slot!, { slug: "long" }), ...starts.map((start) => book(start))]);
    const rows = await db.query("select a.id from bookings a join bookings b on a.id < b.id and a.starts_at < b.ends_at and b.starts_at < a.ends_at");
    expect(rows).toEqual([]);
    expect((await db.query("select 1 from bookings")).length).toBeGreaterThan(0);
  });

  it("is refused by the database itself, whatever the code does", async () => {
    const insert = (id: string, from: string, to: string, status = "confirmed", account = ACCOUNT) => db.query(
      "insert into bookings (id, mail_account_id, type_name, guest_name, guest_email, guest_timezone, starts_at, ends_at, status) values ($1, $2, 'x', 'x', 'x@x.test', 'UTC', $3, $4, $5)", [id, account, from, to, status]);
    // Straight into the table, all at once, with no lock and no check.
    const raced = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => insert(`race${i}`, `2030-01-01T10:${String(i).padStart(2, "0")}:00Z`, "2030-01-01T11:00:00Z")));
    expect(raced.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(raced.filter((result) => result.status === "rejected").every((result) => ["23P01", "40P01"].includes((result as PromiseRejectedResult).reason.code))).toBe(true); // a loser may be told "overlap" or "deadlock"
    await insert("next", "2030-01-01T11:00:00Z", "2030-01-01T12:00:00Z"); // back to back is fine
    await insert("cancelled", "2030-01-01T10:00:00Z", "2030-01-01T11:00:00Z", "cancelled");
    await db.query("insert into users (id, email) values ('user_two', 'two@x.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_two', 'user_two', 'sandbox', 'two@x.test')");
    await insert("other", "2030-01-01T10:00:00Z", "2030-01-01T11:00:00Z", "confirmed", "acct_two"); // another mailbox is another person
    await expect(db.query("update bookings set status = 'confirmed' where id = 'cancelled'")).rejects.toMatchObject({ code: "23P01" });
  });

  it("holds when two guests move to the same time at once", async () => {
    const slots = await free();
    const [a, b] = [await good(slots[0]!), await good(slots[1]!)];
    const tokens = [a, b].map((made) => made.links.reschedule.split("/").at(-1)!);
    const moved = await Promise.all(tokens.map((token, i) => rescheduleByToken(db, { token, start: slots[5]!, source: `10.9.0.${i}`, origin: ORIGIN })));
    expect(moved.filter((result) => result.ok)).toHaveLength(1);
    expect(await db.query("select 1 from bookings where starts_at = $1", [slots[5]])).toHaveLength(1);
  });
});

describe("what is offered", () => {
  const event = (start: Date, minutes: number, over: Partial<EventInput> = {}): EventInput => {
    const [from, to] = [wallParts(start, ZONE), wallParts(new Date(start.getTime() + minutes * MINUTE_MS), ZONE)];
    return { title: "Private matter", description: "", location: "", allDay: false, startDay: from.day, startTime: from.time, endDay: to.day, endTime: to.time, timezone: ZONE, repeat: null, busy: true, people: [], ...over };
  };

  it("leaves out events, but not ones marked free or in calendars that do not count", async () => {
    const [slot] = await free();
    const has = async () => (await free()).some((one) => one.getTime() === slot!.getTime());
    const made = (await createCalendarEvent(db, ACCOUNT, event(slot!, 30))) as { id: string };
    expect(await has()).toBe(false);
    expect(await book(slot!)).toMatchObject({ ok: false, why: "taken" });
    await updateCalendarEvent(db, ACCOUNT, made.id, event(slot!, 30, { busy: false }));
    expect(await has()).toBe(true);
    await updateCalendarEvent(db, ACCOUNT, made.id, event(slot!, 30));
    await updateCalendar(db, ACCOUNT, (await listCalendars(db, ACCOUNT))[0]!.id, { countsBusy: false });
    expect(await has()).toBe(true);
    await good(slot!); // a booking always counts, even in a calendar that does not
    expect(await has()).toBe(false);
  });

  it("follows days off, special hours, the type's own hours, room and the daily limit", async () => {
    const [first] = await free();
    const day = wallParts(first!, ZONE).day;
    const times = async (id = typeId) => (await free(id)).map((slot) => wallParts(slot, ZONE)).filter((wall) => wall.day === day).map((wall) => wall.time);
    await setDayHours(db, ACCOUNT, { days: [day], hours: [{ start: "10:00", end: "12:00" }], note: "" });
    const start = async (time: string) => (await free()).find((slot) => { const wall = wallParts(slot, ZONE); return wall.day > day && wall.time === time; })!;
    const later = await start("11:00");
    const laterDay = wallParts(later, ZONE).day;
    await good(later);
    const roomy = await saveType({ name: "Roomy", slug: "roomy", bufferBefore: 30, bufferAfter: 30 });
    const near = (await free(roomy)).map((slot) => wallParts(slot, ZONE)).filter((wall) => wall.day === laterDay).map((wall) => wall.time);
    expect(near).toContain("10:00");
    for (const time of ["10:30", "11:00", "11:30"]) expect(near).not.toContain(time);
    expect(near).toContain("12:00");
    const own = await saveType({ name: "Late", slug: "late", hours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [{ start: "20:00", end: "21:00" }]])) });
    expect((await free(own)).every((slot) => wallParts(slot, ZONE).time >= "20:00" || wallParts(slot, ZONE).day === day)).toBe(true);
    await setDayHours(db, ACCOUNT, { days: [day], hours: [], note: "" });
    expect(await times()).toEqual([]);
    await saveType({ dailyLimit: 1 }, typeId);
    expect((await free()).some((slot) => wallParts(slot, ZONE).day === laterDay)).toBe(false);
  });

  it("refuses times it never offered: off the grid, past, too soon, too far, outside hours", async () => {
    const [slot] = await free();
    await saveType({ noticeMinutes: 1440, horizonDays: 5 }, typeId);
    for (const start of [new Date(slot!.getTime() + 60_000), new Date(slot!.getTime() + 1), new Date(Date.now() - DAY_MS), new Date(Date.now() + 5 * MINUTE_MS), new Date(slot!.getTime() + 30 * DAY_MS), new Date(slot!.getTime() - 9 * 3_600_000)])
      expect(await book(start), start.toISOString()).toMatchObject({ ok: false, why: "taken" });
    expect(await book(new Date("rubbish"))).toMatchObject({ ok: false, why: "invalid" });
    expect(await db.query("select 1 from bookings")).toEqual([]);
  });

  it("shows only what is switched on, and the same nothing for everything else", async () => {
    expect((await findPublicPage(db, "joan"))!.types.map((type) => type.slug)).toEqual(["call"]);
    await switchBookingType(db, ACCOUNT, typeId, false);
    expect((await findPublicPage(db, "joan"))!.types).toEqual([]);
    expect(await findPublicType(db, "joan", "call")).toBeNull();
    await switchBookingType(db, ACCOUNT, typeId, true);
    await db.query("update mail_accounts set status = 'disconnected'");
    expect(await findPublicPage(db, "joan")).toBeNull();
    await db.query("update mail_accounts set status = 'active'");
    await saveBookingPage(db, ACCOUNT, { ...page, enabled: false });
    expect(await findPublicPage(db, "joan")).toBeNull();
    expect(await book((await free())[0]!)).toMatchObject({ ok: false, why: "not_found" });
    expect(await findPublicPage(db, "nobody")).toBeNull();
  });
});

describe("emails", () => {
  it("sends the guest and the host one email each, without a word the guest typed in the guest's", async () => {
    const [slot] = await free();
    const made = await good(slot!, { name: "BUY NOW http://evil.test", note: "Click http://evil.test", email: "victim@shop.test" });
    expect(made.emailed).toBe(true);
    await drain();
    await drain();
    const all = await mails();
    expect(all.map((mail) => mail.to).sort()).toEqual([OWNER, "victim@shop.test"].sort());
    const guest = all.find((mail) => mail.to === "victim@shop.test")!;
    expect(guest.subject + guest.body).not.toMatch(/evil|BUY/);
    expect(guest.body).toContain("Asia/Kathmandu, UTC+05:45");
    expect(link(guest.body, "cancel")).toBe(made.links.cancel.split("/").at(-1));
    expect(all.find((mail) => mail.to === OWNER)!.body).toContain("victim@shop.test");
    // The links are not kept anywhere once sent, and the table holds only fingerprints.
    expect(JSON.stringify(await db.query("select * from bookings")) + JSON.stringify(await db.query("select * from booking_emails")) + JSON.stringify(await db.query("select * from jobs"))).not.toContain(link(guest.body, "cancel"));
  });

  it("never sends twice: a crash while sending is marked for the host to check", async () => {
    await good((await free())[0]!);
    await db.query("update booking_pages set tell_host = false");
    await db.query("delete from booking_emails where reader = 'host'");
    await db.query("update booking_emails set status = 'sending'"); // as a worker that died would leave it
    await drain();
    expect(await mails()).toEqual([]);
    const [row] = await db.query("select * from booking_emails");
    expect(row).toMatchObject({ status: "unknown" });
    // The host may ask for it again, by hand, once.
    const again = await Promise.all([resendBookingEmail(db, ACCOUNT, row.id), resendBookingEmail(db, ACCOUNT, row.id)]);
    expect(again.filter((result) => result.ok)).toHaveLength(1);
    await drain();
    expect(await mails()).toHaveLength(1);
    expect(await resendBookingEmail(db, ACCOUNT, row.id)).toMatchObject({ ok: false });
  });

  it("does not try again on its own when the provider refuses", async () => {
    await good((await free())[0]!);
    let tries = 0;
    const refusing = (provider: MailProvider) => new Proxy(provider, { get: (target, name) => (name === "send" ? async () => { tries++; throw new Error("Mailbox full"); } : (target as any)[name]) });
    await drain(refusing);
    await drain(refusing);
    expect(tries).toBe(2); // the guest's and the host's
    expect((await db.query("select status, note from booking_emails")).every((row) => row.status === "failed" && row.note === "Mailbox full")).toBe(true);
  });

  it("stops at the daily cap, counting requests that arrive together, and still books", async () => {
    await saveBookingPage(db, ACCOUNT, { ...page, guestEmailCap: 2 });
    const slots = await free();
    const made = await Promise.all(slots.slice(0, 5).map((slot) => book(slot)));
    expect(made.every((result) => result.ok)).toBe(true);
    expect(made.filter((result) => result.ok && result.emailed)).toHaveLength(2);
    await drain();
    expect((await mails()).filter((mail) => mail.to !== OWNER)).toHaveLength(2);
    const skipped = await db.query("select body, note from booking_emails where status = 'skipped'");
    expect(skipped).toHaveLength(3);
    expect(skipped.every((row) => row.body === null && row.note.includes("daily limit"))).toBe(true);
  });

  it("drops an email overtaken by a later change", async () => {
    const slots = await free();
    const made = await good(slots[0]!, { email: "g@shop.test" });
    const moved = await rescheduleByToken(db, { token: made.links.reschedule.split("/").at(-1), start: slots[3]!, source: "10.1.1.1", origin: ORIGIN });
    expect(moved.ok).toBe(true);
    await drain();
    expect((await mails()).filter((mail) => mail.to === "g@shop.test").map((mail) => mail.subject)).toEqual(["New time: Call with Jo"]);
  });

  it("leaves the links out when the app does not know its own address", async () => {
    await good((await free())[0]!, { origin: null, email: "g@shop.test" });
    await drain();
    expect((await mails()).find((mail) => mail.to === "g@shop.test")!.body).toContain("reply to this email");
  });
});

describe("links in the email", () => {
  it("each does one thing, once, for a booking still to come", async () => {
    const slots = await free();
    const made = await good(slots[0]!);
    const cancel = made.links.cancel.split("/").at(-1)!;
    const reschedule = made.links.reschedule.split("/").at(-1)!;
    expect(cancel).not.toBe(reschedule);
    expect(await bookingByToken(db, reschedule, "cancel")).toBeNull();
    expect(await cancelByToken(db, { token: reschedule, origin: ORIGIN })).toMatchObject({ ok: false, why: "not_found" });
    expect(await rescheduleByToken(db, { token: cancel, start: slots[2]!, source: "1.1.1.1", origin: ORIGIN })).toMatchObject({ ok: false, why: "not_found" });
    for (const bad of ["", "x", null, { $ne: 1 }, `${cancel}x`, cancel.toUpperCase(), "' or 1=1 --"]) expect(await cancelByToken(db, { token: bad, origin: ORIGIN }), String(bad)).toMatchObject({ ok: false });
    // Looking does not use it up, and it stops when the booking starts.
    expect(await bookingByToken(db, cancel, "cancel")).toMatchObject({ typeName: "Call", hostName: "Jo" });
    expect(await bookingByToken(db, cancel, "cancel", slots[0]!)).toBeNull();
    const used = await Promise.all(Array.from({ length: 6 }, () => cancelByToken(db, { token: cancel, origin: ORIGIN })));
    expect(used.filter((result) => result.ok)).toHaveLength(1);
    expect(await rescheduleByToken(db, { token: reschedule, start: slots[2]!, source: "1.1.1.1", origin: ORIGIN })).toMatchObject({ ok: false, why: "not_found" });
    expect(await db.query("select 1 from calendar_events")).toEqual([]);
    expect((await free())[0]).toEqual(slots[0]); // the time is free again
    expect(await db.query("select 1 from booking_emails where kind = 'cancelled' and reader = 'guest'")).toHaveLength(1);
  });

  it("moving gives new links, stops the old ones and is limited", async () => {
    const slots = await free(typeId, 5);
    let links = (await good(slots[0]!, { email: "g@shop.test" })).links;
    const first = links;
    // Half an hour later overlaps nothing but the booking itself, which does not stand in its own way.
    for (let i = 1; i <= 5; i++) {
      const moved = await rescheduleByToken(db, { token: links.reschedule.split("/").at(-1), start: slots[i]!, source: "10.1.1.1", origin: ORIGIN });
      if (!moved.ok) throw new Error(moved.error);
      links = moved.links;
    }
    expect(await cancelByToken(db, { token: first.cancel.split("/").at(-1), origin: ORIGIN })).toMatchObject({ ok: false });
    expect(await rescheduleByToken(db, { token: links.reschedule.split("/").at(-1), start: slots[6]!, source: "10.1.1.2", origin: ORIGIN })).toMatchObject({ ok: false, why: "limited" });
    expect(await db.query("select starts_at from calendar_events")).toEqual([{ starts_at: slots[5] }]);
    expect((await cancelByToken(db, { token: links.cancel.split("/").at(-1), origin: ORIGIN })).ok).toBe(true);
  });
});

describe("limits", () => {
  it("counts tries by address, by type and by guest", async () => {
    const slots = await free(typeId, 6);
    const same = await Promise.all(slots.slice(0, 14).map((slot) => book(slot, { source: "203.0.113.9" })));
    expect(same.filter((result) => result.ok)).toHaveLength(10);
    expect(same.filter((result) => !result.ok && result.why === "limited")).toHaveLength(4);
    const guest = await Promise.all((await free(typeId, 6)).slice(0, 8).map((slot) => book(slot, { email: "same@shop.test" })));
    expect(guest.filter((result) => result.ok)).toHaveLength(5);
    expect(await db.query("select 1 from booking_rate_limits where bucket like '%203.0.113%'")).toEqual([]); // only a fingerprint is kept
  });

  it("holds under a burst, opens again in the next window and forgets old counts", async () => {
    const rules = [{ bucket: "look:x", seconds: 600, max: 20 }];
    const now = new Date("2026-01-01T00:00:00Z");
    const burst = await Promise.all(Array.from({ length: 50 }, () => withinRate(db, ACCOUNT, rules, now)));
    expect(burst.filter(Boolean)).toHaveLength(20);
    expect(await withinRate(db, ACCOUNT, rules, new Date(now.getTime() + 600_000))).toBe(true);
    expect(await withinRate(db, ACCOUNT, rules, new Date(now.getTime() + 3 * DAY_MS))).toBe(true);
    expect(await db.query("select 1 from booking_rate_limits")).toHaveLength(1);
  });

  it("treats one IPv6 network as one address, and tells accounts apart", () => {
    const print = (address: string, account = "a") => sourceFingerprint(account, address);
    expect(print("2001:db8:1:2::1")).toBe(print("2001:DB8:1:2:ffff:ffff:ffff:ffff"));
    expect(print("2001:db8:1:2::1")).not.toBe(print("2001:db8:1:3::1"));
    expect(print("2001:db8::1")).toBe(print("2001:db8:0:0:5::"));
    expect(print("::ffff:10.0.0.1")).toBe(print("10.0.0.1"));
    expect(print("10.0.0.1")).not.toBe(print("10.0.0.1", "b"));
  });
});

describe("the host", () => {
  it("sees, moves and cancels a booking, and the guest is told", async () => {
    const slots = await free();
    await good(slots[0]!, { email: "g@shop.test", name: "Gina" });
    const { bookings } = await listBookings(db, ACCOUNT, { view: "upcoming", query: "gin" });
    expect(bookings).toHaveLength(1);
    const id = bookings[0]!.id;
    expect(bookings[0]!.seen).toBe(false);
    await markBookingSeen(db, ACCOUNT, id);
    await drain();
    // The event cannot be moved or deleted behind the guest's back.
    expect(await deleteCalendarEvent(db, ACCOUNT, bookings[0]!.eventId!)).toMatchObject({ ok: false });
    expect(await hostMoveBooking(db, "acct_invented", id, { start: slots[4]!, origin: ORIGIN })).toMatchObject({ ok: false });
    expect(await hostMoveBooking(db, ACCOUNT, id, { start: slots[4]!, origin: ORIGIN })).toMatchObject({ ok: true });
    await drain();
    expect(await hostCancelBooking(db, "acct_invented", id, { reason: "", origin: ORIGIN })).toMatchObject({ ok: false });
    expect(await hostCancelBooking(db, ACCOUNT, id, { reason: "I am ill", origin: ORIGIN })).toMatchObject({ ok: true });
    expect(await hostCancelBooking(db, ACCOUNT, id, { reason: "", origin: ORIGIN })).toMatchObject({ ok: false });
    await drain();
    const guest = (await mails()).filter((mail) => mail.to === "g@shop.test");
    expect(guest.map((mail) => mail.subject)).toEqual(["Booked: Call with Jo", "New time: Call with Jo", "Cancelled: Call with Jo"]);
    expect(guest[2]!.body).toContain("Message from Jo: I am ill");
    expect(guest[2]!.body).toContain(`${ORIGIN}/book/joan/call`);
    const detail = (await getBooking(db, ACCOUNT, id))!;
    expect(detail.history.map((entry) => `${entry.what} ${entry.who}`)).toEqual(["booked guest", "moved host", "cancelled host"]);
    expect(await getBooking(db, "acct_invented", id)).toBeNull();
  });

  it("keeps bookings when their type is deleted, and refuses two pages with one address", async () => {
    const slots = await free();
    const made = await good(slots[0]!);
    await deleteBookingType(db, ACCOUNT, typeId);
    expect((await listBookings(db, ACCOUNT, { view: "upcoming" })).bookings).toMatchObject([{ typeName: "Call", typeId: null }]);
    expect(await rescheduleByToken(db, { token: made.links.reschedule.split("/").at(-1), start: slots[1]!, source: "1.1.1.1", origin: ORIGIN })).toMatchObject({ ok: false, why: "not_found" });
    expect((await cancelByToken(db, { token: made.links.cancel.split("/").at(-1), origin: ORIGIN })).ok).toBe(true);
    await db.query("insert into users (id, email) values ('user_two', 'two@x.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_two', 'user_two', 'sandbox', 'two@x.test')");
    expect(await saveBookingPage(db, "acct_two", page)).toMatchObject({ ok: false });
    expect(await saveBookingPage(db, "acct_two", { ...page, handle: "cancel" })).toMatchObject({ ok: false });
  });
});

describe("whoever published a type", () => {
  const MIA = { userId: "user_mia", name: "Mia", email: "mia@team.test", accountId: ACCOUNT, role: "member", policy: DEFAULT_POLICY };
  const setRole = (role: string) => db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_mia', $1, $2) on conflict (user_id, mailbox_id) do update set role = excluded.role", [ACCOUNT, role]);
  const token = (path: string) => path.split("/").at(-1);
  beforeEach(async () => {
    await db.query("insert into users (id, email) values ('user_mia', 'mia@team.test') on conflict do nothing");
    await setRole("member");
    await withActor(MIA, () => saveType({}, typeId));
  });

  it.each([
    ["leaves the mailbox", () => db.query("delete from mailbox_members where user_id = 'user_mia'")],
    ["may only look", () => setRole("viewer")],
    ["is deleted", () => db.query("delete from users where id = 'user_mia'")],
    ["may not send any more", () => db.query("insert into team_settings (mail_account_id, send_by) values ($1, 'admin')", [ACCOUNT])],
  ])("%s: the page, new times and the waiting emails stop, until someone who may takes it over; a guest can still cancel", async (_name, lose) => {
    const [first, second, third] = await free();
    const made = await good(first!, { email: "g@shop.test" });
    const queued = (await db.query("select count(*)::int as n from booking_emails where status = 'queued'"))[0]!.n;
    expect(queued).toBe(2);
    await lose();
    expect([await findPublicPage(db, "joan"), await findPublicType(db, "joan", "call")]).toEqual([null, null]);
    expect(await book(second!)).toMatchObject({ ok: false, why: "not_found" });
    expect(await rescheduleByToken(db, { token: token(made.links.reschedule), start: second!, source: "1.1.1.1", origin: ORIGIN })).toMatchObject({ ok: false, why: "not_found" });
    expect((await cancelByToken(db, { token: token(made.links.cancel), origin: ORIGIN })).ok).toBe(true);
    expect(await db.query("select status, cancelled_by from bookings")).toEqual([{ status: "cancelled", cancelled_by: "guest" }]);
    expect((await listBookingTypes(db, ACCOUNT))[0]).toMatchObject({ enabled: true, stopped: true });
    await drain();
    expect(await mails()).toEqual([]);
    expect(await db.query("select distinct status, body from booking_emails")).toEqual([{ status: "skipped", body: null }]);
    // The owner switches it on again: now it rests on them.
    expect(await switchBookingType(db, ACCOUNT, typeId, true)).toBe(true);
    expect((await findPublicPage(db, "joan"))?.types).toEqual([{ slug: "call", name: "Call", description: "", minutes: 30, location: "By phone" }]);
    const again = await good(third!, { email: "h@shop.test" });
    expect((await cancelByToken(db, { token: token(again.links.cancel), origin: ORIGIN })).ok).toBe(true);
    await drain();
    expect((await mails()).filter((mail) => mail.to === "h@shop.test").map((mail) => mail.subject)).toContain("Cancelled: Call with Jo");
    expect((await mails()).filter((mail) => mail.to === "g@shop.test")).toEqual([]);
  });

  it("shows only the types someone still stands behind", async () => {
    await saveType({ name: "Owner's", slug: "owners" });
    await setRole("viewer");
    expect((await findPublicPage(db, "joan"))?.types.map((type) => type.slug)).toEqual(["owners"]);
  });

  it("a guest cannot move a booking into a type that is switched off, but can still cancel", async () => {
    const [first, second] = await free();
    const made = await good(first!);
    await switchBookingType(db, ACCOUNT, typeId, false);
    expect((await bookingByToken(db, token(made.links.reschedule), "reschedule"))?.type).toBeNull();
    expect(await rescheduleByToken(db, { token: token(made.links.reschedule), start: second!, source: "1.1.1.1", origin: ORIGIN })).toMatchObject({ ok: false, why: "not_found" });
    expect((await cancelByToken(db, { token: token(made.links.cancel), origin: ORIGIN })).ok).toBe(true);
  });
});
