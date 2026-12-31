import type { Message } from "@app/core";
import {
  answersIn, attachmentReport, binVolume, busyTimes, buildReport, categoryReport, companiesReport, compareSpans, contactReport, conversationReport, countRange, coverageLines, coverSpan, createGoal, getGoal, getReportState,
  goalProgress, inboxDays, lastTwo, peopleReport, periodRange, recordMessages, replyReport, saveReportHours, subscriptionReport, volumePerDay, waitingReport, waitOutcomes, withGaps, type Db, type ReportState,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT, OWNER, reset, setupDb } from "./harness";

/**
 * Every expected number below was worked out by hand from the times written
 * beside it. The account is in Berlin; the clocks went forward on Sunday
 * 29 March 2026 at 02:00. "Now" is Thursday 2 April 2026, 12:00 there.
 */
let db: Db;
const NOW = new Date("2026-04-02T10:00:00Z");
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => {
  await reset(db);
  await db.query("insert into account_settings (mail_account_id, timezone) values ($1, 'Europe/Berlin')", [ACCOUNT]);
  await turnOn("true", null);
});
afterAll(() => db.close());

const turnOn = async (all: string, since: string | null, caughtUp = NOW) => {
  await db.query("delete from report_state");
  await db.query("insert into report_state (mail_account_id, started_at, complete_since, complete_all, caught_up_at) values ($1, $2, $3, $4, $5)", [ACCOUNT, NOW, since, all, caughtUp]);
};
const state = async (): Promise<ReportState> => (await getReportState(db, ACCOUNT))!;
let n = 0;
/** Times are Berlin wall-clock times with their offset, as in "03-30T09:00+02". */
const msg = (thread: string, at: string, who: { from?: string; name?: string; to?: string[]; cc?: string[] }, extra: Partial<Message> = {}): Message => ({
  id: `m${String(++n).padStart(4, "0")}`, threadId: thread, from: who.from ? { email: who.from, name: who.name } : { email: OWNER }, to: who.to ?? [OWNER], cc: who.cc, subject: "x", bodyText: "x",
  receivedAt: new Date(`2026-${at}`), isOutbound: !who.from, authPass: true, attachments: [], ...extra,
});
const store = (...messages: Message[]) => recordMessages(db, { id: ACCOUNT, email: OWNER }, messages);
const range = async (period: Parameters<typeof periodRange>[2], finishedDaysOnly = false) => periodRange(ACCOUNT, await state(), period, NOW, { finishedDaysOnly });
const ANN = "ann@acme.test", BOB = "bob@acme.test", GIL = "gil@gmail.com";
const list = { headers: { listId: "x" } };

describe("which days a figure covers", () => {
  const at = (completeAll: boolean, completeSince: string | null, caughtUpAt = NOW, oldest: string | null = "2025-01-01T00:00Z") =>
    ({ completeAll, completeSince: completeSince ? new Date(completeSince) : null, caughtUpAt, timezone: "Europe/Berlin", oldest: oldest ? new Date(oldest) : null });
  const week = { from: "2026-03-27", to: "2026-04-02" };
  it("only whole days that have been read, with the rest said to be missing", () => {
    const part = coverSpan(ACCOUNT, at(false, "2026-03-29T22:30:00Z"), week, NOW); // 00:30 on the 30th in Berlin: that day is only partly known
    expect(part.covered).toEqual({ from: "2026-03-31", to: "2026-04-02" });
    expect(part.missingDays).toBe(4);
    expect(part.start.toISOString()).toBe("2026-03-30T22:00:00.000Z");
    expect(coverageLines(part, { received: 1, sent: 1204 }, 1)).toEqual(["Covers Tue 31 Mar 2026 to Thu 2 Apr 2026: 1 email received, 1,204 sent.", "4 days of the period are missing, because that mail has not been read.", "1 conversation could not be opened and is not included."]);
  });
  it("nothing read yet, and a finished scan", () => {
    expect(coverSpan(ACCOUNT, at(false, null), week, NOW)).toMatchObject({ covered: null, days: [], missingDays: 7 });
    expect(coverSpan(ACCOUNT, at(true, "2026-01-01T00:00Z"), week, NOW)).toMatchObject({ covered: week, missingDays: 0, stale: false });
    expect(coverSpan(ACCOUNT, at(true, "2026-01-01T00:00Z"), week, NOW, { finishedDaysOnly: true })).toMatchObject({ covered: { from: "2026-03-27", to: "2026-04-01" }, missingDays: 0 });
  });
  it("a new mailbox starts on the day of its first email", () => {
    expect(coverSpan(ACCOUNT, at(true, "2026-01-01T00:00Z", NOW, "2026-03-30T10:00Z"), week, NOW)).toMatchObject({ covered: { from: "2026-03-30", to: "2026-04-02" }, missingDays: 0 });
  });
  it("ends where the last check was, when that is overdue", () => {
    const old = coverSpan(ACCOUNT, at(true, "2026-01-01T00:00Z", new Date("2026-03-31T10:00Z")), week, NOW);
    expect(old).toMatchObject({ stale: true, covered: { from: "2026-03-27", to: "2026-03-31" }, missingDays: 2 });
    expect(old.end.toISOString()).toBe("2026-03-31T10:00:00.000Z");
  });
});

