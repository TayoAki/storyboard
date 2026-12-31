import { describe, expect, it } from "vitest";
import {
  bucketed, changeOf, conversationWaits, daysIn, dayStart, formatDuration, isPublicMailDomain, nextReportRun, periodDays, quantile, recentSpans, REPLY_BUCKETS, reportCsv, reportEmail, spreadOf, weekStart, workClock,
  workingHoursProblem, type WaitMessage, type WorkingHours,
} from "../src";

const at = (text: string) => new Date(text.length === 16 ? `${text}:00Z` : text);
let n = 0;
const from = (person: string, time: string, extra: Partial<WaitMessage> = {}): WaitMessage => ({ id: `m${++n}`, at: at(time), outbound: false, kind: "person", person, recipients: [], ccOnly: false, ...extra });
const me = (to: string | string[], time: string, extra: Partial<WaitMessage> = {}): WaitMessage => ({ id: `m${++n}`, at: at(time), outbound: true, kind: "person", person: "", recipients: [to].flat(), ccOnly: false, ...extra });
/** "you ann@a.test 90" = answered after 90 minutes; "open" and "lapsed" as they are. */
const waits = (...messages: WaitMessage[]) =>
  conversationWaits(messages, isPublicMailDomain).map((w) => `${w.side} ${w.person} ${w.repliedAt ? (w.repliedAt.getTime() - w.openedAt.getTime()) / 60_000 : w.lapsed ? "lapsed" : "open"}`);

const ANN = "ann@acme.test", BOB = "bob@acme.test", CAT = "cat@other.test", GIL = "gil@gmail.com", HAL = "hal@gmail.com";

describe("who had to answer whom", () => {
  it("one question and one answer; the answer starts the other side's wait", () => {
    expect(waits(from(ANN, "2026-03-02T09:00"), me(ANN, "2026-03-02T10:30"))).toEqual(["you ann@acme.test 90", "them ann@acme.test open"]);
  });
  it("runs from the first unanswered email, whichever order the messages arrive in", () => {
    const list = [me(ANN, "2026-03-02T12:00"), from(ANN, "2026-03-02T11:00"), from(ANN, "2026-03-02T09:00")];
    expect(waits(...list)).toEqual(["you ann@acme.test 180", "them ann@acme.test open"]);
    expect(waits(...[...list].reverse())).toEqual(["you ann@acme.test 180", "them ann@acme.test open"]);
  });
  it("a reminder from you does not restart their time", () => {
    expect(waits(me(ANN, "2026-03-02T09:00"), me(ANN, "2026-03-04T09:00"), from(ANN, "2026-03-04T10:00"))).toEqual(["them ann@acme.test 2940", "you ann@acme.test open"]);
  });
  it("forwarding to somebody else is not an answer, and their answer is not the first person's", () => {
    expect(waits(from(ANN, "2026-03-02T09:00"), me(CAT, "2026-03-02T10:00"), from(CAT, "2026-03-02T11:00"), me(ANN, "2026-03-02T12:00"))).toEqual(["you ann@acme.test 180", "them cat@other.test 60", "them ann@acme.test open"]);
    expect(waits(me(CAT, "2026-03-02T10:00"), from(ANN, "2026-03-02T11:00"))).toEqual(["them cat@other.test open", "you ann@acme.test open"]);
  });
  it("a colleague at the same company can answer or be answered, but not at a public mail service", () => {
    expect(waits(me(ANN, "2026-03-02T09:00"), from(BOB, "2026-03-02T09:20"))).toEqual(["them bob@acme.test 20", "you bob@acme.test open"]);
    expect(waits(me(GIL, "2026-03-02T09:00"), from(HAL, "2026-03-02T09:20"))).toEqual(["them gil@gmail.com open", "you hal@gmail.com open"]);
  });
  it("several people: one answer ends the wait once, for the one who wrote first", () => {
    expect(waits(from(ANN, "2026-03-02T09:00"), from(CAT, "2026-03-02T09:30"), me([CAT, ANN], "2026-03-02T10:00"))).toEqual(["you ann@acme.test 60", "them cat@other.test open"]);
    expect(waits(from(ANN, "2026-03-02T09:00"), from(CAT, "2026-03-02T09:30"), me([CAT], "2026-03-02T10:00"))[0]).toBe("you ann@acme.test 60");
  });
  it("only under Cc does not start your clock, but it can answer you", () => {
    expect(waits(from(ANN, "2026-03-02T09:00", { ccOnly: true }))).toEqual([]);
    expect(waits(me(ANN, "2026-03-02T08:00"), from(ANN, "2026-03-02T09:00", { ccOnly: true }))).toEqual(["them ann@acme.test 60"]);
  });
  it("a sign-off ends a wait but does not start one", () => {
    expect(waits(from(ANN, "2026-03-02T09:00"), me(ANN, "2026-03-02T10:00"), from(ANN, "2026-03-02T11:00", { closing: true }))).toEqual(["you ann@acme.test 60", "them ann@acme.test 60"]);
    expect(waits(from(ANN, "2026-03-02T09:00"), from(ANN, "2026-03-02T09:30", { closing: true }), me(ANN, "2026-03-02T10:00", { closing: true }))).toEqual(["you ann@acme.test 60"]);
  });
  it("automatic mail, mailings and notes to yourself neither start nor end anything", () => {
    expect(waits(me(ANN, "2026-03-02T09:00"), from(ANN, "2026-03-02T09:01", { kind: "automatic" }), from(ANN, "2026-03-02T11:00"))).toEqual(["them ann@acme.test 120", "you ann@acme.test open"]);
    expect(waits(from(ANN, "2026-03-02T09:00"), me(ANN, "2026-03-02T09:01", { kind: "automatic" }))).toEqual(["you ann@acme.test open"]);
    expect(waits(from("news@shop.test", "2026-03-02T09:00", { kind: "list" }), me([], "2026-03-02T09:01", { kind: "self" }))).toEqual([]);
  });
  it("thirty days of silence end a wait unanswered; exactly thirty do not", () => {
    expect(waits(from(ANN, "2026-01-01T09:00"), from(ANN, "2026-01-31T09:01"), me(ANN, "2026-01-31T10:01"))).toEqual(["you ann@acme.test lapsed", "you ann@acme.test 60", "them ann@acme.test open"]);
    expect(waits(from(ANN, "2026-01-01T09:00"), from(ANN, "2026-01-31T09:00"), me(ANN, "2026-01-31T10:00"))[0]).toBe(`you ann@acme.test ${30 * 1440 + 60}`);
    // Late, but an answer all the same: nobody wrote in between.
    expect(waits(from(ANN, "2026-01-01T09:00"), me(ANN, "2026-03-02T09:00"))[0]).toBe(`you ann@acme.test ${60 * 1440}`);
  });
});

