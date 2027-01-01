import { isRealDay } from "./calendar-time";
import { addDays } from "./digest";
import { findQuote } from "./meeting-brief";

/** Recorded meetings: cutting the sound into stretches of talking, the transcript, and the check of the notes against it. Pure. */

export type Track = "me" | "them" | "room";
export type Line = { track: Track; atMs: number; longMs: number; text: string; speaker: string };

export const RECORDING_LIMITS = { hours: 4, pieceSeconds: 30, textPerPiece: 3_000, fileBytes: 500_000_000, hoursPerDay: 10 } as const;

// ---- the sound ----

export const RATE = 16_000;
/** Sound as the listening models want it: 16,000 samples a second. Keeps its place between calls, so blocks join without a click. */
export function createResampler(from: number): (block: Float32Array) => Float32Array {
  const step = from / RATE;
  let held: Float32Array = new Float32Array(0);
  let place = 0;
  return (block) => {
    if (step === 1) return block.slice();
    const all = new Float32Array(held.length + block.length);
    all.set(held);
    all.set(block, held.length);
    const out: number[] = [];
    // Each new sample is the mean of the old ones it covers, which also takes out what is too high to keep.
    while (place + Math.max(step, 1) <= all.length) {
      const [start, end] = [Math.floor(place), Math.max(Math.floor(place) + 1, Math.floor(place + step))];
      let sum = 0;
      for (let i = start; i < end; i++) sum += all[i]!;
      out.push(sum / (end - start));
      place += step;
    }
    const gone = Math.min(all.length, Math.floor(place));
    held = all.slice(gone);
    place -= gone;
    return Float32Array.from(out);
  };
}

export type Piece = { atMs: number; longMs: number; sound: Float32Array };
const FRAME = RATE / 50; // 20 ms
/**
 * Cuts one side of a conversation where nobody speaks. A piece begins just
 * before the first word and ends after a pause, or at 30 seconds. Silence is
 * never passed on.
 */
export class Cutter {
  private rest = new Float32Array(0);
  private frames: Float32Array[] = [];
  private seen = 0;
  private began = 0;
  private quiet = 0;
  private spoken = 0;
  private floor = 0.005;
  constructor(private readonly give: (piece: Piece) => void, private readonly pauseMs = 900, private readonly enoughMs = 1_500) {}

  add(block: Float32Array): void {
    const all = new Float32Array(this.rest.length + block.length);
    all.set(this.rest);
    all.set(block, this.rest.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) this.frame(all.slice(at, at + FRAME));
    this.rest = all.slice(at);
  }
  private frame(frame: Float32Array): void {
    let sum = 0;
    for (const value of frame) sum += value * value;
    const loud = Math.sqrt(sum / FRAME);
    // The room's own noise: followed down at once and up slowly.
    this.floor = loud < this.floor ? this.floor * 0.7 + loud * 0.3 : Math.min(0.03, this.floor * 1.002 + 0.000_001);
    const speech = loud > Math.max(0.006, this.floor * 2.5);
    this.seen++;
    this.frames.push(frame);
    if (speech) { this.spoken++; this.quiet = 0; } else this.quiet++;
    if (this.spoken === 0) {
      // Only what comes just before a first word is kept: 300 ms.
      if (this.frames.length > 15) this.frames.shift();
      this.began = this.seen - this.frames.length;
      return;
    }
    const long = this.frames.length * 20;
    if ((this.quiet * 20 >= this.pauseMs && long >= this.enoughMs) || long >= RECORDING_LIMITS.pieceSeconds * 1_000) this.end();
  }
  /** Gives what is there, at the end or before a pause in recording. */
  end(): void {
    // Less than a tenth of a second of sound is a click, not a word.
    if (this.spoken >= 5) {
      const keep = Math.max(1, this.frames.length - Math.max(0, this.quiet - 15));
      const sound = new Float32Array(keep * FRAME);
      this.frames.slice(0, keep).forEach((frame, at) => sound.set(frame, at * FRAME));
      this.give({ atMs: this.began * 20, longMs: keep * 20, sound });
    }
    this.frames = [];
    this.spoken = 0;
    this.quiet = 0;
    this.began = this.seen;
  }
  /** Time that went by without sound, such as a pause the person asked for. */
  skip(ms: number): void {
    this.end();
    this.seen += Math.round(ms / 20);
    this.began = this.seen;
  }
}

