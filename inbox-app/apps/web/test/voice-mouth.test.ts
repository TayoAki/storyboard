import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMouth } from "@/components/voice/mouth";

/** The loudspeaker: plays nothing, and says which sound began where and when it ended. */
function speaker() {
  const played: { text: string; from: number; end: () => void }[] = [];
  const context = {
    currentTime: 0, destination: {},
    decodeAudioData: async (bytes: ArrayBuffer) => ({ text: new TextDecoder().decode(bytes) }),
    createBufferSource: () => {
      const source: any = { connect: () => {}, stop: () => source.onended(), start: (_: number, from: number) => played.push({ text: source.buffer.text, from, end: () => source.onended() }) };
      return source;
    },
  };
  return { played, context };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const asked: string[] = [];
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (_: string, { body }: { body: string }) => { const { text } = JSON.parse(body); asked.push(text); return new Response(text); }));
});
afterEach(() => void vi.unstubAllGlobals());
const open = () => {
  const { played, context } = speaker();
  const seen: string[] = [];
  const mouth = openMouth(context as unknown as AudioContext, true, { onTalking: () => seen.push(`talking: ${mouth.said()}`), onSaid: () => seen.push("said") });
  return { played, context, seen, mouth };
};

describe("saying an answer", () => {
  it("begins before the answer is finished, tells so with the words, and ends once", async () => {
    const { played, seen, mouth } = open();
    mouth.follow("You have **three** emails. Ana");
    await tick();
    expect(played.map((piece) => piece.text)).toEqual(["You have three emails."]);
    expect(seen).toEqual(["talking: You have three emails."]);
    mouth.finish("You have **three** emails. Ana asks about an order.");
    played[0]!.end();
    await tick();
    expect(played[1]!.text).toBe("Ana asks about an order.");
    expect(mouth.busy()).toBe(true);
    played[1]!.end();
    await tick();
    expect(seen).toEqual(["talking: You have three emails.", "said"]);
    expect(mouth.busy()).toBe(false);
  });
  it("goes on where it was after a pause, a little earlier", async () => {
    const { played, context, mouth, seen } = open();
    mouth.finish("A long sentence about an order.");
    await tick();
    context.currentTime = 2;
    mouth.pause();
    await tick();
    expect(seen).not.toContain("said");
    mouth.resume();
    await tick();
    expect(played[1]).toMatchObject({ text: "A long sentence about an order.", from: 1.75 });
  });
  it("forgets everything when it is stopped", async () => {
    const { played, mouth, seen } = open();
    mouth.finish("The first answer. And much more of it that nobody wants to hear any longer, since they asked something else.");
    await tick();
    mouth.stop();
    await tick();
    expect(played).toHaveLength(1);
    expect(seen).not.toContain("said");
    mouth.finish("The second answer.");
    await tick();
    expect(played[1]).toMatchObject({ text: "The second answer.", from: 0 });
    expect(mouth.said()).toBe("The second answer.");
  });
  it("does not stall when the service gives no sound", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 429 })));
    const { seen, mouth } = open();
    mouth.finish("Hello there, this is it.");
    await tick();
    expect(seen).toContain("said");
  });
});
