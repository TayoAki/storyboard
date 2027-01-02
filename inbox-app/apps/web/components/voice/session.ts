"use client";

import { useSyncExternalStore } from "react";
import { engineFor, listen, ListenError, type Engine, type Listening } from "./listen";
import { hush, say } from "./speech";

/** The one turn of talking there can be at a time, and what the bar at the bottom shows of it. */
export type VoiceButton = { label: string; press: () => void; main?: boolean };
export type VoiceState = {
  phase: "off" | "opening" | "listening" | "working" | "said";
  /** Where the words go: "Command", "Into: Message", "To the assistant". */
  into: string;
  heard: string;
  note: string;
  tone: "ok" | "bad" | "ask";
  /** Offer the list of things that can be said. */
  examples: boolean;
  buttons: VoiceButton[];
};
const OFF: VoiceState = { phase: "off", into: "", heard: "", note: "", tone: "ok", examples: false, buttons: [] };
let state = OFF;
let level = 0;
const watchers = new Set<() => void>();
const levels = new Set<(level: number) => void>();
function show(patch: Partial<VoiceState>): void {
  state = { ...state, ...patch };
  watchers.forEach((tell) => tell());
}
const watch = (tell: () => void) => { watchers.add(tell); return () => void watchers.delete(tell); };
export const useVoiceState = () => useSyncExternalStore(watch, () => state, () => OFF);
/** How loud it is, many times a second: apart from the state, so that only the meter is drawn again. */
export const onLevel = (tell: (level: number) => void) => { levels.add(tell); return () => void levels.delete(tell); };
const loud = (next: number) => { level = next; levels.forEach((tell) => tell(level)); };

/** What the server knows that helps to understand this person. */
export type VoiceInfo = { ai: boolean; timezone: string; engine: Engine; aloud: boolean; words: string[]; people: string[]; labels: string[] };
let info: VoiceInfo = { ai: false, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", engine: "best", aloud: false, words: [], people: [], labels: [] };
let loading: Promise<void> | null = null;
let loadedAt = 0;
export const voiceInfo = () => info;
export function loadVoiceInfo(fresh = false): Promise<void> {
  if (!fresh && Date.now() - loadedAt < 300_000) return Promise.resolve();
  return (loading ??= fetch("/api/voice").then(async (answer) => {
    if (!answer.ok) return;
    info = (await answer.json()) as VoiceInfo;
    loadedAt = Date.now();
  }).catch(() => {}).finally(() => { loading = null; }));
}
export const knowLabel = (label: string) => void (info.labels.includes(label) || (info = { ...info, labels: [...info.labels, label] }));

/** A spoken conversation has the microphone. Whatever else wants to listen ends it first. */
let conversation: (() => void) | null = null;
export const holdTalk = (end: (() => void) | null) => { conversation = end; };
export function endTalk(): boolean {
  const end = conversation;
  end?.();
  return end !== null;
}

let current: Listening | null = null;
let hiding: ReturnType<typeof setTimeout> | undefined;
export const isListening = () => current !== null;
export const finish = () => current?.stop();
export function cancel(): void {
  hush();
  clearTimeout(hiding);
  current?.cancel();
  current = null;
  show(OFF);
}

/** Says something in the bar, and aloud when that is wanted. It goes away by itself unless it asks something. */
export function tell(note: string, options: { tone?: VoiceState["tone"]; examples?: boolean; buttons?: VoiceButton[]; aloud?: boolean; heard?: string } = {}): Promise<boolean> {
  clearTimeout(hiding);
  if (!note) { show(OFF); return Promise.resolve(true); }
  const { tone = "ok", examples = false, buttons = [] } = options;
  show({ phase: "said", note, tone, examples, buttons, ...(options.heard === undefined ? {} : { heard: options.heard }) });
  hiding = setTimeout(() => state.phase === "said" && show(OFF), tone === "ask" ? 45_000 : tone === "bad" ? 9000 : 4500);
  return options.aloud ?? info.aloud ? say(note) : Promise.resolve(true);
}
export const working = (note: string) => { clearTimeout(hiding); show({ phase: "working", note, examples: false, buttons: [], tone: "ok" }); };
export const quiet = () => { clearTimeout(hiding); show(OFF); };

/** Listens once and gives back the words, or null when it was cancelled or heard nothing (which the bar then says). With `onTrouble` the caller says it. */
export async function hearOnce(options: { into: string; auto?: boolean; onTrouble?: (error: ListenError) => void }): Promise<string | null> {
  if (current) return null;
  endTalk();
  clearTimeout(hiding);
  let dropped = false;
  // Takes the place of the real one until the settings are here, so that letting go at once is not lost.
  const placeholder: Listening = { stop: () => { dropped = true; }, cancel: () => { dropped = true; }, words: Promise.resolve(null) };
  current = placeholder;
  show({ ...OFF, phase: "opening", into: options.into });
  const trouble = (error: unknown) => {
    const known = error instanceof ListenError ? error : new ListenError("service");
    if (options.onTrouble) options.onTrouble(known);
    else void tell(known.message, { tone: "bad", examples: known.trouble === "nothing", aloud: false, heard: "" });
    return null;
  };
  if (!loadedAt) await Promise.race([loadVoiceInfo(), new Promise((resolve) => setTimeout(resolve, 1500))]);
  else void loadVoiceInfo();
  if (dropped || current !== placeholder) { if (current === placeholder) { current = null; show(OFF); } return null; }
  const engine = engineFor(info.engine, info.ai);
  if (!engine) { current = null; return trouble(new ListenError(window.isSecureContext ? "unsupported" : "insecure")); }
  const mine: Listening = (current = listen({
    engine, language: navigator.language || "en", auto: options.auto,
    onOpen: () => current === mine && show({ phase: "listening" }),
    onLevel: loud,
    onInterim: (heard) => current === mine && show({ heard }),
    onWorking: (note) => current === mine && show({ phase: "working", note: note ?? "" }),
  }));
  try {
    const words = await mine.words;
    if (words !== null && !words.trim()) throw new ListenError("nothing");
    if (words !== null) show({ phase: "working", heard: words, note: "" });
    return words;
  } catch (error) {
    // The budget is used up, or the key was taken away: the browser listens from now on, where it can.
    if (engine === "best" && error instanceof ListenError && error.trouble === "service") info = { ...info, ai: false };
    return current === mine ? trouble(error) : null;
  } finally {
    if (current === mine) current = null;
    loud(0);
  }
}