/** A sound file any service can read: one channel, 16 bits. */
export function toWav(sound: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new DataView(new ArrayBuffer(44 + sound.length * 2));
  const word = (at: number, text: string) => [...text].forEach((char, i) => out.setUint8(at + i, char.charCodeAt(0)));
  word(0, "RIFF"); out.setUint32(4, 36 + sound.length * 2, true); word(8, "WAVEfmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, RATE, true); out.setUint32(28, RATE * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  word(36, "data"); out.setUint32(40, sound.length * 2, true);
  sound.forEach((value, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, value)) * 32_767, true));
  return new Uint8Array(out.buffer);
}

// ---- the transcript ----

/** "4:07", "1:02:09". */
export function clock(ms: number): string {
  const all = Math.floor(ms / 1_000);
  const [hours, minutes, seconds] = [Math.floor(all / 3_600), Math.floor((all % 3_600) / 60), all % 60];
  return `${hours ? `${hours}:${String(minutes).padStart(2, "0")}` : minutes}:${String(seconds).padStart(2, "0")}`;
}
/** "12 min", "1 h 5 min". */
export function lengthLabel(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Without headphones the microphone hears the other side as well. What both sides "say" at the same moment belongs to the other side. */
export function withoutEcho(lines: readonly Line[]): Line[] {
  const theirs = lines.filter((line) => line.track === "them").map((line) => ({ from: line.atMs - 2_000, to: line.atMs + line.longMs + 2_000, words: wordsOf(line.text) }));
  return lines.filter((line) => {
    if (line.track !== "me") return true;
    const words = wordsOf(line.text);
    if (words.length < 3) return true;
    const near = new Set(theirs.filter((other) => other.from < line.atMs + line.longMs && other.to > line.atMs).flatMap((other) => other.words));
    return words.filter((word) => near.has(word)).length / words.length < 0.8;
  });
}
export const inOrder = (lines: readonly Line[]): Line[] => [...lines].sort((a, b) => a.atMs - b.atMs || a.track.localeCompare(b.track));

export type Side = { email: string; name: string };
/** Who a line is by, as far as it is known. With one other person in the meeting, the other side is them. */
export function speakerOf(line: Pick<Line, "track" | "speaker">, people: readonly Side[], me = "You"): string {
  if (line.speaker) return line.speaker;
  if (line.track === "me") return me;
  if (line.track === "room") return "";
  return people.length === 1 ? people[0]!.name || people[0]!.email : "The other side";
}

export type Turn = { atMs: number; speaker: string; track: Track; lines: Line[] };
/** Lines by the same person one after the other, put together for reading. Without known speakers, a new paragraph after a long pause or a minute. */
export function turnsOf(lines: readonly Line[], people: readonly Side[], me = "You"): Turn[] {
  const turns: Turn[] = [];
  for (const line of inOrder(withoutEcho(lines))) {
    const speaker = speakerOf(line, people, me);
    const last = turns.at(-1);
    const before = last?.lines.at(-1);
    const joins = last && before && last.speaker === speaker && last.track === line.track && line.atMs - (before.atMs + before.longMs) < 4_000 && line.atMs - last.atMs < 60_000;
    if (joins) last.lines.push(line);
    else turns.push({ atMs: line.atMs, speaker, track: line.track, lines: [line] });
  }
  return turns;
}
export const transcriptText = (lines: readonly Line[], people: readonly Side[], me = "You"): string =>
  turnsOf(lines, people, me).map((turn) => `[${clock(turn.atMs)}]${turn.speaker ? ` ${turn.speaker}:` : ""} ${turn.lines.map((line) => line.text).join(" ")}`).join("\n\n");

/** The link of a video call in a place or a description, and whose it is. */
export function callLink(...texts: (string | null | undefined)[]): { url: string; name: string } | null {
  const kinds: [RegExp, string][] = [
    [/https:\/\/meet\.google\.com\/[a-z0-9-]{6,}[^\s<>")\]]*/i, "Google Meet"],
    [/https:\/\/(?:[a-z0-9-]+\.)*zoom\.us\/(?:j|my|w)\/[^\s<>")\]]+/i, "Zoom"],
    [/https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/[^\s<>")\]]+/i, "Teams"],
    [/https:\/\/(?:[a-z0-9-]+\.)*webex\.com\/[^\s<>")\]]+/i, "Webex"],
    [/https:\/\/(?:meet\.jit\.si|whereby\.com)\/[^\s<>")\]]+/i, "the call"],
  ];
  for (const text of texts) for (const [pattern, name] of kinds) {
    const url = text && pattern.exec(text)?.[0];
    if (url) return { url: url.replace(/[.,;]+$/, ""), name };
  }
  return null;
}

// ---- which calls to offer ----

export type RecordCalls = "all" | "outside" | "organised" | "chosen";
/** Does the app offer to record this meeting when it starts? */
export function offersRecording(meeting: { record: boolean | null; link: boolean; people: readonly { email: string }[]; organised: boolean }, calls: RecordCalls | null, owner: string): boolean {
  if (meeting.record !== null) return meeting.record;
  if (!calls || calls === "chosen" || !meeting.link) return false;
  const home = owner.toLowerCase().split("@")[1];
  return calls === "all" || (calls === "organised" ? meeting.organised : meeting.people.some((person) => person.email.toLowerCase().split("@")[1] !== home));
}

// ---- the notes ----

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Models count days badly. Where the sentence says “tomorrow” or names one weekday, the date follows from that, unless the claimed one fits it. Null: nothing to go by. */
function spokenDay(line: string, day: string, claimed: string): string | null {
  if (!claimed) return null;
  const words: string[] = line.toLowerCase().match(/[a-z]+/g) ?? [];
  const named = [...new Set(words.flatMap((word) => { const at = WEEKDAYS.indexOf(word); return at < 0 ? [] : [at]; }))];
  if (!named.length) return words.includes("tomorrow") ? addDays(day, 1) : null;
  if (isRealDay(claimed) && claimed >= day && named.includes(weekdayOf(claimed))) return claimed;
  return named.length === 1 ? addDays(day, (named[0]! - weekdayOf(day) + 7) % 7 || 7) : null;
}

/** What a model says about a conversation. Nothing in it is trusted. */
export type RawNotes = { overview?: unknown; decisions?: unknown; actions?: unknown; questions?: unknown };
export type CheckedNotes = {
  overview: string;
  decisions: { text: string; atMs: number }[];
  actions: { text: string; owner: "me" | string | null; dueOn: string | null; atMs: number }[];
  questions: { text: string; atMs: number }[];
  unproven: number;
};
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
const list = (value: unknown, max: number): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((one) => one && typeof one === "object").slice(0, max) : []);
const figures = (value: string): string[] => value.match(/\d+(?:[.,:]\d+)*/g) ?? [];

const valueOf = (figure: string) => Number(figure.replace(/[.,:]/g, ""));
/** The line a quote stands in, or the first of two that it runs across. */
function placeOf(lines: readonly Line[], quote: string): number {
  const whole = lines.findIndex((line) => findQuote(line.text, quote));
  return whole >= 0 ? whole : lines.findIndex((line, i) => lines[i + 1] && findQuote(`${line.text} ${lines[i + 1]!.text}`, quote));
}

/**
 * Keeps a statement only when the words it points at were really said, and
 * takes its moment from there. A figure that nobody said drops it too.
 * `lines` are the numbered lines the model was given.
 */
export function checkNotes(raw: RawNotes, lines: readonly Line[], input: { day: string; people: readonly Side[] }): CheckedNotes {
  let unproven = 0;
  const all = lines.map((line) => line.text).join("\n");
  const seen = new Set<string>();
  const proven = (entry: Record<string, unknown>, kind: string) => {
    const says = text(entry.text, 400);
    const quote = text(entry.quote, 400);
    if (!says) return null;
    const at = quote.length >= 6 ? placeOf(lines, quote) : -1;
    const around = at < 0 ? "" : lines.slice(Math.max(0, at - 3), at + 4).map((line) => line.text).join(" ");
    const key = `${kind} ${wordsOf(says).join(" ")}`;
    if (seen.has(key)) return null;
    // Small numbers are often said as words ("three"), so only the ones written as figures nowhere near are refused.
    if (at < 0 || figures(says).some((figure) => !figures(around).includes(figure) && valueOf(figure) > 12)) { unproven++; return null; }
    seen.add(key);
    return { says, atMs: lines[at]!.atMs, line: lines[at]!.text };
  };
  const plain = (value: unknown, kind: string, max: number) => list(value, max).flatMap((entry) => { const ok = proven(entry, kind); return ok ? [{ text: ok.says, atMs: ok.atMs }] : []; });
  const decisions = plain(raw.decisions, "decision", 30);
  const questions = plain(raw.questions, "question", 20);
  const actions = list(raw.actions, 40).flatMap((entry) => {
    const ok = proven(entry, "action");
    if (!ok) return [];
    const owner = text(entry.owner, 80);
    const known = input.people.find((person) => person.email.toLowerCase() === owner.toLowerCase() || (person.name && person.name.toLowerCase() === owner.toLowerCase()));
    const claimed = text(entry.due, 10);
    const due = spokenDay(ok.line, input.day, claimed) ?? claimed;
    const dated = isRealDay(due) && due >= input.day && due <= addDays(input.day, 366);
    // Somebody who is not in the meeting is named only if that name was spoken.
    const named = owner && findQuote(all, owner) ? owner : null;
    return [{ text: ok.says, atMs: ok.atMs, owner: owner.toLowerCase() === "me" ? "me" : known ? known.email : named, dueOn: dated ? due : null }];
  });
  const overview = text(raw.overview, 1_500);
  const loose = figures(overview).filter((figure) => valueOf(figure) > 12 && !figures(all).includes(figure));
  if (loose.length) unproven++;
  return { overview: loose.length ? overview.split(/(?<=[.!?])\s+/).filter((sentence) => !loose.some((figure) => figures(sentence).includes(figure))).join(" ") : overview, decisions, actions, questions, unproven };
}

/** Long conversations are read in parts, cut between lines. */
export function linesInParts(lines: readonly Line[], chars: number): Line[][] {
  const parts: Line[][] = [[]];
  let size = 0;
  for (const line of lines) {
    if (size + line.text.length > chars && parts.at(-1)!.length) { parts.push([]); size = 0; }
    parts.at(-1)!.push(line);
    size += line.text.length + 30;
  }
  return parts.filter((part) => part.length);
}

/** The notes as an email to oneself. */
export function composeRecap(input: { title: string; day: string; overview: string; decisions: readonly string[]; actions: readonly { text: string; owner: string; due: string | null }[]; questions: readonly string[]; url: string | null }): { subject: string; body: string } {
  const points = (title: string, items: readonly string[]) => (items.length ? [`${title}:\n${items.map((item) => `- ${item}`).join("\n")}`] : []);
  return {
    subject: `Notes: ${input.title}`.slice(0, 300),
    body: [`${input.title}, ${input.day}`, ...(input.overview ? [input.overview] : []), ...points("Decided", input.decisions), ...points("To do", input.actions.map((action) => `${action.owner}: ${action.text}${action.due ? ` (by ${action.due})` : ""}`)), ...points("Still open", input.questions),
      "Written by the AI from the recording. Check names, dates and figures before you rely on them.", ...(input.url ? [input.url] : [])].join("\n\n"),
  };
}