describe("volume and times", () => {
  it("counts by local day over the clock change", async () => {
    await store(
      msg("a", "03-28T23:59+01:00", { from: ANN }), msg("b", "03-29T00:00+01:00", { from: ANN }), msg("c", "03-29T23:59+02:00", { from: "news@x.test" }, list), msg("d", "03-30T00:00+02:00", { from: "no-reply@x.test" }),
      msg("e", "03-30T08:00+02:00", { to: [ANN, BOB] }), msg("f", "03-30T09:00+02:00", { to: [OWNER] }),
    );
    const days = await volumePerDay(db, await range("last_7"));
    expect(days.filter((day) => day.received + day.sent > 0)).toEqual([
      { day: "2026-03-28", people: 1, lists: 0, automatic: 0, received: 1, sent: 0 },
      { day: "2026-03-29", people: 1, lists: 1, automatic: 0, received: 2, sent: 0 },
      { day: "2026-03-30", people: 0, lists: 0, automatic: 1, received: 1, sent: 1 }, // one email to two people is one, and the note to oneself is none
    ]);
    expect(await countRange(db, await range("last_7"))).toEqual({ received: 4, sent: 1, people: 2, lists: 1, automatic: 1, conversations: 5 });
  });
  it("weeks say how many days they hold", () => {
    const days = Array.from({ length: 33 }, (_, i) => ({ day: new Date(Date.UTC(2026, 1, 28 + i)).toISOString().slice(0, 10), people: 1, lists: 0, automatic: 0, received: 1, sent: 0 }));
    const { by, bins } = binVolume(days); // Sat 28 Feb to Wed 1 Apr
    expect(by).toBe("week");
    expect(bins.map((bin) => [bin.from, bin.days, bin.received])).toEqual([["2026-02-28", 2, 2], ["2026-03-02", 7, 7], ["2026-03-09", 7, 7], ["2026-03-16", 7, 7], ["2026-03-23", 7, 7], ["2026-03-30", 3, 3]]);
  });
  it("compares weekdays per day, not by total, and names a busiest one only with enough mail", async () => {
    // Finished days 4 March (Wed) to 1 April (Wed), 29 days: five Wednesdays, four of every other day.
    await store(...Array.from({ length: 45 }, (_, i) => msg(`w${i}`, `03-${["04", "11", "18", "25"][i % 4]}T10:30+01:00`, { from: ANN })), ...Array.from({ length: 40 }, (_, i) => msg(`t${i}`, `03-${["05", "12", "19", "26"][i % 4]}T15:10+01:00`, { from: ANN })));
    const busy = await busyTimes(db, await range("last_30", true));
    expect(busy.byDay[2]).toMatchObject({ days: 5, received: 45, receivedPerDay: 9 });
    expect(busy.byDay[3]).toMatchObject({ days: 4, received: 40, receivedPerDay: 10 });
    expect(busy).toMatchObject({ enough: true, busiestDay: 3, busiestHour: 10 }); // Thursday per day, though Wednesday has more in all
    expect(busy.received[2]![10]).toBe(9);
    expect(await busyTimes(db, await range("last_7", true))).toMatchObject({ enough: false, busiestDay: null, busiestHour: null });
  });
  it("the hour the clocks repeat is one hour", async () => {
    await db.query("update report_state set caught_up_at = '2026-10-27T10:00Z'");
    await store(msg("a", "10-25T02:30+02:00", { from: ANN }), msg("b", "10-25T02:30+01:00", { from: ANN }));
    const busy = await busyTimes(db, periodRange(ACCOUNT, await state(), "last_7", new Date("2026-10-27T10:00Z"), { finishedDaysOnly: true }));
    expect(busy.byHour[2]!.received).toBe(2);
    expect(busy.byDay[6]).toMatchObject({ days: 1, received: 2 });
  });
});

