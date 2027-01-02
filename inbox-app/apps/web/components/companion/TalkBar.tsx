"use client";

import { Button, Icon, IconButton } from "@/components/ui";
import { useCanTalk } from "@/components/voice/MicButton";
import type { useTalk } from "./useTalk";

type Live = ReturnType<typeof useTalk>;
const SAYS = { opening: "Opening the microphone…", listening: "I’m listening", hearing: "I hear you", thinking: "One moment…", speaking: "Talk to interrupt me" } as const;
const PRESS = { opening: "Opening the microphone", listening: "Listening", hearing: "Done talking", thinking: "Stop thinking", speaking: "Stop talking" } as const;

/** Begins a spoken conversation. Not there for somebody who switched talking off. */
export function TalkButton({ talk, disabled }: { talk: Live; disabled?: boolean }) {
  return useCanTalk() ? <IconButton size="sm" icon="wave" label="Talk hands-free" disabled={disabled} onClick={talk.start} /> : null;
}

/** The same among the things to start with, where there is room for words. */
export function TalkStarter({ talk }: { talk: Live }) {
  return useCanTalk() ? <button type="button" className="companion-starter talk-starter" onClick={talk.start}><Icon name="wave" size={16} /> Just talk to me</button> : null;
}

/** Takes the place of the text box while you talk with the assistant: what it is doing, and how to stop it. */
export function TalkBar({ talk, working }: { talk: Live; /** What the assistant is looking up. */ working: string | null }) {
  const { state } = talk;
  if (!state) return null;
  const { phase, muted, through, heard, note } = state;
  const idle = phase === "listening" || phase === "opening";
  const says = muted && idle ? "Your microphone is off" : phase === "thinking" && working ? `${working}…` : phase === "speaking" && (muted || !through) ? "Press the button to stop me" : SAYS[phase];
  return (
    <div className="talk" data-phase={phase} data-muted={muted || undefined} role="group" aria-label="Spoken conversation">
      <button ref={talk.orb} type="button" className="talk-orb" aria-label={PRESS[phase]} disabled={idle} onClick={talk.press}>
        <Icon name={muted && idle ? "mic" : phase === "speaking" || phase === "thinking" ? "stop" : phase === "hearing" ? "check" : "wave"} size={26} />
      </button>
      <div className="talk-words">
        <strong role="status">{says}</strong>
        {note ? <span className="talk-note" role="alert">{note}</span> : heard && phase !== "opening" && <span>“{heard}”</span>}
      </div>
      <div className="talk-buttons">
        <Button size="sm" icon="mic" variant={muted ? "primary" : "secondary"} aria-pressed={muted} onClick={() => talk.mute(!muted)}>{muted ? "Unmute" : "Mute"}</Button>
        <Button size="sm" icon="close" onClick={talk.end}>End</Button>
      </div>
    </div>
  );
}
