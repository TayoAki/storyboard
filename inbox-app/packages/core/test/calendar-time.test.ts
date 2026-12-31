import { describe, expect, it } from "vitest";
import {
  describeRepeat, findOccurrence, freeSlots, formatRepeat, instantAt, monthGrid, occurrences, offsetLabel, overlapsBusy, parseRepeat, rangeLabel, repeatEnds, spreadSlots, startOfDay, wallParts, weekHoursProblem,
  zoneChanges, zoneOffset, type EventTimes, type WeekHours,
} from "../src/index";

const at = (day: string, time: string, zone: string) => instantAt(day, time, zone).toISOString();
const timed = (day: string, from: string, to: string, timezone: string, repeat: string | null = null, exdates: string[] = []): EventTimes => ({
  allDay: false, startsAt: instantAt(day, from, timezone), endsAt: instantAt(day, to, timezone), startDate: null, endDate: null, timezone, repeat, exdates,
});
const wholeDay = (startDate: string, endDate: string, repeat: string | null = null, exdates: string[] = []): EventTimes => ({
  allDay: true, startsAt: startOfDay(startDate, "UTC"), endsAt: startOfDay(endDate, "UTC"), startDate, endDate, timezone: "UTC", repeat, exdates,
});
const between = (from: string, to: string) => [new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`)] as const;
const walls = (event: EventTimes, from: string, to: string, zone = event.timezone) => occurrences(event, ...between(from, to), zone).map((one) => { const wall = wallParts(one.start, zone); return `${wall.day} ${wall.time}`; });

describe("wall-clock times", () => {
  it("turns a clock reading into an instant, in zones with and without whole-hour offsets", () => {
    expect(at("2026-01-15", "09:00", "Europe/Madrid")).toBe("2026-01-15T08:00:00.000Z");
    expect(at("2026-07-15", "09:00", "Europe/Madrid")).toBe("2026-07-15T07:00:00.000Z");
    expect(at("2026-07-15", "09:00", "Asia/Kolkata")).toBe("2026-07-15T03:30:00.000Z");
    expect(at("2026-07-15", "09:00", "Asia/Kathmandu")).toBe("2026-07-15T03:15:00.000Z");
    expect(at("2026-07-15", "00:00", "Pacific/Kiritimati")).toBe("2026-07-14T10:00:00.000Z");
    expect(at("2026-07-15", "24:00", "Pacific/Pago_Pago")).toBe("2026-07-16T11:00:00.000Z");
    expect(zoneOffset(new Date("2026-01-01T00:00:00Z"), "Australia/Eucla")).toBe((8 * 60 + 45) * 60_000);
  });

  it("moves a skipped time forward and takes the first of a repeated one", () => {
    // Madrid: 29 March 2026 02:00 -> 03:00, 25 October 2026 03:00 -> 02:00.
    expect(at("2026-03-29", "02:30", "Europe/Madrid")).toBe("2026-03-29T01:30:00.000Z"); // reads 03:30
    expect(at("2026-10-25", "02:30", "Europe/Madrid")).toBe("2026-10-25T00:30:00.000Z"); // the first 02:30
    // New York: 8 March and 1 November 2026.
    expect(at("2026-03-08", "02:30", "America/New_York")).toBe("2026-03-08T07:30:00.000Z");
    expect(at("2026-11-01", "01:30", "America/New_York")).toBe("2026-11-01T05:30:00.000Z");
    // Lord Howe Island moves by half an hour: 5 April 2026 02:00 -> 01:30.
    expect(at("2026-04-05", "01:45", "Australia/Lord_Howe")).toBe("2026-04-04T14:45:00.000Z");
    expect(at("2026-10-04", "02:15", "Australia/Lord_Howe")).toBe("2026-10-03T15:45:00.000Z"); // reads 02:45
    // Beirut and Santiago change at midnight, so a day may not begin at 00:00.
    expect(wallParts(startOfDay("2026-09-06", "America/Santiago"), "America/Santiago")).toMatchObject({ day: "2026-09-06", time: "01:00" });
  });

  it("round-trips every quarter hour of a year in several zones, except the hour that is skipped", () => {
    for (const zone of ["Europe/London", "America/St_Johns", "Asia/Kathmandu", "Pacific/Chatham"]) {
      for (let time = Date.UTC(2026, 0, 1); time < Date.UTC(2027, 0, 1); time += 45 * 60_000 * 13) {
        const wall = wallParts(time, zone);
        const back = instantAt(wall.day, wall.time, zone).getTime();
        const same = back === time || wallParts(back, zone).time === wall.time;
        expect(same, `${zone} ${new Date(time).toISOString()}`).toBe(true);
      }
    }
  });

  it("finds the clock changes of a year and names offsets", () => {
    const changes = zoneChanges("Europe/Madrid", ...between("2026-01-01", "2027-01-01"));
    expect(changes.map((change) => change.at.toISOString())).toEqual(["2026-03-29T01:00:00.000Z", "2026-10-25T01:00:00.000Z"]);
    expect(zoneChanges("Asia/Kolkata", ...between("2026-01-01", "2027-01-01"))).toEqual([]);
    expect(offsetLabel(new Date("2026-01-01T00:00:00Z"), "America/St_Johns")).toBe("UTC−03:30");
    expect(rangeLabel(new Date("2026-12-31T22:30:00Z"), new Date("2026-12-31T23:30:00Z"), "Europe/Madrid")).toBe("Thu 31 Dec 2026, 23:30 to Fri 1 Jan 2027, 00:30");
  });

  it("draws a month in whole weeks", () => {
    const monday = monthGrid("2026-02-14", 1);
    expect([monday[0], monday.at(-1), monday.length]).toEqual(["2026-01-26", "2026-03-01", 35]);
    expect(monthGrid("2026-02-14", 0).length).toBe(28);
  });
});

describe("repeating events", () => {
  it("keeps the wall-clock time when the clocks change", () => {
    const weekly = timed("2026-03-19", "09:00", "10:00", "Europe/Madrid", "FREQ=WEEKLY");
    expect(walls(weekly, "2026-03-15", "2026-04-10")).toEqual(["2026-03-19 09:00", "2026-03-26 09:00", "2026-04-02 09:00", "2026-04-09 09:00"]);
    // The instants move by an hour.
    expect(occurrences(weekly, ...between("2026-03-25", "2026-04-03"), "UTC").map((one) => one.start.toISOString())).toEqual(["2026-03-26T08:00:00.000Z", "2026-04-02T07:00:00.000Z"]);
    // Seen from a zone that changes on another date.
    expect(walls(weekly, "2026-03-25", "2026-04-03", "America/New_York")).toEqual(["2026-03-26 04:00", "2026-04-02 03:00"]);
    expect(walls(timed("2026-10-01", "08:30", "09:00", "Asia/Kathmandu", "FREQ=DAILY;COUNT=3"), "2026-09-01", "2026-12-01")).toEqual(["2026-10-01 08:30", "2026-10-02 08:30", "2026-10-03 08:30"]);
  });

  it("handles a daily event in the hour that is skipped, and in the one that happens twice", () => {
    const early = timed("2026-03-28", "02:30", "03:00", "Europe/Madrid", "FREQ=DAILY;COUNT=3");
    expect(walls(early, "2026-03-01", "2026-04-10")).toEqual(["2026-03-28 02:30", "2026-03-29 03:30", "2026-03-30 02:30"]);
    const late = occurrences(timed("2026-10-24", "02:30", "03:00", "Europe/Madrid", "FREQ=DAILY;COUNT=3"), ...between("2026-10-20", "2026-11-01"), "UTC");
    expect(late.map((one) => one.start.toISOString())).toEqual(["2026-10-24T00:30:00.000Z", "2026-10-25T00:30:00.000Z", "2026-10-26T01:30:00.000Z"]);
    // Every occurrence lasts as long as the first.
    expect(new Set(late.map((one) => one.end.getTime() - one.start.getTime()))).toEqual(new Set([30 * 60_000]));
  });

  it("understands the usual rules", () => {
    const run = (day: string, repeat: string, from: string, to: string) => walls(timed(day, "10:00", "11:00", "UTC", repeat), from, to).map((text) => text.slice(0, 10));
    expect(run("2026-01-05", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "2026-01-01", "2026-02-04")).toEqual(["2026-01-05", "2026-01-07", "2026-01-19", "2026-01-21", "2026-02-02"]);
    expect(run("2026-01-31", "FREQ=MONTHLY", "2026-01-01", "2026-06-01")).toEqual(["2026-01-31", "2026-03-31", "2026-05-31"]); // months without a 31st are passed over
    expect(run("2026-01-31", "FREQ=MONTHLY;BYMONTHDAY=-1", "2026-01-01", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(run("2026-01-13", "FREQ=MONTHLY;BYDAY=2TU", "2026-01-01", "2026-04-01")).toEqual(["2026-01-13", "2026-02-10", "2026-03-10"]);
    expect(run("2026-01-30", "FREQ=MONTHLY;BYDAY=-1FR", "2026-01-01", "2026-04-01")).toEqual(["2026-01-30", "2026-02-27", "2026-03-27"]);
    expect(run("2026-01-30", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "2026-01-01", "2026-06-01")).toEqual(["2026-01-30", "2026-02-27", "2026-03-31", "2026-04-30", "2026-05-29"]);
    expect(run("2024-02-29", "FREQ=YEARLY", "2024-01-01", "2033-01-01")).toEqual(["2024-02-29", "2028-02-29", "2032-02-29"]);
    expect(run("2026-11-26", "FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", "2026-01-01", "2029-01-01")).toEqual(["2026-11-26", "2027-11-25", "2028-11-23"]);
    expect(run("2026-01-01", "FREQ=DAILY;UNTIL=20260103", "2025-01-01", "2027-01-01")).toEqual(["2026-01-01", "2026-01-02", "2026-01-03"]);
    expect(run("2026-01-01", "FREQ=DAILY;UNTIL=20260103T095959Z", "2025-01-01", "2027-01-01")).toEqual(["2026-01-01", "2026-01-02"]);
  });

  it("gives the same answer whether it starts at the beginning or jumps ahead", () => {
    for (const rule of ["FREQ=DAILY;INTERVAL=3", "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,SA", "FREQ=MONTHLY;INTERVAL=5", "FREQ=MONTHLY;BYDAY=3WE", "FREQ=YEARLY;INTERVAL=2"]) {
      const event = timed("2001-05-15", "23:30", "00:30", "UTC", rule);
      event.endsAt = new Date(event.startsAt.getTime() + 3_600_000);
      const all = occurrences(event, ...between("2001-01-01", "2030-01-01"), "UTC", 20_000).filter((one) => one.end > new Date("2027-02-03T00:00:00Z") && one.start < new Date("2028-02-03T00:00:00Z"));
      expect(occurrences(event, ...between("2027-02-03", "2028-02-03"), "UTC"), rule).toEqual(all);
    }
  });

  it("counts taken-out occurrences and names each one", () => {
    const event = timed("2026-03-26", "09:00", "10:00", "Europe/Madrid", "FREQ=WEEKLY;COUNT=3", ["2026-04-02T07:00:00.000Z"]);
    expect(walls(event, "2026-01-01", "2027-01-01")).toEqual(["2026-03-26 09:00", "2026-04-09 09:00"]);
    expect(findOccurrence(event, "2026-04-09T07:00:00.000Z", "UTC")).not.toBeNull();
    expect(findOccurrence(event, "2026-04-02T07:00:00.000Z", "UTC")).toBeNull();
    expect(findOccurrence(event, "2026-04-09T08:00:00.000Z", "UTC")).toBeNull();
    expect(findOccurrence(event, "rubbish", "UTC")).toBeNull();
    expect(repeatEnds(event)?.toISOString()).toBe("2026-04-09T08:00:00.000Z");
    expect(repeatEnds({ ...event, repeat: "FREQ=WEEKLY" })).toBeNull();
  });

  it("keeps an all-day event on its date in every zone", () => {
    const birthday = wholeDay("2026-03-29", "2026-03-30", "FREQ=YEARLY");
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Europe/Madrid", "Asia/Kathmandu"]) {
      const [one] = occurrences(birthday, startOfDay("2027-03-29", zone), startOfDay("2027-03-30", zone), zone);
      expect(one, zone).toMatchObject({ key: "2027-03-29", startDate: "2027-03-29", endDate: "2027-03-30" });
      expect(occurrences(birthday, startOfDay("2027-03-30", zone), startOfDay("2027-03-31", zone), zone), zone).toEqual([]);
    }
    // The day the clocks go forward is 23 hours long.
    const [short] = occurrences(birthday, ...between("2026-03-28", "2026-03-31"), "Europe/Madrid");
    expect(short!.end.getTime() - short!.start.getTime()).toBe(23 * 3_600_000);
    expect(occurrences(wholeDay("2026-12-30", "2027-01-02"), ...between("2027-01-01", "2027-01-05"), "UTC")).toHaveLength(1);
  });

  it("refuses rules it does not understand and never works without end", () => {
    for (const rule of ["FREQ=SECONDLY", "FREQ=HOURLY", "INTERVAL=2", "FREQ=DAILY;COUNT=0", "FREQ=DAILY;COUNT=999999", "FREQ=DAILY;INTERVAL=0", "FREQ=WEEKLY;BYDAY=XX", "FREQ=DAILY;BYHOUR=1", "FREQ=DAILY;COUNT=2;UNTIL=20260101",
      "FREQ=MONTHLY;BYMONTHDAY=0", "FREQ=MONTHLY;BYMONTHDAY=32", "FREQ=YEARLY;BYDAY=1MO", "FREQ=DAILY;FREQ=DAILY", "FREQ=DAILY;UNTIL=20261399", "x".repeat(600)]) expect(parseRepeat(rule).ok, rule).toBe(false);
    const started = performance.now();
    const old = timed("1970-01-01", "00:00", "01:00", "America/New_York", "FREQ=DAILY");
    expect(occurrences(old, ...between("2026-01-01", "2026-01-31"), "UTC").length).toBeGreaterThan(29);
    expect(occurrences(timed("2026-01-01", "00:00", "01:00", "UTC", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30"), ...between("2026-01-02", "2199-01-01"), "UTC")).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("reads back what it writes, and says it in words", () => {
    for (const text of ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;COUNT=5", "FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20261231", "FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1;WKST=SU", "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=29;UNTIL=20261231T120000Z"]) {
      const parsed = parseRepeat(text);
      expect(parsed.ok && formatRepeat(parsed.rule)).toBe(text);
    }
    const words = (text: string) => { const parsed = parseRepeat(text); return parsed.ok ? describeRepeat(parsed.rule) : parsed.error; };
    expect(words("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;UNTIL=20261231")).toBe("Every 2 weeks on Monday and Friday, until Thu 31 Dec 2026");
    expect(words("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).toBe("Every week on working days");
    expect(words("FREQ=MONTHLY;BYDAY=2TU")).toBe("Every month on the 2nd Tuesday");
    expect(words("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1")).toBe("Every month on the last of working days");
  });
});

describe("free times", () => {
  const hours: WeekHours = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, [{ start: "09:00", end: "12:00" }]]));
  const base = { hours, zone: "Europe/Madrid", busy: [], minutes: 60, step: 60, now: new Date("2026-01-01T00:00:00Z") };
  const local = (slots: Date[], zone: string) => slots.map((slot) => { const wall = wallParts(slot, zone); return `${wall.day.slice(5)} ${wall.time}`; });

  it("follows working hours across a clock change", () => {
    const slots = freeSlots({ ...base, now: new Date("2026-03-20T00:00:00Z"), from: new Date("2026-03-28T00:00:00Z"), to: new Date("2026-03-30T00:00:00Z") });
    expect(local(slots, "Europe/Madrid")).toEqual(["03-28 09:00", "03-28 10:00", "03-28 11:00", "03-29 09:00", "03-29 10:00", "03-29 11:00"]);
    expect(slots[0]!.toISOString()).toBe("2026-03-28T08:00:00.000Z");
    expect(slots[3]!.toISOString()).toBe("2026-03-29T07:00:00.000Z");
  });

  it("offers no time that does not exist, and none twice, when hours span the change", () => {
    const night: WeekHours = { "0": [{ start: "00:00", end: "05:00" }] };
    const spring = freeSlots({ ...base, hours: night, minutes: 30, step: 30, from: new Date("2026-03-28T20:00:00Z"), to: new Date("2026-03-30T00:00:00Z") });
    expect(spring).toHaveLength(8); // four real hours
    expect(local(spring, "Europe/Madrid")).not.toContain("03-29 02:30");
    const autumn = freeSlots({ ...base, hours: night, minutes: 30, step: 30, from: new Date("2026-10-24T20:00:00Z"), to: new Date("2026-10-26T00:00:00Z"), horizonDays: 365 });
    expect(autumn).toHaveLength(12); // six real hours
    expect(new Set(autumn.map((slot) => slot.getTime())).size).toBe(12);
  });

  it("works in zones without whole-hour offsets", () => {
    const slots = freeSlots({ ...base, zone: "Asia/Kathmandu", from: new Date("2026-05-04T00:00:00Z"), to: new Date("2026-05-05T00:00:00Z") });
    expect(slots.map((slot) => slot.toISOString())).toEqual(["2026-05-04T03:15:00.000Z", "2026-05-04T04:15:00.000Z", "2026-05-04T05:15:00.000Z"]);
  });

  it("keeps room before and after, on both sides", () => {
    const day = { from: new Date("2026-01-05T00:00:00Z"), to: new Date("2026-01-06T00:00:00Z") };
    const meeting = { start: new Date("2026-01-05T09:00:00Z"), end: new Date("2026-01-05T09:30:00Z") }; // 10:00 to 10:30 in Madrid
    const starts = (extra: object) => local(freeSlots({ ...base, minutes: 30, step: 30, ...day, ...extra }), "Europe/Madrid").map((text) => text.slice(6));
    expect(starts({ busy: [meeting] })).toEqual(["09:00", "09:30", "10:30", "11:00", "11:30"]);
    expect(starts({ busy: [meeting], after: 15 })).toEqual(["09:00", "10:30", "11:00", "11:30"]);
    expect(starts({ busy: [meeting], before: 15 })).toEqual(["09:00", "09:30", "11:00", "11:30"]);
    expect(starts({ busy: [{ ...meeting, before: 10, after: 10 }] })).toEqual(["09:00", "11:00", "11:30"]);
    expect(overlapsBusy(0, 10, 0, 0, [{ start: new Date(5), end: new Date(5) }])).toBe(false); // something without length blocks nothing
  });

  it("applies notice, horizon, days off, special hours and a daily limit", () => {
    const now = new Date("2026-01-05T08:30:00Z"); // Monday 09:30 in Madrid
    const range = { now, from: now, to: new Date("2026-01-20T00:00:00Z") };
    expect(local(freeSlots({ ...base, ...range, horizonDays: 0 }), "Europe/Madrid")).toEqual(["01-05 10:00", "01-05 11:00"]);
    expect(local(freeSlots({ ...base, ...range, horizonDays: 1, notice: 24 * 60 }), "Europe/Madrid")).toEqual(["01-06 10:00", "01-06 11:00"]);
    expect(local(freeSlots({ ...base, ...range, horizonDays: 2, notice: 240, exceptions: { "2026-01-06": [], "2026-01-07": [{ start: "20:00", end: "21:00" }] } }), "Europe/Madrid")).toEqual(["01-07 20:00"]);
    expect(local(freeSlots({ ...base, ...range, horizonDays: 2, notice: 240, perDay: { limit: 2, counts: { "2026-01-06": 2, "2026-01-07": 1 } } }), "Europe/Madrid")).toEqual(["01-07 09:00", "01-07 10:00", "01-07 11:00"]);
    expect(freeSlots({ ...base, ...range, from: new Date("2025-01-01T00:00:00Z"), to: new Date("2025-02-01T00:00:00Z") })).toEqual([]);
  });

  it("checks hours before they are used", () => {
    expect(weekHoursProblem({ "1": [{ start: "09:00", end: "24:00" }] })).toBeNull();
    for (const bad of [null, { "7": [] }, { "1": [{ start: "10:00", end: "09:00" }] }, { "1": [{ start: "9", end: "10:00" }] }, { "1": [{ start: "09:00", end: "11:00" }, { start: "10:00", end: "12:00" }] }, { "1": "x" }]) expect(weekHoursProblem(bad)).toBeTruthy();
  });

  it("suggests times spread over days", () => {
    const slots = freeSlots({ ...base, minutes: 30, step: 30, from: new Date("2026-01-05T00:00:00Z"), to: new Date("2026-01-08T00:00:00Z") });
    expect(local(spreadSlots(slots, "Europe/Madrid", 4, 30), "Europe/Madrid")).toEqual(["01-05 09:00", "01-05 11:30", "01-06 09:00", "01-07 09:00"]);
    expect(spreadSlots([], "UTC", 3, 30)).toEqual([]);
  });
});
