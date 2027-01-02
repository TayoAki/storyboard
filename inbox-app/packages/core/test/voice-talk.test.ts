import { describe, expect, it } from "vitest";
import { isOwnVoice, spokenPieces, TALK, talkMeaning, TurnTaker } from "../src";

const sound = (ms: number, loud: number) => Float32Array.from({ length: ms * 16 }, (_, at) => loud * Math.SQRT2 * Math.sin((at / 16_000) * 2 * Math.PI * 200));
function room() {
  const seen: string[] = [];
  const taker = new TurnTaker({ start: () => seen.push("start"), turn: (_, seconds) => seen.push(`turn ${seconds.toFixed(1)}`) });
  // In blocks that fit no frame, as a microphone gives them.
  const hear = (ms: number, loud: number) => { const all = sound(ms, loud); for (let at = 0; at < all.length; at += 1365) taker.add(all.slice(at, at + 1365)); };
  hear(1000, 0.002);
  return { seen, taker, hear };
}

describe("taking turns", () => {
  it("knows when somebody begins, and that they are done after a pause", () => {
    const { seen, hear } = room();
    hear(300, 0.1);
    expect(seen).toEqual(["start"]);
    hear(1200, 0.1);
    hear(TALK.pauseMs - 200, 0.002);
    expect(seen).toHaveLength(1);
    hear(400, 0.002);
    // The words, with a little silence around them.
    expect(seen[1]).toMatch(/^turn (1\.[89]|2\.[01])$/);
  });
  it("lets somebody breathe, and ignores a click", () => {
    const { seen, hear } = room();
    hear(60, 0.3); hear(600, 0.002); hear(60, 0.3); hear(2000, 0.002);
    expect(seen).toEqual([]);
    hear(500, 0.1); hear(500, 0.002); hear(500, 0.1); hear(1500, 0.002);
    expect(seen).toHaveLength(2);
  });
  it("needs a clear voice while the app talks", () => {
    const { seen, hear, taker } = room();
    taker.guarded = true;
    hear(1000, 0.02);
    expect(seen).toEqual([]);
    hear(400, 0.2);
    expect(seen).toEqual(["start"]);
  });
  it("can be told that they are done, and forgets what it should", () => {
    const { seen, hear, taker } = room();
    hear(500, 0.1); taker.finish();
    expect(seen[1]).toMatch(/^turn/);
    hear(500, 0.1); taker.drop(); hear(1500, 0.002);
    expect(seen).toHaveLength(3);
  });
  it("gives a very long speech in parts", () => {
    const { seen, hear } = room();
    hear(TALK.longestMs + 2000, 0.1);
    expect(seen[1]).toBe("turn 110.0");
  });
});

describe("saying an answer while it is written", () => {
  it("starts with the first whole sentence and keeps the rest for later", () => {
    expect(spokenPieces("You have three emails. The fir", false, true)).toEqual({ pieces: ["You have three emails."], used: 22 });
    expect(spokenPieces("You have three", false, true)).toEqual({ pieces: [], used: 0 });
    // Could go on: "3.5", or a dot that is not the end.
    expect(spokenPieces("It costs about 3.", false, true).pieces).toEqual([]);
  });
  it("puts short sentences together after that, and says everything at the end", () => {
    expect(spokenPieces(" One. Two. Three", false, false).pieces).toEqual([]);
    expect(spokenPieces(" One. Two. Three", true, false).pieces).toEqual(["One. Two. Three"]);
  });
  it("gives the whole text, whatever the steps were", () => {
    const text = "Ana asks about order 118. Ben wants a call on Friday! Shall I write to them?\nThere is also a newsletter that needs nothing from you, so I would archive it. ".repeat(6);
    let used = 0;
    const out: string[] = [];
    for (let upTo = 0; upTo <= text.length; upTo += 7) { const step = spokenPieces(text.slice(used, upTo), false, used === 0); used += step.used; out.push(...step.pieces); }
    out.push(...spokenPieces(text.slice(used), true, used === 0).pieces);
    expect(out.join(" ").replace(/\s+/g, " ")).toBe(text.trim().replace(/\s+/g, " "));
  });
  it("cuts what has no end", () => expect(spokenPieces("word ".repeat(400), true, true).pieces.every((piece) => piece.length <= 600)).toBe(true));
});

describe("what a few words mean", () => {
  it.each(["Goodbye.", "That's all, thanks.", "Okay, that’s it for now", "Stop listening", "I'm done"])("%s ends it", (said) => expect(talkMeaning(said)).toBe("end"));
  it.each(["Stop.", "Wait", "Hold on, please", "Okay, enough"])("%s stops the answer", (said) => expect(talkMeaning(said)).toBe("quiet"));
  it.each([["Yes, please.", "yes"], ["Go ahead", "yes"], ["No thanks", "no"], ["Say that again", "again"]])("%s is %s", (said, meaning) => expect(talkMeaning(said)).toBe(meaning));
  it.each(["Yes, but only the first two", "Stop the newsletters from Acme", "No, the other one", "Wait for Ana's answer", "That's all from Ana?", "What is new?", "Archive it"])("%s is for the assistant", (said) => expect(talkMeaning(said)).toBe("ask"));
  it("knows its own voice", () => {
    const said = "You have three emails that need an answer. Ana wants to know when her order arrives.";
    expect(isOwnVoice("need an answer, Ana wants to know", said)).toBe(true);
    expect(isOwnVoice("three emails that need answer", said)).toBe(true);
    expect(isOwnVoice("Tell Ana her order arrives Friday", said)).toBe(false);
    expect(isOwnVoice("three emails", said)).toBe(false);
  });
});
