import { describe, expect, it } from "vitest";
import { cleanSchedule, describeDelay, describeSchedule, describeTiming, nextScheduleChange, ruleSetState, scheduleProblem, type RuleSetSchedule } from "../src";

const on = (schedule: RuleSetSchedule, at: string, timezone = "UTC") => ruleSetState({ enabled: true, schedule }, new Date(at), timezone).on;

describe("rule set schedules", () => {
  it("is on without a schedule, and off when switched off whatever the schedule says", () => {
    expect(ruleSetState({ enabled: true, schedule: null }, new Date(), "UTC")).toEqual({ on: true, why: "always" });
    expect(ruleSetState({ enabled: false, schedule: {} }, new Date(), "UTC")).toEqual({ on: false, why: "switched_off" });
  });

  it("includes the first and the last day, read in the account's time zone", () => {
    const holiday = { from: "2026-12-20", to: "2027-01-02" };
    expect(on(holiday, "2026-12-19T23:59:00Z")).toBe(false);
    expect(on(holiday, "2026-12-20T00:00:00Z")).toBe(true);
    expect(on(holiday, "2027-01-02T23:59:00Z")).toBe(true);
    expect(on(holiday, "2027-01-03T00:00:00Z")).toBe(false);
    // 23:30 UTC on the 19th is already the 20th in Warsaw, and still the 2nd in New York at 03:00 UTC on the 3rd.
    expect(on(holiday, "2026-12-19T23:30:00Z", "Europe/Warsaw")).toBe(true);
    expect(on(holiday, "2027-01-03T03:00:00Z", "America/New_York")).toBe(true);
  });

  it("reads hours as start included, end not", () => {
    const office = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };
    expect(on(office, "2027-01-04T09:00:00Z")).toBe(true); // a Monday
    expect(on(office, "2027-01-04T16:59:59Z")).toBe(true);
    expect(on(office, "2027-01-04T17:00:00Z")).toBe(false);
    expect(on(office, "2027-01-03T12:00:00Z")).toBe(false); // a Sunday
  });

  it("carries a night past midnight on the day it began", () => {
    const fridayNight = { weekdays: [5], start: "22:00", end: "06:00" };
    expect(on(fridayNight, "2027-01-01T23:00:00Z")).toBe(true); // Friday
    expect(on(fridayNight, "2027-01-02T05:59:00Z")).toBe(true); // Saturday morning
    expect(on(fridayNight, "2027-01-02T06:00:00Z")).toBe(false);
    expect(on(fridayNight, "2027-01-02T23:00:00Z")).toBe(false);
    expect(on(fridayNight, "2027-01-01T05:00:00Z")).toBe(false); // Friday morning belongs to Thursday
  });

  it("finds when it next changes, across a clock change and months ahead, or never", () => {
    const next = (schedule: RuleSetSchedule, at: string, zone = "UTC") => nextScheduleChange(schedule, new Date(at), zone)?.toISOString() ?? null;
    expect(next({ start: "09:00", end: "17:00" }, "2027-01-04T10:00:00Z")).toBe("2027-01-04T17:00:00.000Z");
    expect(next({ weekdays: [1], start: "09:00", end: "17:00" }, "2027-01-04T18:00:00Z")).toBe("2027-01-11T09:00:00.000Z");
    expect(next({ from: "2027-06-01", to: "2027-06-10" }, "2027-01-01T00:00:00Z")).toBe("2027-06-01T00:00:00.000Z");
    expect(next({ from: "2027-06-01", to: "2027-06-10" }, "2027-06-05T00:00:00Z")).toBe("2027-06-11T00:00:00.000Z");
    expect(next({ to: "2027-06-10" }, "2027-07-01T00:00:00Z")).toBeNull();
    // Clocks go forward in Warsaw on 28 March 2027.
    expect(next({ start: "09:00", end: "17:00" }, "2027-03-27T20:00:00Z", "Europe/Warsaw")).toBe("2027-03-28T07:00:00.000Z");
  });

  it("refuses what cannot work, and stores nothing for “always”", () => {
    expect(scheduleProblem({ from: "2027-02-30" })).toMatch(/real date/);
    expect(scheduleProblem({ from: "2027-02-02", to: "2027-02-01" })).toMatch(/before the first/);
    expect(scheduleProblem({ weekdays: [] })).toMatch(/at least one day/);
    expect(scheduleProblem({ start: "09:00" })).toMatch(/both/);
    expect(scheduleProblem({ start: "09:00", end: "09:00" })).toMatch(/same/);
    expect(scheduleProblem({ start: "9", end: "24:00" })).toMatch(/09:00/);
    expect(scheduleProblem({ from: "2027-02-01", weekdays: [0], start: "22:00", end: "06:00" })).toBeNull();
    expect(cleanSchedule({ weekdays: [0, 1, 2, 3, 4, 5, 6] })).toBeNull();
    expect(cleanSchedule({ weekdays: [5, 1] })).toEqual({ weekdays: [1, 5] });
  });

  it("says a schedule and a delay in plain words", () => {
    expect(describeSchedule(null)).toBe("Whenever the set is on");
    expect(describeSchedule({ weekdays: [1, 2, 3, 4, 5], start: "18:00", end: "08:00" })).toBe("Monday to Friday, 18:00 to 08:00 the next day");
    expect(describeSchedule({ weekdays: [0, 3] })).toBe("Wednesday, Sunday");
    expect(describeSchedule({ to: "2027-01-02" })).toBe("Until Sat 2 Jan 2027");
    expect([1, 90, 60, 2880].map(describeDelay)).toEqual(["1 minute", "90 minutes", "1 hour", "2 days"]);
    expect(describeTiming({ delayMinutes: 4320, cancelIf: ["starred", "replied"] })).toBe(" after 3 days, unless you replied to it or starred it by then");
    expect(describeTiming({ cancelIf: ["read"] })).toBe("");
  });
});
