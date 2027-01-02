/**
 * The parts of a spoken conversation that need no microphone: when somebody
 * begins and has finished talking, which bits of an answer can be said
 * already, and what a few words mean between two people who are talking.
 */
const RATE = 16_000;
const FRAME = RATE / 50; // 20 ms
export const TALK = {
  /** This much voice is somebody talking, and not a cup on the table. */
  sureMs: 200,
  /** A pause this long ends their turn. */
  pauseMs: 900,
  /** What is kept from before the first loud moment, so that no first letter is lost. */
  leadMs: 300,
  longestMs: 110_000,
} as const;

/** Listens to one channel at 16,000 samples a second and tells when somebody starts, and gives what they said when they are done. */
export class TurnTaker {
  /** While the app itself talks, only a clear voice counts: a little of its own can come back through the microphone. */
  guarded = false;
  private rest = new Float32Array(0);
  private frames: Float32Array[] = [];
  private floor = 0.004;
  private voice = 0;
  private quiet = 0;
  private sure = false;
  constructor(private readonly on: { start: () => void; turn: (sound: Float32Array, seconds: number) => void }) {}
  get talking(): boolean { return this.sure; }

  add(block: Float32Array): void {
    const all = new Float32Array(this.rest.length + block.length);
    all.set(this.rest);
    all.set(block, this.rest.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) this.frame(all.slice(at, at + FRAME));
    this.rest = all.slice(at);
  }
  private frame(frame: Float32Array): void {
    const loud = Math.sqrt(frame.reduce((sum, value) => sum + value * value, 0) / FRAME);
    // The room's own noise: followed down at once and up slowly.
    this.floor = loud < this.floor ? this.floor * 0.7 + loud * 0.3 : Math.min(0.03, this.floor * 1.002 + 0.000_001);
    const isVoice = loud > (this.guarded && !this.sure ? Math.max(0.03, this.floor * 5) : Math.max(0.01, this.floor * 2.5));
    this.frames.push(frame);
    if (isVoice) { this.voice++; this.quiet = 0; } else this.quiet++;
    if (!this.sure) {
      if (this.voice * 20 >= TALK.sureMs) { this.sure = true; this.on.start(); return; }
      if (this.quiet * 20 >= TALK.leadMs) { this.voice = 0; this.frames = this.frames.slice(-TALK.leadMs / 20); }
      return;
    }
    if (this.quiet * 20 >= TALK.pauseMs || this.frames.length * 20 >= TALK.longestMs) this.finish();
  }
  /** They are done, also when they have not paused yet. */
  finish(): void {
    const { frames, sure } = this;
    // A little of the silence stays: words that are cut off sharply are misheard.
    const keep = Math.max(1, frames.length - Math.max(0, this.quiet - 15));
    this.drop();
    if (!sure) return;
    const sound = new Float32Array(keep * FRAME);
    frames.slice(0, keep).forEach((frame, at) => sound.set(frame, at * FRAME));
    this.on.turn(sound, sound.length / RATE);
  }
  /** Forget what was heard so far. */
  drop(): void { this.frames = []; this.voice = this.quiet = 0; this.sure = false; }
}

/**
 * The parts of an answer that can be said already while the rest is still
 * being written: whole sentences. The first one goes alone, so that the voice
 * starts soon; the ones after it together, which sounds more natural.
 */
export function spokenPieces(text: string, done: boolean, first: boolean): { pieces: string[]; used: number } {
  const pieces: string[] = [];
  let used = 0;
  let least = first ? 12 : 90;
  for (const end of text.matchAll(/[.!?…:][)"”’*_]*(?=\s)|\n+|[。！？]/g)) {
    const at = end.index + end[0].length;
    if (at - used < least) continue;
    pieces.push(text.slice(used, at));
    used = at;
    least = 90;
  }
  if (done && used < text.length) { pieces.push(text.slice(used)); used = text.length; }
  // No single piece is longer than a service reads in one go.
  return { pieces: pieces.flatMap((piece) => piece.match(/[\s\S]{1,600}(?:\s|$)|[\s\S]{1,600}/g) ?? []).map((piece) => piece.trim()).filter(Boolean), used };
}

const bare = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}'\s]/gu, " ").replace(/\s+/g, " ").trim();

/** The app's own voice, come back through the microphone: nearly every word of it was just said, in that order. */
export function isOwnVoice(heard: string, said: string): boolean {
  const words = bare(heard).split(" ").filter(Boolean);
  if (words.length < 3) return false;
  const own = bare(said).split(" ");
  let at = 0;
  let found = 0;
  for (const word of words) {
    const next = own.indexOf(word, at);
    if (next !== -1 && next - at <= 6 + (found === 0 ? own.length : 0)) { found++; at = next + 1; }
  }
  return found / words.length >= 0.8;
}

const POLITE = /^(?:ok|okay|hey|please|thanks|thank you|alright|all right|well|oh|um|uh)\s+|\s+(?:please|thanks|thank you|now|then)$/g;
const polite = (text: string) => { let last = ""; let now = bare(text); while (now !== last) { last = now; now = now.replace(POLITE, ""); } return now; };
export type TalkMeaning = "end" | "quiet" | "again" | "yes" | "no" | "ask";
/** What a turn means. Only a few short answers mean something by themselves; everything else is for the assistant. */
export function talkMeaning(heard: string): TalkMeaning {
  const said = polite(heard);
  if (/^(?:(?:good )?bye(?: bye)?|goodbye|that'?s (?:all|it|everything)(?: for(?: now| today)?)?|stop listening|stop talking to me|end (?:the )?(?:conversation|call|chat)|hang up|i'?m (?:done|finished)|we'?re done|talk (?:to you )?later|see you(?: later)?)$/.test(said)) return "end";
  if (/^(?:stop(?: it| talking| reading)?|(?:be )?quiet|shush|enough|that'?s enough|wait|hold on|pause|never ?mind|cancel(?: that)?)$/.test(said)) return "quiet";
  if (/^(?:(?:say|repeat) (?:that|it)(?: again)?|repeat|again|once more|pardon|what did you say|come again)$/.test(said)) return "again";
  if (/^(?:yes|yeah|yep|yup|sure|do it|yes do it|go ahead|yes go ahead|that'?s right|correct|sounds good|yes sounds good)$/.test(said)) return "yes";
  if (/^(?:no|nope|no don'?t|don'?t|don'?t do (?:it|that)|leave it|no leave it|not now)$/.test(said)) return "no";
  return "ask";
}
