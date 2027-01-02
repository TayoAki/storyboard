import { describe, expect, it } from "vitest";
import { linesFromTranscript, NOTETAKER, planVisits, visitProgress, type Visit, type WantedCall } from "../src";

const now = new Date("2027-01-04T09:00:00Z");
const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
const link = "https://meet.google.com/abc-defg-hij";
const wanted = (patch: Partial<WantedCall> = {}): WantedCall => ({ ref: "r1", meetingId: "m1", link, start: inMinutes(60), end: inMinutes(90), ...patch });
const visit = (patch: Partial<Visit> = {}): Visit => ({ id: "v1", meetingId: "m1", state: "booked", link, startsAt: inMinutes(60), joinAt: inMinutes(60), ...patch });
const plan = (patch: Partial<Parameters<typeof planVisits>[0]> = {}) => planVisits({ now, wanted: [], visits: [], refused: new Set(), off: false, full: false, ...patch }).map((step) => step.do);

describe("where the notetaker goes", () => {
  it("books a wanted call once", () => {
    expect(plan({ wanted: [wanted()] })).toEqual(["book"]);
    expect(plan({ wanted: [wanted()], visits: [visit()] })).toEqual([]);
  });
  it("moves with the call, and is called off with it", () => {
    expect(plan({ wanted: [wanted({ start: inMinutes(120), end: inMinutes(150) })], visits: [visit()] })).toEqual(["move"]);
    expect(plan({ visits: [visit()] })).toEqual(["cancel"]);
    expect(plan({ wanted: [wanted()], visits: [visit()], off: true })).toEqual(["cancel"]);
  });
  it("books nothing new when the month is used up", () => {
    expect(plan({ wanted: [wanted()], full: true })).toEqual([]);
    expect(NOTETAKER.hoursPerMonth).toBeGreaterThan(0);
  });
});

describe("what became of a visit", () => {
  const after = (...codes: string[]) => visitProgress(codes.map((code) => ({ code })));
  it("follows the service's own words", () => {
    expect(after().state).toBe("booked");
    expect(after("joining_call", "in_waiting_room").state).toBe("waiting");
    expect(after("joining_call", "in_call_recording")).toMatchObject({ state: "in_call", heard: true });
    expect(after("in_waiting_room", "call_ended", "done")).toMatchObject({ state: "over", heard: false });
  });
});

describe("the words", () => {
  const word = (text: string, at: number) => ({ text, start_timestamp: { relative: at }, end_timestamp: { relative: at + 0.4 } });
  it("come in order, with the person's own marked", () => {
    const lines = linesFromTranscript([{ participant: { name: "Me Myself" }, words: [word("Good.", 5)] }, { participant: { name: "Nora Vale" }, words: [word("Oak", 1), word("then.", 1.5)] }], { email: "me@mycompany.test", name: "Me Myself" });
    expect(lines.map((line) => [line.track, line.text])).toEqual([["them", "Oak then."], ["me", "Good."]]);
  });
  it("are empty for anything unreadable", () => {
    for (const bad of [null, "x", {}, [null], [{ words: "x" }]]) expect(linesFromTranscript(bad, { email: "", name: "" })).toEqual([]);
  });
});
