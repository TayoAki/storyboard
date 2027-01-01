"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { IconButton, Tooltip } from "@/components/ui";
import { dictate } from "./dictate";
import { finish, hearOnce, isListening, quiet, useVoiceState } from "./session";

/** A shorter press than this keeps it listening until the next press. */
const TAP_MS = 350;
/** Hold and talk, or press, talk, and press again: for a key and for a button alike. */
export function useHold(start: () => void) {
  const since = useRef(0);
  return {
    down: () => {
      if (isListening()) { since.current = 0; finish(); return; }
      since.current = performance.now();
      start();
    },
    up: () => {
      const held = since.current ? performance.now() - since.current : 0;
      since.current = 0;
      if (held > TAP_MS) finish();
    },
  };
}
export const pressProps = (hold: ReturnType<typeof useHold>) => ({
  // The cursor stays where it is: that is where the words go.
  onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); hold.down(); },
  onPointerUp: hold.up, onPointerCancel: hold.up,
  onKeyDown: (event: KeyboardEvent) => { if (event.key !== " " && event.key !== "Enter") return; event.preventDefault(); if (!event.repeat) hold.down(); },
  onKeyUp: (event: KeyboardEvent) => { if (event.key === " " || event.key === "Enter") hold.up(); },
  onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
});

/** Whether this person can talk here at all: the button in the top bar is there. */
export function useCanTalk(): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => setCan(document.querySelector("[data-voice-launcher]") !== null), []);
  return can;
}

/** The microphone of one text box. With `onWords` the words are handed over instead of written in the box. */
export function MicButton({ box, disabled, onWords }: { box: RefObject<HTMLElement | null>; disabled?: boolean; onWords?: (words: string) => void }) {
  const can = useCanTalk();
  const { phase } = useVoiceState();
  const [mine, setMine] = useState(false);
  const hold = useHold(() => {
    const element = box.current;
    if (!element) return;
    if (!element.contains(document.activeElement)) element.focus();
    setMine(true);
    const talk = onWords ? hearOnce({ into: "To the assistant" }).then((words) => { if (words) { quiet(); onWords(words); } }) : dictate(element);
    void talk.finally(() => setMine(false));
  });
  if (!can) return null;
  const on = mine && phase === "listening";
  return (
    <Tooltip content={onWords ? "Hold and talk, or press twice" : "Dictate: hold and talk, or press twice (Ctrl Shift Space)"} decorative>
      <IconButton size="sm" icon="mic" label={onWords ? "Hold to talk" : "Dictate"} variant={on ? "primary" : "ghost"} aria-pressed={on} disabled={disabled || (phase === "working")} {...pressProps(hold)} />
    </Tooltip>
  );
}
