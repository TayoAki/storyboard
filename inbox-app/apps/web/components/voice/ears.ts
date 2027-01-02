import { createResampler, toWav, TurnTaker } from "@app/core";
import { loadTap } from "@/components/recorder/tap";
import { byService, fromMedia, listen, ListenError, onThisComputer, type Engine, type Listening } from "./listen";

/** What a spoken conversation hears with. One microphone stays open from beginning to end, so that no first word is lost. */
export type Ears = {
  /** Whether it can hear somebody while the app talks. */
  through: boolean;
  /** While the app talks, only a clear voice counts. */
  guard: (on: boolean) => void;
  mute: (on: boolean) => void;
  /** They are done talking, without waiting for the pause. */
  finish: () => void;
  close: () => void;
};
export type Hearing = {
  /** Somebody began to talk. */
  onStart: () => void;
  /** They finished; the words are being found. */
  onTurn: () => void;
  /** What was said, and empty when it was only a noise. */
  onWords: (words: string) => void;
  onLevel: (level: number) => void;
  onTrouble: (error: ListenError) => void;
};

export async function openEars(engine: Engine, language: string, context: AudioContext, on: Hearing): Promise<Ears> {
  if (engine === "browser") return browserEars(language, on);
  if (typeof AudioWorkletNode === "undefined" || !navigator.mediaDevices?.getUserMedia) throw new ListenError(window.isSecureContext ? "unsupported" : "insecure");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch((error: unknown) => { throw fromMedia(error); });
  let open = true;
  let muted = false;
  const close = () => { open = false; stream.getTracks().forEach((track) => track.stop()); };
  const short = language.slice(0, 2).toLowerCase();
  const toWords = (sound: Float32Array, seconds: number) => (engine === "device" ? onThisComputer(sound, short, () => {}) : byService(new Blob([toWav(sound)], { type: "audio/wav" }), seconds, short));

  // Somebody who goes on after a pause for breath means one thing: what was heard waits until they are really done.
  let heard: string[] = [];
  let finding = 0;
  let inOrder = Promise.resolve();
  const taker = new TurnTaker({
    start: on.onStart,
    turn: (sound, seconds) => {
      finding++;
      on.onTurn();
      const words = toWords(sound, seconds).catch((error: unknown) => error instanceof ListenError ? error : new ListenError("service"));
      inOrder = inOrder.then(async () => {
        const found = await words;
        finding--;
        if (!open) return;
        if (found instanceof ListenError) { if (found.trouble !== "nothing") return on.onTrouble(found); } else if (found.trim()) heard.push(found.trim());
        if (finding > 0 || taker.talking) return;
        const all = heard.join(" ");
        heard = [];
        on.onWords(all);
      });
    },
  });
  try {
    await context.resume();
    await loadTap(context);
  } catch {
    close();
    throw new ListenError("unsupported");
  }
  if (context.state === "closed") { close(); throw new ListenError("unsupported"); }
  const resample = createResampler(context.sampleRate);
  const source = context.createMediaStreamSource(stream);
  const tap = new AudioWorkletNode(context, "tap");
  const silent = context.createGain();
  silent.gain.value = 0;
  tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    if (!open || muted) return;
    on.onLevel(Math.min(1, Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length) * 6));
    taker.add(resample(data));
  };
  source.connect(tap).connect(silent).connect(context.destination);
  // The headset was pulled out, or the permission taken back.
  stream.getAudioTracks()[0]?.addEventListener("ended", () => open && on.onTrouble(new ListenError("no_mic")));
  return {
    through: true,
    guard: (value) => { taker.guarded = value; },
    mute: (value) => { muted = value; stream.getAudioTracks().forEach((track) => { track.enabled = !value; }); taker.drop(); on.onLevel(0); },
    finish: () => taker.finish(),
    close: () => { taker.drop(); source.disconnect(); tap.disconnect(); close(); },
  };
}

/** The browser's own listening cannot tell the app's voice from a person's, so it is off while the app talks. */
function browserEars(language: string, on: Hearing): Ears {
  let open = true;
  let guarded = false;
  let muted = false;
  let turn: Listening | null = null;
  const next = async () => {
    while (open && !guarded && !muted && !turn) {
      let began = false;
      const mine = (turn = listen({ engine: "browser", language, auto: true, onInterim: () => { if (!began) { began = true; on.onStart(); } } }));
      const found = await mine.words.catch((error: unknown) => error instanceof ListenError ? error : new ListenError("service"));
      if (turn === mine) turn = null;
      if (!open || found === null) continue;
      if (found instanceof ListenError) {
        if (found.trouble !== "nothing") return on.onTrouble(found);
        if (began) on.onWords("");
        // It gives up after a few quiet seconds. That is no reason to stop.
        await new Promise((resolve) => setTimeout(resolve, 150));
        continue;
      }
      on.onTurn();
      on.onWords(found);
      // What comes of it, an answer for example, is decided first.
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const halt = () => { turn?.cancel(); turn = null; };
  void next();
  return {
    through: false,
    guard: (value) => { guarded = value; if (value) halt(); else void next(); },
    mute: (value) => { muted = value; if (value) halt(); else void next(); },
    finish: () => turn?.stop(),
    close: () => { open = false; halt(); },
  };
}
