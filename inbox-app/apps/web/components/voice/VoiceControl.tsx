"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconButton, type ShellNavItem } from "@/components/ui";
import { isTypingTarget } from "@/components/ui/keys";
import { boxWithCursor, dictate } from "./dictate";
import { ExamplesDialog } from "./Examples";
import { report, runSentence, setUpVoice } from "./flow";
import { pressProps, useHold } from "./MicButton";
import { reach } from "./registry";
import { cancel, endTalk, hearOnce, isListening, loadVoiceInfo, useVoiceState } from "./session";
import { isSpeaking } from "./speech";
import { VoiceBar } from "./VoiceBar";
import "./voice.css";

export const VOICE_CHANGED = "voice-settings-changed";
async function command(): Promise<void> {
  // What was waiting before they began to talk is what a "yes" is about.
  const waiting = reach("assistant")?.waiting()?.id ?? null;
  const heard = await hearOnce({ into: reach("writing") ? "Command, or a change to your text" : "Command" });
  if (heard) report(await runSentence(heard, waiting));
}

/** Talking to the app, from any screen: the button in the top bar, the keys, and the bar that shows what is heard. */
export function VoiceControl({ nav, assistant }: { nav: ShellNavItem[]; assistant: boolean }) {
  const router = useRouter();
  const state = useVoiceState();
  const [examples, setExamples] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  setUpVoice({ push: (href) => router.push(href), screens: nav, assistant, showExamples: () => { cancel(); setExamples(true); } });

  useEffect(() => {
    const load = () => void loadVoiceInfo(true);
    const soon = setTimeout(load, 1500);
    window.addEventListener(VOICE_CHANGED, load);
    return () => { clearTimeout(soon); window.removeEventListener(VOICE_CHANGED, load); cancel(); };
  }, []);

  const hold = useHold(() => void command());
  const inBox = useHold(() => { const box = boxWithCursor(); void (box ? dictate(box) : command()); });
  const keys = useRef({ hold, inBox });
  keys.current = { hold, inBox };
  useEffect(() => {
    let down: "v" | "space" | null = null;
    const overlay = () => document.querySelector('.ui-overlay:not([data-state="closing"])') !== null;
    const onDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (endTalk()) { event.preventDefault(); event.stopPropagation(); return; }
        // While somebody talks, or is read to, Escape ends that and nothing else. Otherwise it only takes the last message away.
        if (isListening() || isSpeaking()) { event.preventDefault(); event.stopPropagation(); }
        return cancel();
      }
      if (event.repeat) { if (down) event.preventDefault(); return; }
      if (event.code === "Space" && event.ctrlKey && event.shiftKey && !event.altKey) {
        event.preventDefault();
        down = "space";
        return keys.current.inBox.down();
      }
      if (event.key.toLowerCase() !== "v" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
      if (isTypingTarget(event.target as any) || overlay() || !reach("screen")?.holdKey) return;
      event.preventDefault();
      down = "v";
      keys.current.hold.down();
    };
    const onUp = (event: KeyboardEvent) => {
      if (down === "v" && event.key.toLowerCase() === "v") { down = null; keys.current.hold.up(); }
      // Whichever of the three is let go first.
      else if (down === "space" && (event.code === "Space" || event.key === "Control" || event.key === "Shift")) { down = null; keys.current.inBox.up(); }
    };
    // Leaving the window with the key down: the page never hears that it was let go.
    const onBlur = () => { if (down) { down = null; if (isListening()) cancel(); } };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onDown, true); window.removeEventListener("keyup", onUp, true); window.removeEventListener("blur", onBlur); };
  }, []);

  const on = state.phase === "listening" || state.phase === "opening";
  return (
    <>
      <IconButton size="sm" icon="mic" label="Talk" data-voice-launcher variant={on ? "primary" : "secondary"} aria-pressed={on} title="Talk: hold and speak, or press twice. On the mail screens, hold V." disabled={state.phase === "working"} {...pressProps(hold)} />
      {ready && createPortal(<VoiceBar state={state} />, document.body)}
      <ExamplesDialog open={examples} onClose={() => setExamples(false)} />
    </>
  );
}