describe("middle and spread", () => {
  it("matches a calculation by hand", () => {
    // Sorted: 1 2 3 4 5 6 7 8 9 100. Positions 4.5, 2.25, 6.75 and 8.1 of 0..9.
    const spread = spreadOf([100, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect([spread.median, spread.low, spread.high]).toEqual([5.5, 3.25, 7.75]);
    expect(spread.most).toBeCloseTo(9 + 0.1 * 91);
    expect(quantile([3], 0.9)).toBe(3);
    expect(quantile([], 0.5)).toBeNull();
  });
  it("says nothing below ten, or below five for one person", () => {
    expect(spreadOf([1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual({ n: 9, enough: false, median: null, low: null, high: null, most: null });
    expect(spreadOf([1, 2, 3, 4, 5], 5).median).toBe(3);
    expect(spreadOf([], 0).enough).toBe(false);
  });
  it("buckets by their upper edge, and percentages only on a real base", () => {
    expect(bucketed([899, 900, 3600, 86_400, 9e9], REPLY_BUCKETS).map((bucket) => bucket.value)).toEqual([1, 1, 1, 0, 1, 0, 1]);
    expect(changeOf(30, 20)).toEqual({ diff: 10, percent: 50 });
    expect(changeOf(3, 1)).toEqual({ diff: 2, percent: null });
  });
  it("writes times in words", () => {
    expect([30, 60, 3599, 3600, 8100, 36_600, 172_800, 187_200, 1_000_000].map((s) => formatDuration(s))).toEqual(["under 1 min", "1 min", "1 h", "1 h", "2 h 15 min", "10 h", "2 days", "2 days 4 h", "11 days"]);
    expect(formatDuration(187_200, true)).toBe("52 h");
  });
  it("keeps spreadsheets from running text", () => {
    expect(reportCsv(["a", "b"], [["=1+1", -5], ['say "hi", x', null], [" @cmd", 0]])).toBe(`a,b\r\n'=1+1,-5\r\n"say ""hi"", x",\r\n' @cmd,0\r\n`);
  });
});

const BERLIN: WorkingHours = { timezone: "Europe/Berlin", days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };
const worked = (hours: WorkingHours, a: string, b: string) => workClock(hours, at(a), at(b))(at(a), at(b)) / 3600;

describe("working time", () => {
  it("Friday 16:00 to Monday 10:00 in winter is two hours", () => {
    expect(worked(BERLIN, "2026-01-09T15:00", "2026-01-12T09:00")).toBe(2);
  });
  it("across the clock change in March, when Monday 10:00 is 08:00 UTC", () => {
    // Clocks go forward on Sunday 29 March 2026. Friday 16:00 is 15:00 UTC.
    expect(worked(BERLIN, "2026-03-27T15:00", "2026-03-30T08:00")).toBe(2);
    expect(worked(BERLIN, "2026-10-23T14:00", "2026-10-26T09:00")).toBe(2); // and back on 25 October
  });
  it("a night shift on the nights the clocks change is an hour shorter or longer", () => {
    const night: WorkingHours = { timezone: "Europe/Berlin", days: [0], start: "01:00", end: "05:00" };
    expect(worked(night, "2026-03-28T20:00", "2026-03-29T20:00")).toBe(3);
    expect(worked(night, "2026-10-24T20:00", "2026-10-25T20:00")).toBe(5);
  });
  it("outside working hours nothing passes, and a whole week is forty hours", () => {
    expect(worked(BERLIN, "2026-01-10T10:00", "2026-01-11T20:00")).toBe(0);
    expect(worked(BERLIN, "2026-01-05T00:00", "2026-01-12T00:00")).toBe(40);
    expect(worked(BERLIN, "2026-01-05T17:30", "2026-01-05T20:00")).toBe(0);
  });
  it("one clock measures many answers the same way as one at a time", () => {
    const clock = workClock(BERLIN, at("2026-01-01T00:00"), at("2026-12-31T00:00"));
    for (let i = 0; i < 300; i++) {
      const a = Date.UTC(2026, 0, 2) + i * 9.7 * 3600_000, b = a + (i % 37) * 3.3 * 3600_000;
      expect(clock(a, b)).toBe(workClock(BERLIN, new Date(a), new Date(b))(a, b));
    }
  });
  it("refuses hours that make no sense", () => {
    expect(workingHoursProblem({ ...BERLIN, start: "17:00", end: "09:00" })).toMatch(/later/);
    expect(workingHoursProblem({ ...BERLIN, days: [] })).toMatch(/day/);
    expect(workingHoursProblem({ ...BERLIN, timezone: "Mars/Base" })).toMatch(/zone/);
    expect(workingHoursProblem(BERLIN)).toBeNull();
  });
});

describe("periods", () => {
  const now = at("2026-03-31T22:30"); // 1 April 00:30 in Berlin
  it("are whole local days", () => {
    expect(periodDays("last_7", "Europe/Berlin", now)).toEqual({ from: "2026-03-26", to: "2026-04-01" });
    expect(periodDays("last_month", "Europe/Berlin", now)).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    expect(periodDays("last_month", "UTC", now)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodDays("last_week", "UTC", now)).toEqual({ from: "2026-03-23", to: "2026-03-29" });
    expect(weekStart("2026-03-29")).toBe("2026-03-23");
    expect(daysIn({ from: "2026-02-27", to: "2026-03-02" })).toEqual(["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]);
  });
  it("the day the clocks go forward has 23 hours", () => {
    expect((dayStart("2026-03-30", "Europe/Berlin").getTime() - dayStart("2026-03-29", "Europe/Berlin").getTime()) / 3600_000).toBe(23);
  });
  it("recent weeks and months end with the running one", () => {
    expect(recentSpans("month", 3, "UTC", now)).toEqual([{ from: "2026-01-01", to: "2026-01-31", finished: true }, { from: "2026-02-01", to: "2026-02-28", finished: true }, { from: "2026-03-01", to: "2026-03-31", finished: false }]);
    expect(recentSpans("week", 2, "UTC", now).map((span) => span.from)).toEqual(["2026-03-23", "2026-03-30"]);
  });
  it("the next send keeps its wall-clock time across a clock change", () => {
    const weekly = { every: "week" as const, weekday: 1, monthDay: 1, time: "08:00" };
    expect(nextReportRun(weekly, "Europe/Berlin", at("2026-03-23T07:00"))).toEqual({ day: "2026-03-30", runAt: at("2026-03-30T06:00") });
    expect(nextReportRun(weekly, "Europe/Berlin", at("2026-03-23T06:59"))).toEqual({ day: "2026-03-23", runAt: at("2026-03-23T07:00") });
    expect(nextReportRun({ ...weekly, every: "month", monthDay: 28 }, "UTC", at("2026-01-28T09:00"))?.day).toBe("2026-02-28");
    expect(nextReportRun({ ...weekly, every: "off" }, "UTC", now)).toBeNull();
    expect(nextReportRun(weekly, "UTC", at("2026-03-23T07:00"), "2026-03-23")?.day).toBe("2026-03-30");
  });
});

it("a report email keeps every entry on its own line, whatever a name contains", () => {
  const { subject, text } = reportEmail({ name: "Weekly\nBcc: x@evil.test", period: "Last week", coverage: ["Covers all."], empty: false, blocks: [{ id: "people", title: "Top people", lines: [], table: { head: ["Person", "Received"], rows: [["Eve\r\n- Fake: 1", "3"]] } }] });
  expect(subject).toBe("Weekly Bcc: x@evil.test: Last week");
  expect(text).toContain("- Eve - Fake: 1: 3 received");
});
