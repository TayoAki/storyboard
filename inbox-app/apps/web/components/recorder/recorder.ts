"use client";

import { RECORDING_LIMITS, toWav, type Piece, type Track } from "@app/core";
import { useSyncExternalStore } from "react";
import { apiRequest } from "@/components/ui";
import { onThisComputer } from "@/components/voice/listen";
import { loadVoiceInfo, voiceInfo } from "@/components/voice/session";
import { forget, forgetAll, keep, waiting, type Waiting } from "./box";
import { cutFile, openSound, type OpenSound } from "./sound";

/**
 * The one recording there can be at a time. It belongs to the page and not to
 * a screen, so it goes on while the person moves through the app.
 */
export type RecordedSource = "call" | "room" | "file";
/** What outlives a reload. */
type Kept = { id: string; accountId: string; title: string; source: RecordedSource; language: string; ms: number; finishing: boolean };
export type RecorderState = {
  /** cut: this page was closed or loaded again in the middle of it. */
  phase: "off" | "opening" | "on" | "paused" | "reading" | "finishing" | "cut";
  id: string; title: string; source: RecordedSource;
  /** Since when it has been running, and how much there was before that. */
  since: number; before: number;
  left: number;
  note: string; tone: "ok" | "warn";
  /** What the note is about, so that the right thing takes it away again. */
  about: "" | "net" | "model" | "quiet" | "ended";
};
const OFF: RecorderState = { phase: "off", id: "", title: "", source: "call", since: 0, before: 0, left: 0, note: "", tone: "ok", about: "" };
const KEY = "recorder";

let state = OFF;
let kept: Kept | null = null;
let sound: OpenSound | null = null;
let account = "";
const watchers = new Set<() => void>();
const levels = new Set<(track: Track, level: number) => void>();
function show(patch: Partial<RecorderState>): void {
  state = { ...state, ...patch };
  watchers.forEach((tell) => tell());
}
const say = (about: RecorderState["about"], note: string, tone: RecorderState["tone"] = "warn") => show({ about, note, tone });
const hush = (...about: RecorderState["about"][]) => { if (state.note && about.includes(state.about)) say("", "", "ok"); };
const watch = (tell: () => void) => { watchers.add(tell); return () => void watchers.delete(tell); };
export const useRecorder = () => useSyncExternalStore(watch, () => state, () => OFF);
export const recorderState = () => state;
export const onRecorderLevel = (tell: (track: Track, level: number) => void) => { levels.add(tell); return () => void levels.delete(tell); };
export const recordedMs = (now: number) => state.before + (state.since ? now - state.since : 0);

function save(next: Kept | null): void {
  kept = next;
  try { if (next) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY); } catch { /* no storage: it just does not outlive a reload */ }
}
const load = (): Kept | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null") as Kept | null; } catch { return null; } };

// Other tabs of the app see by this lock that the recording is alive here.
let letGo: (() => void) | null = null;
const hold = () => { if (navigator.locks && !letGo) void navigator.locks.request("recorder-live", () => new Promise<void>((resolve) => { letGo = resolve; })); };
const elsewhere = async () => !!navigator.locks && !letGo && ((await navigator.locks.query()).held ?? []).some((lock) => lock.name === "recorder-live");

const warn = (event: BeforeUnloadEvent) => event.preventDefault();

// ---- pieces become words ----

/** Set when the service will not take any more today: from then on this computer listens. */
let deviceOnly = false;
export const listensHere = () => deviceOnly || voiceInfo().engine === "device" || !voiceInfo().ai;

/** now: the way of listening has changed, so it is tried again at once. */
type Outcome = "done" | "later" | "now" | "gone";
async function onePiece(piece: Waiting, language: string): Promise<Outcome> {
  const query = new URLSearchParams({ track: piece.track, at: String(piece.atMs), long: String(piece.longMs), ...(language ? { language } : {}) });
  const send = (body: BodyInit, type: string) => fetch(`/api/meetings/recordings/${piece.recordingId}/pieces?${query}`, { method: "POST", body, headers: { "content-type": type } }).catch(() => null);
  let answer: Response | null;
  if (listensHere()) {
    const whole = new Int16Array(piece.wav.buffer.slice(44));
    const text = await onThisComputer(Float32Array.from(whole, (value) => value / 32_768), language || "en", (note) => note && say("model", note, "ok")).catch(() => null);
    if (text === null) { say("model", "The listening model could not be loaded on this computer. It is tried again, and nothing is lost."); return "later"; }
    answer = await send(JSON.stringify({ text }), "application/json");
  } else answer = await send(piece.wav, "audio/wav");
  if (answer?.ok) { hush("net", "model"); return "done"; }
  if (kept && kept.accountId !== account) { say("net", "This recording belongs to another mailbox. It is written down when you go back there."); return "later"; }
  if (!answer) { say("net", "No connection. The recording goes on and is written down later."); return "later"; }
  const { code } = (await answer.json().catch(() => ({}))) as { code?: string };
  if (!listensHere() && (answer.status === 429 || code === "no_ai")) { deviceOnly = true; return "now"; }
  // Finished or deleted in the meantime, or a piece nobody can read: trying again would not help.
  if ([400, 404, 409, 413, 415].includes(answer.status)) return "gone";
  say("net", "Writing down what is said does not work just now. It is tried again, and nothing is lost.");
  return "later";
}