/** Ten answers of yours to Ann in March: 10, 20, ... 100 minutes, all on working days at 10:00. And one far too late, to Bob, over the clock change. */
const answers = async () => {
  const days = ["02", "03", "04", "05", "06", "09", "10", "11", "12", "13"];
  await store(...days.flatMap((day, i) => [msg(`a${i}`, `03-${day}T10:00+01:00`, { from: ANN, name: "Ann Lee" }), msg(`a${i}`, `03-${day}T${i < 5 ? "10" : "11"}:${String(((i + 1) * 10) % 60).padStart(2, "0")}+01:00`, { to: [ANN] })]));
};

describe("response times", () => {
  it("median and spread by hand", async () => {
    await answers();
    const report = replyReport(await answersIn(db, await range("last_90"), "you", await state()), await range("last_90"), false);
    // 10..50 minutes, then 11:00, 11:10, 11:20, 11:30, 11:40 = 60..100 minutes.
    expect(report.spread).toEqual({ n: 10, enough: true, median: 55 * 60, low: 32.5 * 60, high: 77.5 * 60, most: 91 * 60 });
    expect(report.buckets.map((bucket) => bucket.value)).toEqual([1, 4, 5, 0, 0, 0, 0]);
    expect(report.weeks.filter((week) => week.spread.n > 0)).toMatchObject([{ week: "2026-03-02", spread: { n: 5, median: 30 * 60 } }, { week: "2026-03-09", spread: { n: 5, median: 80 * 60 } }]);
    expect(report.people).toMatchObject([{ person: ANN, spread: { n: 10 } }]);
    expect(await waitOutcomes(db, await range("last_90"), "you")).toEqual({ opened: 10, answered: 10 });
  });
  it("an answer counts when it was given, and working hours stop at the weekend and at the clock change", async () => {
    // Friday 27 March 16:00 (winter time) to Monday 30 March 10:00 (summer time): 65 hours by the clock, 2 of work.
    await store(msg("b", "03-27T16:00+01:00", { from: BOB }), msg("b", "03-30T10:00+02:00", { to: [BOB] }));
    const s = await state();
    const all = await range("last_30");
    expect((await answersIn(db, all, "you", s))[0]).toMatchObject({ took: 65 * 3600, day: "2026-03-30", person: BOB });
    expect(await saveReportHours(db, ACCOUNT, { useWorkingHours: true, days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" })).toEqual({ ok: true });
    expect((await answersIn(db, all, "you", await state()))[0]!.took).toBe(2 * 3600);
    expect(await answersIn(db, coverSpan(ACCOUNT, s, { from: "2026-03-23", to: "2026-03-29" }, NOW), "you", s)).toEqual([]);
    expect(await answersIn(db, all, "you", s, { domain: "acme.test" })).toHaveLength(1);
    expect(await answersIn(db, all, "you", s, { person: ANN })).toEqual([]);
  });
  it("other people's time always runs by the clock", async () => {
    await store(msg("b", "03-27T16:00+01:00", { to: [BOB] }), msg("b", "03-30T10:00+02:00", { from: BOB }));
    await saveReportHours(db, ACCOUNT, { useWorkingHours: true, days: [1], start: "09:00", end: "17:00" });
    expect((await answersIn(db, await range("last_30"), "them", await state()))[0]!.took).toBe(65 * 3600);
  });
  it("lists who is waiting, longest first, without what the user marked as done", async () => {
    await store(msg("x", "03-20T10:00+01:00", { from: ANN, name: "Ann Lee" }), msg("y", "03-10T10:00+01:00", { from: BOB }), msg("z", "01-01T10:00+01:00", { from: GIL }), msg("w", "03-25T10:00+01:00", { to: [GIL] }));
    expect(await waitingReport(db, ACCOUNT, "you", NOW)).toMatchObject({ total: 2, older: 1, list: [{ threadId: "y", person: BOB, name: null }, { threadId: "x", person: ANN, name: "Ann Lee" }] });
    expect(await waitingReport(db, ACCOUNT, "them", NOW)).toMatchObject({ total: 1, older: 0, list: [{ person: GIL }] });
    await db.query("insert into reply_threads (id, mail_account_id, thread_id, state, contact_email, subject, since, last_message_id, last_message_at) values ('r', $1, 'y', 'closed', $2, 'x', now(), 'm', '2026-03-10T09:00Z')", [ACCOUNT, BOB]);
    expect((await waitingReport(db, ACCOUNT, "you", NOW)).total).toBe(1);
    await db.query("update reply_threads set last_message_at = '2026-03-09T09:00Z'"); // closed before this email was written
    expect((await waitingReport(db, ACCOUNT, "you", NOW)).total).toBe(2);
  });
});

describe("people, companies and conversations", () => {
  it("one email to two people counts for each, and once for their company", async () => {
    await answers();
    await store(msg("g", "03-16T10:00+01:00", { to: [ANN, BOB, GIL] }), msg("g", "03-16T12:00+01:00", { from: GIL }), msg("n", "03-16T12:00+01:00", { from: "news@acme.test" }, list));
    const people = await peopleReport(db, await range("last_90"), await state());
    expect(people.total).toBe(3);
    expect(people.rows).toMatchObject([
      { email: ANN, name: "Ann Lee", received: 10, sent: 11, yours: { n: 10, median: 55 * 60 }, theirs: { n: 0 } }, { email: GIL, received: 1, sent: 1, theirs: { n: 1, enough: false } }, { email: BOB, received: 0, sent: 1 }]);
    const companies = await companiesReport(db, await range("last_90"), await state());
    expect(companies).toMatchObject({ total: 1, rows: [{ domain: "acme.test", received: 10, sent: 11, people: 2 }] });

    expect(await contactReport(db, await range("last_90"), await state(), "person", "Ann@Acme.test")).toMatchObject({ value: ANN, name: "Ann Lee", kind: null, received: 10, sent: 11, conversations: 11, yours: { median: 55 * 60 } });
    const acme = await contactReport(db, await range("last_90"), await state(), "domain", "acme.test");
    expect(acme).toMatchObject({ received: 11, sent: 11, people: [{ email: ANN, received: 10, sent: 11 }, { email: BOB }, { email: "news@acme.test" }] });
    expect(acme!.weeks.find((week) => week.week === "2026-03-16")).toEqual({ week: "2026-03-16", received: 1, sent: 1 });
    expect(await contactReport(db, await range("last_90"), await state(), "domain", "gmail.com")).toBeNull();
    expect(await contactReport(db, await range("last_90"), await state(), "person", "nobody@acme.test")).toBeNull();
  });
  it("the length of a conversation includes what came before the period, but not machines", async () => {
    await store(
      msg("long", "01-05T10:00+01:00", { from: ANN }), msg("long", "01-06T10:00+01:00", { to: [ANN] }), msg("long", "03-31T10:00+02:00", { from: ANN }), msg("long", "03-31T10:01+02:00", { from: ANN }, { headers: { autoSubmitted: "auto-replied" } }),
      msg("short", "03-31T11:00+02:00", { from: BOB }), msg("early", "01-05T10:00+01:00", { from: BOB }), msg("news", "03-31T10:00+02:00", { from: "n@x.test" }, list));
    const report = await conversationReport(db, await range("last_7"));
    expect(report).toMatchObject({ total: 2, oneWay: 1, median: 2, longest: [{ threadId: "long", messages: 3, people: 1, person: ANN }, { threadId: "short", messages: 1 }] });
    expect(report.buckets.map((bucket) => bucket.value)).toEqual([1, 0, 1, 0, 0, 0]);
  });
  it("sorts by the user's categories as they are now", async () => {
    await answers();
    await store(msg("n", "03-16T12:00+01:00", { from: BOB }));
    await db.query("insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at) values ('s1', $1, $2, 'acme.test', now(), now())", [ACCOUNT, ANN]);
    await db.query("insert into sender_categories (id, mail_account_id, name) values ('c1', $1, 'Customers')", [ACCOUNT]);
    await db.query("insert into sender_category_assignments (sender_id, mail_account_id, category_id, source) values ('s1', $1, 'c1', 'user')", [ACCOUNT]);
    expect(await categoryReport(db, await range("last_90"), await state())).toMatchObject({ received: 11, sorted: 10, rows: [{ name: "Customers", emails: 10, senders: 1, yours: { median: 55 * 60 } }, { id: null, emails: 1 }] });
  });
});

describe("mailings, files and the inbox", () => {
  it("calls a mailing new only when the month before has been read", async () => {
    await store(msg("a", "02-10T10:00+01:00", { from: "old@x.test" }, list), msg("b", "03-28T10:00+01:00", { from: "old@x.test" }, list), msg("c", "03-28T10:00+01:00", { from: "new@x.test", name: "New" }, list), msg("d", "03-31T10:00+02:00", { from: "new@x.test" }, list), msg("e", "03-31T10:00+02:00", { from: ANN }));
    const r = await range("last_7");
    const report = await subscriptionReport(db, r, new Date(0));
    expect(report).toMatchObject({ senders: 2, emails: 3, received: 4, weeks: ["2026-03-23", "2026-03-30"], list: [{ email: "new@x.test", name: "New", emails: 2, isNew: true, weekly: [1, 1] }, { email: "old@x.test", emails: 1, isNew: false, weekly: [1, 0] }] });
    expect((await subscriptionReport(db, r, new Date("2026-03-20T00:00Z"))).list[0]!.isNew).toBe(false);
  });
  it("adds up files and says when the mail service did not", async () => {
    const file = (name: string, size: number) => ({ id: name, name, type: "application/octet-stream", size });
    await store(msg("a", "03-31T10:00+02:00", { from: ANN }, { attachments: [file("a.pdf", 1000), file("b.png", 200)] }), msg("b", "03-31T11:00+02:00", { to: [ANN] }, { attachments: [file("c.pdf", 50)] }), msg("c", "03-31T12:00+02:00", { from: BOB }, { attachments: undefined }));
    expect(await attachmentReport(db, await range("last_7"))).toEqual({
      received: { emails: 1, files: 2, bytes: 1200 }, sent: { emails: 1, files: 1, bytes: 50 }, unknown: 1,
      kinds: [{ kind: "pdf", files: 2, bytes: 1050 }, { kind: "image", files: 1, bytes: 200 }], senders: [{ email: ANN, name: null, files: 2, bytes: 1200 }],
    });
  });
  it("leaves a gap for days the inbox was not measured", async () => {
    await db.query("insert into mail_inbox_days (mail_account_id, day, conversations, unread) values ($1, '2026-03-31', 12, 3), ($1, '2026-04-02', 9, 1)", [ACCOUNT]);
    const span = { from: "2026-03-31", to: "2026-04-02" };
    expect(withGaps(span, await inboxDays(db, ACCOUNT, span)).map((day) => day.value?.conversations ?? null)).toEqual([12, null, 9]);
  });
});

describe("comparing and goals", () => {
  it("compares finished months per day, and not at all when one was half read", async () => {
    await store(...Array.from({ length: 28 }, (_, i) => msg(`f${i}`, `02-${String(i + 1).padStart(2, "0")}T10:00+01:00`, { from: ANN })), ...Array.from({ length: 62 }, (_, i) => msg(`m${i}`, `03-${String((i % 28) + 1).padStart(2, "0")}T10:00+01:00`, { from: ANN })), msg("old", "01-31T10:00+01:00", { from: ANN }));
    const spans = await compareSpans(db, ACCOUNT, await state(), "month", 3, NOW);
    expect(spans.map((span) => [span.from, span.finished, span.complete, span.days, span.received, span.receivedPerDay])).toEqual([["2026-02-01", true, true, 28, 28, 1], ["2026-03-01", true, true, 31, 62, 2], ["2026-04-01", false, true, 2, 0, 0]]);
    expect(lastTwo(spans)!.now.from).toBe("2026-03-01");
    await turnOn("false", "2026-02-10T00:00Z");
    expect(lastTwo(await compareSpans(db, ACCOUNT, await state(), "month", 3, NOW))).toBeNull();
  });
  it("a response goal judges answers given, counts late conversations beside them, and needs five", async () => {
    await answers();
    await store(msg("open", "03-31T10:00+02:00", { from: BOB }), msg("fresh", "04-02T11:30+02:00", { from: BOB }));
    const made = await createGoal(db, ACCOUNT, { kind: "reply_within", name: "Quick", targetMinutes: 60, targetPercent: 80, workingHours: false, scope: "everyone", scopeValue: null });
    if (!made.ok) throw new Error();
    const progress = await goalProgress(db, ACCOUNT, await state(), (await getGoal(db, ACCOUNT, made.id))!, NOW, 6);
    expect(progress.weeks.map((week) => [week.from, week.judged, week.met, week.reached])).toEqual([
      ["2026-02-23", 0, 0, null], ["2026-03-02", 5, 5, true], ["2026-03-09", 5, 1, false], ["2026-03-16", 0, 0, null], ["2026-03-23", 0, 0, null], ["2026-03-30", 0, 0, null]]);
    expect(progress.overdue).toBe(1); // "fresh" is half an hour old
  });
  it("an inbox goal needs every counted day, and four of them", async () => {
    await db.query("insert into mail_inbox_days (mail_account_id, day, conversations, unread, capped) select $1, d, case when d = '2026-03-25' then 21 else 20 end, 0, false from unnest('{2026-03-16,2026-03-17,2026-03-18,2026-03-19,2026-03-23,2026-03-24,2026-03-25,2026-03-26,2026-03-30}'::date[]) d", [ACCOUNT]);
    const made = await createGoal(db, ACCOUNT, { kind: "inbox_below", name: "Small", targetCount: 20 });
    if (!made.ok) throw new Error();
    const progress = await goalProgress(db, ACCOUNT, await state(), (await getGoal(db, ACCOUNT, made.id))!, NOW, 3);
    expect(progress.weeks.map((week) => [week.judged, week.met, week.reached])).toEqual([[4, 4, true], [4, 3, false], [1, 1, null]]);
    expect(progress.latest).toEqual({ day: "2026-03-30", conversations: 20, capped: false });
  });
});

it("a report with little mail says so in every part instead of dressing it up", async () => {
  await store(msg("a", "03-31T10:00+02:00", { from: ANN }), msg("a", "03-31T10:05+02:00", { to: [ANN] }));
  const report = await buildReport(db, ACCOUNT, await state(), { name: "All", period: "last_30", sections: ["volume", "busy", "replies", "received", "waiting", "people", "companies", "subscriptions", "attachments", "inbox", "goals"] }, NOW);
  const text = JSON.stringify(report);
  expect(report.blocks).toHaveLength(11);
  expect(text).toContain("Not enough yet: 1 of the 10 answers needed");
  expect(text).toMatch(/Not enough yet: 1 email over 2 finished days/);
  expect(text).toContain("Not measured in this period.");
  expect(text).not.toMatch(/average|NaN|undefined/i);
});
