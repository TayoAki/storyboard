import { describe, expect, it } from "vitest";
import { callLink, checkNotes, clock, createResampler, Cutter, lengthLabel, offersRecording, linesInParts, RATE, toWav, transcriptText, turnsOf, withoutEcho, type Line, type Piece } from "../src";

const line = (track: Line["track"], atMs: number, text: string, longMs = 2_000, speaker = ""): Line => ({ track, atMs, longMs, text, speaker });
const noise = (ms: number, loud: number) => Float32Array.from({ length: (RATE * ms) / 1_000 }, (_, i) => loud * Math.sin(i / 5));
const joined = (...parts: Float32Array[]) => { const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out; };
function cut(sound: Float32Array, block = 700): Piece[] {
  const out: Piece[] = [];
  const cutter = new Cutter((piece) => out.push(piece));
  for (let at = 0; at < sound.length; at += block) cutter.add(sound.slice(at, at + block));
  cutter.end();
  return out;
}

describe("cutting the sound", () => {
  it("gives the stretches of talking with their place, and no silence", () => {
    const pieces = cut(joined(noise(3_000, 0.0005), noise(2_000, 0.2), noise(2_000, 0.0005), noise(1_800, 0.2), noise(5_000, 0.0005)));
    expect(pieces).toHaveLength(2);
    expect(pieces[0]!.atMs).toBeGreaterThan(2_600);
    expect(pieces[0]!.atMs).toBeLessThanOrEqual(3_000);
    expect(pieces[1]!.atMs).toBeGreaterThan(6_600);
    expect(pieces[1]!.longMs).toBeLessThan(2_600);
    expect(cut(noise(10_000, 0.0008))).toEqual([]);
  });
  it("keeps a short answer together with what follows, and cuts a monologue at 30 seconds without losing any of it", () => {
    expect(cut(joined(noise(400, 0.2), noise(500, 0.0005), noise(2_000, 0.2)))).toHaveLength(1);
    const long = cut(noise(65_000, 0.2));
    expect(long.length).toBeGreaterThanOrEqual(2);
    expect(long.every((piece) => piece.longMs <= 30_000)).toBe(true);
  });
  it("keeps time through a pause", () => {
    const out: Piece[] = [];
    const cutter = new Cutter((piece) => out.push(piece));
    cutter.add(noise(2_000, 0.2));
    cutter.skip(60_000);
    cutter.add(noise(2_000, 0.2));
    cutter.end();
    expect(out.map((piece) => Math.round(piece.atMs / 1_000))).toEqual([0, 62]);
  });
  it("resamples in blocks to the same length as in one go", () => {
    for (const from of [44_100, 48_000, 16_000]) {
      const resample = createResampler(from);
      let count = 0;
      for (let i = 0; i < 100; i++) count += resample(new Float32Array(from / 100)).length;
      expect(Math.abs(count - RATE)).toBeLessThan(3);
    }
  });
  it("writes a sound file", () => {
    const wav = toWav(new Float32Array([0, 1, -1, 2]));
    expect(wav.length).toBe(52);
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF");
    expect(new DataView(wav.buffer).getInt16(50, true)).toBe(32_767);
  });
});

describe("the transcript", () => {
  const dana = [{ email: "dana@acme.test", name: "Dana" }];
  it("says who spoke, as far as it is known", () => {
    const lines = [line("them", 3_000, "Hello there."), line("me", 0, "Good morning."), line("them", 5_500, "How are you?")];
    expect(transcriptText(lines, dana, "Sam")).toBe("[0:00] Sam: Good morning.\n\n[0:03] Dana: Hello there. How are you?");
    expect(turnsOf(lines, [...dana, { email: "x@y.test", name: "" }])[1]!.speaker).toBe("The other side");
    expect(turnsOf([line("room", 0, "Right.")], dana)[0]!.speaker).toBe("");
    expect(turnsOf([line("them", 0, "Hi.", 900, "Theo")], dana)[0]!.speaker).toBe("Theo");
  });
  it("leaves out what the microphone heard from the loudspeaker", () => {
    const kept = withoutEcho([line("them", 1_000, "We need the shelves by the twentieth."), line("me", 1_300, "we need the shelves by the twentieth"), line("me", 5_000, "That works for me, fine.")]);
    expect(kept.map((one) => one.atMs)).toEqual([1_000, 5_000]);
  });
  it("labels", () => {
    expect([clock(0), clock(247_900), clock(3_729_000)]).toEqual(["0:00", "4:07", "1:02:09"]);
    expect([lengthLabel(20), lengthLabel(3_900), lengthLabel(7_200)]).toEqual(["1 min", "1 h 5 min", "2 h"]);
  });
});