let pumping = false;
let again: ReturnType<typeof setTimeout> | undefined;
/** Tries that failed in a row: each waits longer, up to a minute. */
let failures = 0;
const later = () => { again = setTimeout(() => void pump(), Math.min(60_000, 5_000 * 2 ** failures++)); };
const mine = async () => (await waiting()).filter((piece) => piece.recordingId === kept?.id);
async function pump(): Promise<void> {
  if (pumping || !kept) return;
  pumping = true;
  clearTimeout(again);
  let failed = false;
  try {
    await loadVoiceInfo();
    for (let pieces = await mine(); pieces.length && !failed; pieces = await mine()) {
      show({ left: pieces.length });
      const results = await Promise.all(pieces.slice(0, listensHere() ? 1 : 3).map(async (piece) => {
        const result = await onePiece(piece, kept?.language ?? "");
        if (result === "done" || result === "gone") await forget(piece.key);
        return result;
      }));
      failed = results.includes("later");
    }
    if (!failed) show({ left: 0 });
  } finally {
    pumping = false;
  }
  // Given up on in the meantime: then there is nothing left to wait for.
  failed &&= (await mine()).length > 0;
  if (!failed) failures = 0;
  if (failed) later();
  else if (kept?.finishing && !(await mine()).length) await complete();
}
function take(track: Track, piece: Piece): void {
  if (!kept) return;
  const { id } = kept;
  save({ ...kept, ms: Math.max(kept.ms, piece.atMs + piece.longMs) });
  void keep({ key: `${id}:${track}:${piece.atMs}`, recordingId: id, track, atMs: piece.atMs, longMs: piece.longMs, wav: toWav(piece.sound) }).then(pump);
}

/** Everything is written down: the worker makes the notes. */
async function complete(): Promise<void> {
  if (!kept) return;
  const done = kept;
  const result = await apiRequest<{ empty: boolean }>(`/api/meetings/recordings/${done.id}/finish`, { body: { seconds: done.ms / 1_000 } });
  if (!result.ok && !/not found/.test(result.error)) { say("net", "The recording could not be closed yet. It is tried again."); later(); return; }
  save(null);
  letGo?.(); letGo = null;
  show(OFF);
  window.dispatchEvent(new CustomEvent("recording-finished", { detail: { id: done.id, title: done.title } }));
}

// ---- what a person does ----

