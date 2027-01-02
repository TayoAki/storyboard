import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Hearing } from "@/components/voice/ears";
import { ListenError } from "@/components/voice/listen";
import type { Mouth } from "@/components/voice/mouth";
import { IDLE_MS, Talk, type TalkState } from "@/components/voice/talk";

/** A conversation without a microphone, a voice or an assistant: the test plays all three. */
function setup() {
  const log: string[] = [];
  let hearing!: Hearing;
  let on!: { onTalking: () => void; onSaid: () => void };
  let busy = false;
  let said = "";
  let card: { id: string; safe: boolean } | null = null;
  const asks: { words: string; answer: (text: string, error?: string) => void }[] = [];
  const states: TalkState[] = [];
  const ends: string[] = [];
  const mouth: Mouth = {
    follow: (text) => { busy = true; said = text; on.onTalking(); },
    finish: (text) => { busy = true; said = text; log.push(`say ${text}`); on.onTalking(); },
    pause: () => log.push("pause"), resume: () => log.push("resume"),
    stop: () => { busy = false; said = ""; }, busy: () => busy, said: () => said,
  };
  const talk = new Talk({
    ears: async (given) => { hearing = given; return { through: true, guard: () => {}, mute: (value) => log.push(`mute ${value}`), finish: () => log.push("finish"), close: () => log.push("close") }; },
    mouth: (given) => { on = given; return mouth; },
    ask: (words) => new Promise((resolve) => asks.push({ words, answer: (text, error) => resolve({ text, error: error ?? null }) })),
    stopAnswer: () => { log.push("stop answer"); asks.at(-1)!.answer(""); },
    card: () => card, accept: async () => { log.push("accept"); return "Archived."; }, decline: () => void log.push("decline"),
    onLevel: () => {}, onState: (state) => states.push(state), onEnd: (why) => ends.push(why),
  });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  return {
    talk, log, asks, ends, settle,
    phase: () => states.at(-1)?.phase,
    state: () => states.at(-1)!,
    show: (next: typeof card) => { card = next; },
    speak: async (words: string) => { hearing.onStart(); hearing.onTurn(); hearing.onWords(words); await settle(); },
    start: () => hearing.onStart(),
    words: async (words: string) => { hearing.onWords(words); await settle(); },
    trouble: async (kind: ConstructorParameters<typeof ListenError>[0]) => { hearing.onTrouble(new ListenError(kind)); await settle(); },
    done: () => { busy = false; on.onSaid(); },
  };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("a spoken conversation", () => {
  it("listens, answers, and listens again", async () => {
    const it = setup();
    await it.settle();
    expect(it.phase()).toBe("listening");
    await it.speak("What is new?");
    expect(it.phase()).toBe("thinking");
    it.talk.follow("Three emails.");
    expect(it.phase()).toBe("speaking");
    it.asks[0]!.answer("Three emails. Shall I go on?");
    await it.settle();
    expect(it.log).toContain("say Three emails. Shall I go on?");
    it.done();
    expect(it.phase()).toBe("listening");
    await it.speak("Yes");
    // Nothing waits for a yes, so it is an answer to the question.
    expect(it.asks[1]!.words).toBe("Yes");
  });
  it("pauses for somebody who talks, and goes on after a noise or its own echo", async () => {
    const it = setup();
    await it.settle();
    await it.speak("What is new?");
    it.asks[0]!.answer("You have three emails that need an answer.");
    await it.settle();
    for (const heard of ["", "three emails that need an"]) {
      it.start();
      expect(it.phase()).toBe("hearing");
      expect(it.log.at(-1)).toBe("pause");
      await it.words(heard);
      expect(it.log.at(-1)).toBe("resume");
      expect(it.phase()).toBe("speaking");
    }
    await it.speak("Only from Ana");
    expect(it.asks[1]!.words).toBe("Only from Ana");
  });
  it("drops an answer that was talked over, and what is still written of it", async () => {
    const it = setup();
    await it.settle();
    await it.speak("Tell me everything");
    const first = it.asks[0]!;
    await it.speak("No, just the newest");
    expect(it.log).toContain("stop answer");
    expect(it.asks.map((ask) => ask.words)).toEqual(["Tell me everything", "No, just the newest"]);
    first.answer("Everything, at length");
    await it.settle();
    expect(it.log.some((line) => line.includes("at length"))).toBe(false);
    it.talk.follow("The newest");
    expect(it.phase()).toBe("speaking");
  });
  it("stops talking when told to, and repeats itself when asked", async () => {
    const it = setup();
    await it.settle();
    await it.speak("What is new?");
    it.asks[0]!.answer("Nothing.");
    await it.settle();
    await it.speak("Stop.");
    expect(it.phase()).toBe("listening");
    await it.speak("Say that again");
    expect(it.log.filter((line) => line === "say Nothing.")).toHaveLength(2);
    expect(it.asks).toHaveLength(1);
  });
  it("ends on a goodbye, and when nobody says anything", async () => {
    const one = setup();
    await one.settle();
    await one.speak("That's all, thank you");
    expect(one.ends).toEqual([""]);
    expect(one.log).toContain("close");
    const other = setup();
    await vi.advanceTimersByTimeAsync(IDLE_MS + 10);
    expect(other.ends[0]).toMatch(/nothing was said/);
  });
  it("says what went wrong", async () => {
    const it = setup();
    await it.settle();
    await it.speak("What is new?");
    it.asks[0]!.answer("", "The plan’s answers are used up.");
    await it.settle();
    expect(it.log).toContain("say The plan’s answers are used up.");
  });
  it("forgives one misheard sentence but not a lost microphone", async () => {
    const it = setup();
    await it.settle();
    await it.trouble("service");
    expect(it.ends).toEqual([]);
    expect(it.state().note).not.toBe("");
    await it.trouble("no_mic");
    expect(it.ends).toEqual(["No microphone was found."]);
  });
});

describe("a yes to a suggestion", () => {
  const withCard = async (safe: boolean) => {
    const it = setup();
    await it.settle();
    it.show({ id: "a", safe });
    return it;
  };
  it("presses the button of the one on the screen and says what came of it", async () => {
    const it = await withCard(true);
    await it.speak("Yes, please");
    expect(it.log).toContain("accept");
    expect(it.log).toContain("say Archived.");
    expect(it.asks).toHaveLength(0);
  });
  it("never does that for one that needs a press", async () => {
    const it = await withCard(false);
    await it.speak("Yes");
    expect(it.log).not.toContain("accept");
    expect(it.log).toContain("say This one needs a press on its button.");
  });
  it("is not about one that came while they were talking", async () => {
    const it = await withCard(true);
    it.start();
    it.show({ id: "b", safe: true });
    await it.words("Yes");
    expect(it.log).not.toContain("accept");
  });
  it("leaves it on a no", async () => {
    const it = await withCard(true);
    await it.speak("No thanks");
    expect(it.log).toContain("decline");
    expect(it.log).not.toContain("accept");
  });
});