describe("calls", () => {
  it("finds the link of a video call", () => {
    expect(callLink("", "Join: https://meet.google.com/abc-defg-hij.")).toEqual({ url: "https://meet.google.com/abc-defg-hij", name: "Google Meet" });
    expect(callLink("https://us02web.zoom.us/j/123?pwd=x", null)?.name).toBe("Zoom");
    expect(callLink("https://teams.microsoft.com/l/meetup-join/19%3a")?.name).toBe("Teams");
    expect(callLink("https://evil.test/?u=https://zoom.us.evil.test/j/1", "Room 4")).toBeNull();
  });
  it("offers to record by the setting, unless this one was chosen by hand", () => {
    const call = { record: null, link: true, people: [{ email: "a@acme.test" }], organised: false };
    expect(offersRecording(call, null, "me@home.test")).toBe(false);
    expect(offersRecording(call, "all", "me@home.test")).toBe(true);
    expect(offersRecording(call, "outside", "me@acme.test")).toBe(false);
    expect(offersRecording(call, "organised", "me@home.test")).toBe(false);
    expect(offersRecording({ ...call, link: false }, "all", "me@home.test")).toBe(false);
    expect(offersRecording({ ...call, record: false }, "all", "me@home.test")).toBe(false);
    expect(offersRecording({ ...call, record: true, link: false }, "chosen", "me@home.test")).toBe(true);
  });
});

describe("notes are checked against what was said", () => {
  const lines = [line("them", 0, "We would like oak for the long wall."), line("me", 9_000, "Good, oak it is. I will send the drawings by Friday."), line("them", 20_000, "The price is 4,200 pounds, and Theo will ask the landlord."), line("them", 30_000, "Can we pay in three parts?")];
  const check = (raw: object) => checkNotes(raw, lines, { day: "2027-01-06", people: [{ email: "nora@fernhill.test", name: "Nora" }] });
  it("keeps what can be found, with its moment", () => {
    const notes = check({
      overview: "They chose oak for £4,200.",
      decisions: [{ text: "Oak for the long wall", quote: "Good, oak it is" }],
      actions: [{ text: "Send the drawings", owner: "me", due: "2027-01-08", quote: "I will send the drawings by Friday" }, { text: "Ask the landlord", owner: "Theo", due: null, quote: "Theo will ask the landlord" }],
      questions: [{ text: "Whether they can pay in three parts", quote: "can we pay in three parts" }],
    });
    expect(notes).toEqual({
      overview: "They chose oak for £4,200.", unproven: 0,
      decisions: [{ text: "Oak for the long wall", atMs: 9_000 }],
      actions: [{ text: "Send the drawings", atMs: 9_000, owner: "me", dueOn: "2027-01-08" }, { text: "Ask the landlord", atMs: 20_000, owner: "Theo", dueOn: null }],
      questions: [{ text: "Whether they can pay in three parts", atMs: 30_000 }],
    });
  });
  it("works out the day by itself when the sentence names one", () => {
    const due = (quote: string, claimed: string) => checkNotes({ actions: [{ text: "Send the quote", owner: "me", due: claimed, quote }] }, [{ track: "me", atMs: 0, longMs: 1_000, text: quote, speaker: "" }], { day: "2027-01-01", people: [] }).actions[0]!.dueOn;
    // 1 January 2027 is a Friday.
    expect(due("I will send it on Wednesday", "2027-01-08")).toBe("2027-01-06");
    expect(due("I will send it by Friday then", "2027-01-06")).toBe("2027-01-08");
    expect(due("I will send it on Wednesday next week", "2027-01-13")).toBe("2027-01-13");
    expect(due("I will send it to you tomorrow", "2027-01-05")).toBe("2027-01-02");
    expect(due("I will send it on the twentieth", "2027-01-20")).toBe("2027-01-20");
  });
  it("drops what nobody said, invented figures, people and dates, and strange answers", () => {
    const notes = check({
      overview: "They chose oak. The budget is 9,900.",
      decisions: [{ text: "Pine shelves", quote: "let us take pine then" }, { text: "Pay 5,000", quote: "The price is 4,200 pounds" }, "x", null],
      actions: [{ text: "Call the bank", owner: "Herbert", due: "2019-01-01", quote: "Theo will ask the landlord" }], questions: "none",
    });
    expect(notes.decisions).toEqual([]);
    expect(notes.actions).toMatchObject([{ owner: null, dueOn: null }]);
    expect(notes.overview).toBe("They chose oak.");
    expect(notes.unproven).toBe(3);
  });
  it("finds words that run over two pieces, and cuts long talks between lines", () => {
    expect(check({ questions: [{ text: "x y", quote: "ask the landlord. Can we pay" }] }).questions).toHaveLength(1);
    expect(linesInParts(lines, 100).flat()).toEqual(lines);
    expect(linesInParts(lines, 100).length).toBeGreaterThan(1);
  });
});