export type Begin = { ref?: string; title: string; source: "call" | "room"; language: string };
/** Starts after a press. Throws with a sentence to show when it cannot. */
export async function begin(input: Begin): Promise<string> {
  if (state.phase !== "off") throw new Error("Another recording is still open. Finish it first.");
  if (await elsewhere()) throw new Error("A recording is running in another tab of this browser.");
  show({ ...OFF, phase: "opening", title: input.title, source: input.source });
  const early: [Track, Piece][] = [];
  try {
    // The browser only opens a call's sound straight after the press, so the server comes second.
    await listenTo(input.source, 0, (track, piece) => (kept ? take(track, piece) : early.push([track, piece])));
    const made = await apiRequest<{ id: string }>("/api/meetings/recordings", { body: { ...(input.ref ? { ref: input.ref } : { title: input.title }), source: input.source, told: true } });
    if (!made.ok) throw new Error(made.error);
    save({ id: made.data.id, accountId: account, title: input.title, source: input.source, language: input.language, ms: 0, finishing: false });
    early.forEach(([track, piece]) => take(track, piece));
    show({ phase: "on", id: made.data.id, since: Date.now(), before: 0 });
    return made.data.id;
  } catch (error) {
    closeSound();
    show(OFF);
    throw error;
  }
}
let quietCheck: ReturnType<typeof setTimeout> | undefined;
let longest: ReturnType<typeof setTimeout> | undefined;
async function listenTo(source: "call" | "room", fromMs: number, onPiece: (track: Track, piece: Piece) => void): Promise<void> {
  let heardCall = false;
  sound = await openSound({
    call: source === "call", fromMs, onPiece,
    onLevel: (track, level) => { if (track === "them" && level > 0.002 && !heardCall) { heardCall = true; hush("quiet"); } levels.forEach((tell) => tell(track, level)); },
    onCallEnd: () => { if (state.phase === "on" || state.phase === "paused") say("ended", "The call has ended.", "ok"); },
  });
  hold();
  window.addEventListener("beforeunload", warn);
  clearTimeout(quietCheck);
  if (source === "call") quietCheck = setTimeout(() => { if (!heardCall && state.phase === "on") say("quiet", "Nothing is heard from the call yet. If others are talking, finish, start again and switch on “Also share tab audio”."); }, 25_000);
  clearTimeout(longest);
  longest = setTimeout(() => void finishRecorder(), RECORDING_LIMITS.hours * 3_600_000 - fromMs - 10_000);
}
function closeSound(): void {
  clearTimeout(quietCheck);
  clearTimeout(longest);
  sound?.close();
  sound = null;
  window.removeEventListener("beforeunload", warn);
  if (!kept) { letGo?.(); letGo = null; }
}
export function pauseRecorder(): void {
  if (state.phase !== "on") return;
  sound?.pause();
  show({ phase: "paused", before: recordedMs(Date.now()), since: 0 });
}
export function resumeRecorder(): void {
  if (state.phase !== "paused") return;
  sound?.resume();
  show({ phase: "on", since: Date.now() });
}
export const keepGoing = () => hush("ended");
/** Goes on with a recording that was cut off, after a press. */
export async function continueRecorder(): Promise<void> {
  if (!kept || kept.source === "file") return;
  const { source, ms } = kept;
  await listenTo(source, ms, take);
  show({ phase: "on", before: ms, since: Date.now(), note: "", tone: "ok", about: "" });
}
export async function finishRecorder(): Promise<void> {
  if (!kept || state.phase === "finishing") return;
  const length = sound ? recordedMs(Date.now()) : kept.ms;
  show({ phase: "finishing", before: length, since: 0, note: "", tone: "ok", about: "" });
  closeSound();
  save({ ...kept, ms: Math.max(kept.ms, length), finishing: true });
  await pump();
}
/** Gives up on what could not be written down, and closes with what there is. */
export async function finishWithoutRest(): Promise<void> {
  if (!kept?.finishing) return;
  await forgetAll(kept.id);
  failures = 0;
  show({ left: 0 });
  await pump();
}
/** Stops and deletes everything that was recorded. */
export async function discardRecorder(): Promise<void> {
  const gone = kept;
  closeSound();
  save(null);
  letGo?.(); letGo = null;
  show(OFF);
  if (!gone) return;
  await forgetAll(gone.id);
  await apiRequest(`/api/meetings/recordings/${gone.id}`, { method: "DELETE" });
}
/** A recording made elsewhere goes the same way, only faster. */
export async function beginFile(input: { ref?: string; title: string; file: File; language: string }): Promise<string> {
  if (state.phase !== "off") throw new Error("Another recording is still open. Finish it first.");
  if (await elsewhere()) throw new Error("A recording is running in another tab of this browser.");
  if (input.file.size > RECORDING_LIMITS.fileBytes) throw new Error("This file is too large. Up to 500 MB can be read.");
  show({ ...OFF, phase: "reading", title: input.title, source: "file" });
  const pieces: Piece[] = [];
  try {
    const seconds = await cutFile(input.file, (piece) => pieces.push(piece));
    if (seconds > RECORDING_LIMITS.hours * 3_600) throw new Error(`This recording is longer than ${RECORDING_LIMITS.hours} hours. Split it first.`);
    if (!pieces.length) throw new Error("Nobody speaks in this recording.");
    const made = await apiRequest<{ id: string }>("/api/meetings/recordings", { body: { ...(input.ref ? { ref: input.ref } : { title: input.title }), source: "file", told: true } });
    if (!made.ok) throw new Error(made.error);
    const { id } = made.data;
    save({ id, accountId: account, title: input.title, source: "file", language: input.language, ms: seconds * 1_000, finishing: false });
    hold();
    for (const piece of pieces) await keep({ key: `${id}:room:${piece.atMs}`, recordingId: id, track: "room", atMs: piece.atMs, longMs: piece.longMs, wav: toWav(piece.sound) });
    show({ id, left: pieces.length });
    void finishRecorder();
    return id;
  } catch (error) {
    if (!kept) show(OFF);
    throw error;
  }
}

/** Called when the app opens: picks up what an earlier page left behind. */
export async function wakeRecorder(accountId: string): Promise<void> {
  account = accountId;
  if (state.phase !== "off") return;
  const old = load();
  if (!old || (await elsewhere())) return;
  if (old.accountId !== accountId) return;
  kept = old;
  if (old.source === "file") old.finishing = true;
  show({ ...OFF, phase: old.finishing ? "finishing" : "cut", id: old.id, title: old.title, source: old.source, before: old.ms });
  await pump();
}
