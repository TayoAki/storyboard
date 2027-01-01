"use client";

import { useEffect, useRef } from "react";
import { Button, Icon, IconButton, Spinner } from "@/components/ui";
import { showExamples } from "./flow";
import { cancel, finish, onLevel, quiet, type VoiceState } from "./session";

const BARS = [0.45, 0.8, 1, 0.7, 0.5];
function Meter() {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => onLevel((level) => box.current?.style.setProperty("--level", level.toFixed(2))), []);
  return <span ref={box} className="voice-meter" aria-hidden="true">{BARS.map((share, at) => <i key={at} style={{ "--share": share } as React.CSSProperties} />)}</span>;
}

/** At the bottom of every screen while somebody talks: that it listens, what it hears, where it goes, and what came of it. */
export function VoiceBar({ state }: { state: VoiceState }) {
  const { phase, heard, note, into, tone, buttons } = state;
  const live = phase === "listening" || phase === "opening";
  return (
    <>
      <div className="ui-sr-only" role="status" aria-live="polite">{phase === "listening" ? `Listening. ${into}` : phase === "said" ? note : ""}</div>
      {phase !== "off" && (
        <div className="voice-bar" data-phase={phase} data-tone={phase === "said" ? tone : undefined} role="group" aria-label="Talking to the app">
          {live ? <Meter /> : phase === "working" ? <Spinner size="sm" /> : <Icon name={tone === "bad" ? "alert" : tone === "ask" ? "help" : "check"} size={18} />}
          <div className="voice-words">
            {phase !== "said" && into && <span className="voice-into">{into}</span>}
            <p>{phase === "said" ? note : phase === "opening" ? "Opening the microphone…" : phase === "working" ? heard ? `“${heard}”` : note || "One moment…" : heard || "Listening…"}</p>
            {phase === "working" && heard && note && <span className="voice-into">{note}</span>}
          </div>
          {(state.examples || (live && !heard)) && <Button size="sm" variant="ghost" onClick={showExamples}>What can I say?</Button>}
          {buttons.map((button) => <Button key={button.label} size="sm" variant={button.main ? "primary" : "secondary"} onClick={button.press}>{button.label}</Button>)}
          {live && <IconButton size="sm" icon="check" label="Done talking" variant="primary" onClick={finish} />}
          <IconButton size="sm" icon="close" label={phase === "said" ? "Close" : "Cancel"} variant="ghost" onClick={phase === "said" ? quiet : cancel} />
        </div>
      )}
    </>
  );
}
