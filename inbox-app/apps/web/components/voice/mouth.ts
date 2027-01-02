import { spokenPieces } from "@app/core";
import { hush, plain, say } from "./speech";

/** What a spoken conversation talks with: it begins with the first sentence while the rest is still being written. */
export type Mouth = {
  /** The answer as far as it is written. Called again and again with more. */
  follow: (text: string) => void;
  /** This is the whole of it. `onSaid` comes once all of it was said. */
  finish: (text: string) => void;
  pause: () => void;
  resume: () => void;
  /** Stops and forgets the rest. */
  stop: () => void;
  /** Something is being said, or about to be. */
  busy: () => boolean;
  /** What was said of this answer so far, the piece that is being said included. */
  said: () => string;
};
type On = { onTalking: () => void; onSaid: () => void };
type Piece = { text: string; sound: Promise<AudioBuffer | null> | null };

export function openMouth(context: AudioContext, natural: boolean, on: On): Mouth {
  let service = natural;
  let round = 0; // a new answer, or a stop: what belongs to the one before no longer counts
  let used = 0;
  let whole = false;
  let paused = false;
  let begun = false;
  let queue: Piece[] = [];
  let now: { piece: Piece; halt: () => void } | null = null;
  let offset = 0;
  let spoken = "";

  const fetchSound = async (text: string): Promise<AudioBuffer | null> => {
    const answer = await fetch("/api/voice/say", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => null);
    const sound = answer?.ok ? await answer.arrayBuffer().then((bytes) => context.decodeAudioData(bytes)).catch(() => null) : null;
    // From here on the voice of the computer says it: better that than silence.
    if (!sound) service = false;
    return sound;
  };
  /** The next two are fetched while one is being said, so that there is no gap. */
  const prepare = () => { if (service) for (const piece of queue.slice(0, 2)) piece.sound ??= fetchSound(piece.text); };
  const play = (buffer: AudioBuffer): { done: Promise<boolean>; halt: () => void } => {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const from = offset;
    const began = context.currentTime;
    let cut = false;
    const done = new Promise<boolean>((resolve) => { source.onended = () => resolve(!cut); });
    source.start(0, from);
    return { done, halt: () => { cut = true; offset = Math.max(0, from + context.currentTime - began - 0.25); source.stop(); } };
  };
  const next = async () => {
    if (now || paused) return;
    const piece = queue[0];
    if (!piece) {
      if (!whole) return;
      whole = false;
      return on.onSaid();
    }
    const mine = round;
    let halted = false;
    const current = (now = { piece, halt: () => { halted = true; } });
    prepare();
    const sound = piece.sound ? await piece.sound : null;
    if (mine !== round) return;
    let said = false;
    if (!halted) {
      if (!spoken.endsWith(piece.text)) spoken = `${spoken} ${piece.text}`;
      // After that, because whoever is told asks what is being said.
      if (!begun) { begun = true; on.onTalking(); }
      if (sound) {
        const playing = play(sound);
        current.halt = playing.halt;
        said = await playing.done;
      } else {
        current.halt = hush;
        said = await say(piece.text);
      }
      if (mine !== round) return;
    }
    now = null;
    if (said) { queue.shift(); offset = 0; }
    void next();
  };
  const take = (text: string, done: boolean) => {
    const { pieces, used: more } = spokenPieces(text.slice(used), done, used === 0);
    used += more;
    queue.push(...pieces.map((piece) => ({ text: plain(piece), sound: null })).filter((piece) => /[\p{L}\p{N}]/u.test(piece.text)));
    whole ||= done;
    prepare();
    void next();
  };
  return {
    follow: (text) => take(text, false),
    finish: (text) => take(text, true),
    pause: () => { if (paused) return; paused = true; now?.halt(); },
    resume: () => { if (!paused) return; paused = false; void next(); },
    stop: () => {
      round++;
      now?.halt();
      now = null;
      queue = [];
      used = offset = 0;
      whole = paused = begun = false;
      spoken = "";
    },
    busy: () => now !== null || queue.length > 0,
    said: () => spoken.trim(),
  };
}
