import { isOwnVoice, talkMeaning } from "@app/core";
import type { Ears, Hearing } from "./ears";
import { ListenError } from "./listen";
import type { Mouth } from "./mouth";

/**
 * A spoken conversation with the assistant: listen, answer aloud, listen
 * again, until somebody ends it. It can be talked over at any moment. The
 * answer then pauses at once, and goes on if it was only a noise.
 */
export type TalkPhase = "opening" | "listening" | "hearing" | "thinking" | "speaking";
export type TalkState = { phase: TalkPhase; muted: boolean; /** They can talk over an answer. Otherwise the button stops it. */ through: boolean; /** What was heard last. */ heard: string; /** Something that went wrong, in words. */ note: string };
export type TalkPorts = {
  ears: (on: Hearing) => Promise<Ears>;
  mouth: (on: { onTalking: () => void; onSaid: () => void }) => Mouth;
  /** Puts it to the assistant, and is done when the answer is complete. */
  ask: (words: string) => Promise<{ text: string; error: string | null }>;
  /** Stops an answer that is still being written. */
  stopAnswer: () => void;
  /** The suggestion on the screen that waits for a yes. */
  card: () => { id: string; safe: boolean } | null;
  /** Presses its button and gives what came of it, in words. */
  accept: () => Promise<string>;
  decline: () => void;
  onLevel: (level: number) => void;
  onState: (state: TalkState) => void;
  /** It is over. With a reason when it ended by itself. */
  onEnd: (why: string) => void;
};
/** An open microphone that nobody talks to is closed after this long. */
export const IDLE_MS = 90_000;

export class Talk {
  private state: TalkState = { phase: "opening", muted: false, through: true, heard: "", note: "" };
  private ears: Ears | null = null;
  private readonly mouth: Mouth;
  private over = false;
  private turn = 0;
  /** An answer is being looked for or written. */
  private waiting = false;
  private asking: Promise<unknown> | null = null;
  /** What is being written now belongs to the newest question, and not to one that was broken off. */
  private following = false;
  private answer = "";
  /** The suggestion that was on the screen when they began to talk: only that one a yes can be about. */
  private seen: string | null = null;
  private failed = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly ports: TalkPorts) {
    this.mouth = ports.mouth({ onTalking: () => this.settle(), onSaid: () => this.settle() });
    void this.open();
  }
  private async open(): Promise<void> {
    try {
      const ears = await this.ports.ears({
        onStart: () => this.began(), onTurn: () => this.show({ phase: "thinking" }), onWords: (words) => void this.said(words),
        onLevel: this.ports.onLevel, onTrouble: (error) => this.trouble(error),
      });
      if (this.over) return ears.close();
      this.ears = ears;
      this.show({ through: ears.through });
      this.settle();
    } catch (error) {
      this.end(error instanceof ListenError ? error.message : new ListenError("unsupported").message);
    }
  }
  private show(patch: Partial<TalkState>): void {
    if (this.over) return;
    this.state = { ...this.state, ...patch };
    this.ports.onState(this.state);
  }
  /** Shows what is going on now, when nobody is talking. */
  private settle(): void {
    if (this.over || !this.ears) return;
    const speaking = this.mouth.busy() && this.mouth.said() !== "";
    const phase: TalkPhase = speaking ? "speaking" : this.waiting || this.mouth.busy() ? "thinking" : "listening";
    this.ears.guard(speaking);
    this.show({ phase });
    clearTimeout(this.idle);
    if (phase === "listening") this.idle = setTimeout(() => this.end("I stopped listening, because nothing was said for a while."), IDLE_MS);
  }

  private began(): void {
    if (this.over) return;
    clearTimeout(this.idle);
    this.seen = this.ports.card()?.id ?? null;
    this.mouth.pause();
    this.show({ phase: "hearing", note: "" });
  }
  private async said(words: string): Promise<void> {
    if (this.over) return;
    this.failed = 0;
    const interrupted = this.mouth.busy();
    // A noise, or the app's own voice: it goes on where it was.
    if (!words || (interrupted && isOwnVoice(words, this.mouth.said()))) { this.mouth.resume(); return this.settle(); }
    this.show({ heard: words });
    const meaning = talkMeaning(words);
    if (meaning === "end") return this.end("");
    if (meaning === "quiet") { this.interrupt(); return; }
    if (meaning === "again" && this.answer) { this.turn++; this.mouth.stop(); this.mouth.finish(this.answer); return this.settle(); }
    const card = meaning === "yes" || meaning === "no" ? this.ports.card() : null;
    if (card && card.id === this.seen && !this.waiting) {
      this.turn++;
      this.mouth.stop();
      if (meaning === "no") { this.ports.decline(); return this.tell("Okay, I left it as it is."); }
      if (!card.safe) return this.tell("This one needs a press on its button.");
      const mine = this.turn;
      this.waiting = true;
      this.settle();
      const text = await this.ports.accept();
      if (mine !== this.turn || this.over) return;
      this.waiting = false;
      return this.tell(text);
    }
    await this.put(words);
  }
  private async put(words: string): Promise<void> {
    const mine = ++this.turn;
    this.following = false;
    this.mouth.stop();
    this.answer = "";
    this.waiting = true;
    this.settle();
    if (this.asking) { this.ports.stopAnswer(); await this.asking; }
    if (mine !== this.turn || this.over) return;
    const asking = (this.asking = this.ports.ask(words));
    this.following = true;
    const { text, error } = await asking;
    if (this.asking === asking) this.asking = null;
    if (mine !== this.turn || this.over) return;
    this.waiting = this.following = false;
    this.answer = text;
    this.mouth.finish(text || error || "I have no answer to that.");
    if (this.state.phase !== "hearing") this.settle();
  }
  private tell(text: string): void {
    this.answer = text;
    this.mouth.finish(text);
    this.settle();
  }
  /** The answer as far as it is written. */
  follow(text: string): void {
    if (!this.over && this.following && text) this.mouth.follow(text);
  }
  private trouble(error: ListenError): void {
    if (this.over) return;
    // Once can be chance. Without a microphone, or when it keeps failing, there is no conversation.
    if (error.trouble !== "service" || ++this.failed >= 3) return this.end(error.message);
    this.mouth.resume();
    this.show({ note: error.message });
    this.settle();
  }

  /** The big button: what was being said is enough, in either direction. */
  press(): void {
    if (this.state.phase === "hearing") this.ears?.finish();
    else if (this.state.phase === "speaking" || this.state.phase === "thinking") this.interrupt();
  }
  private interrupt(): void {
    this.turn++;
    this.waiting = this.following = false;
    this.mouth.stop();
    if (this.asking) this.ports.stopAnswer();
    this.settle();
  }
  mute(on: boolean): void {
    if (this.over) return;
    this.ears?.mute(on);
    if (on) this.mouth.resume();
    this.show({ muted: on });
    this.settle();
  }
  end(why: string): void {
    if (this.over) return;
    this.over = true;
    clearTimeout(this.idle);
    this.mouth.stop();
    this.ears?.close();
    if (this.asking) this.ports.stopAnswer();
    this.ports.onEnd(why);
  }
}
