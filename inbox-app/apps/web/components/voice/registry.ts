"use client";

import type { VoiceCommand, VoiceOp } from "@app/core";
import { useEffect, useRef } from "react";

/**
 * What can be reached by voice right now. Each part of the page that can do
 * something says so while it is open; the newest of a kind is the one that is
 * meant. It is read at the moment somebody talks, so it is never out of date.
 */
type Done = string | null | undefined | void | Promise<string | null | undefined | void>;
/** A screen with mail on it. A function that is missing cannot be done there. Each says what it did, or null when there was nothing to do it to. */
export type VoiceScreen = {
  /** Going through mail one by one: short answers count. */
  round?: boolean;
  /** Whether holding V talks here. */
  holdKey: boolean;
  /** The conversation that is meant: the open one, or the highlighted one. */
  about: () => { threadId: string; subject?: string; people: string[] } | null;
  change?: (op: VoiceOp, label?: string) => Done;
  snooze?: (until: string | null) => Done;
  run: (command: Exclude<VoiceCommand["do"], "change" | "snooze" | "tell" | "rewrite" | "find" | "go" | "cannot">) => Done | false;
  /** Opens the box for an answer to that conversation. */
  answer?: () => void;
};
/** An email that is being written. */
export type VoiceWriting = {
  threadId: string | null;
  to: () => string[];
  /** What the person wrote, without the signature and the quoted email. */
  own: () => string;
  setOwn: (text: string) => void;
  /** Same as pressing Send: the checks, the undo time and the person's right to send all apply. True once it is on its way. */
  send: () => Promise<string | null>;
  /** While it waits out the undo time. */
  stopSending?: () => Promise<boolean>;
  save: () => void;
  discard: () => void;
};
/** The assistant beside the screens. */
export type VoiceAssistant = {
  /** The one suggestion waiting for a yes, when it is of a kind a spoken yes may accept. Its id changes with each suggestion. */
  waiting: () => { id: string; safe: boolean; title: string } | null;
  accept: () => void;
  decline: () => void;
};
type Kinds = { screen: VoiceScreen; writing: VoiceWriting; assistant: VoiceAssistant };
const open: { [Kind in keyof Kinds]: { read: () => Kinds[Kind] }[] } = { screen: [], writing: [], assistant: [] };

export const reach = <Kind extends keyof Kinds>(kind: Kind): Kinds[Kind] | null => open[kind].at(-1)?.read() ?? null;
export function useVoice<Kind extends keyof Kinds>(kind: Kind, value: Kinds[Kind], when = true): void {
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    if (!when) return;
    const list = open[kind] as { read: () => Kinds[Kind] }[];
    const mine = { read: () => latest.current };
    list.push(mine);
    return () => void list.splice(list.indexOf(mine), 1);
  }, [kind, when]);
}

/** Questions for the assistant that were asked aloud. It opens itself and takes them. */
export const ASK_ASSISTANT = "voice-ask-assistant";
let question: string | null = null;
export function askAssistant(text: string): void {
  question = text;
  window.dispatchEvent(new Event(ASK_ASSISTANT));
}
export function takeQuestion(): string | null {
  const mine = question;
  question = null;
  return mine;
}
