"use client";

import { clock } from "@app/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton, Spinner, useConfirm, useToast } from "@/components/ui";
import { continueRecorder, discardRecorder, finishRecorder, finishWithoutRest, keepGoing, listensHere, onRecorderLevel, pauseRecorder, recordedMs, resumeRecorder, useRecorder, wakeRecorder, type RecorderState } from "./recorder";
import { RecordReminder } from "./RecordReminder";
import "./recorder.css";

function Levels({ call }: { call: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => onRecorderLevel((track, level) => box.current?.style.setProperty(track === "them" ? "--them" : "--me", Math.min(1, level * 6).toFixed(2))), []);
  return <span ref={box} className="rec-levels" aria-hidden="true"><i data-side="me" title="You" />{call && <i data-side="them" title="The call" />}</span>;
}
function Time({ state }: { state: RecorderState }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const tick = setInterval(() => setNow(Date.now()), 1_000); return () => clearInterval(tick); }, []);
  return <span className="rec-time">{clock(Math.max(0, recordedMs(Math.max(now, state.since))))}</span>;
}

/** On every screen while something is recorded: that it is, for how long, and the buttons to pause and finish. */
export function RecorderBar({ accountId }: { accountId: string }) {
  const state = useRecorder();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); void wakeRecorder(accountId); }, [accountId]);
  useEffect(() => {
    const done = (event: Event) => {
      const { id } = (event as CustomEvent<{ id: string }>).detail;
      toast.success("The recording is finished", "The notes are being written.");
      router.push(`/meetings/recorded/${id}`);
      router.refresh();
    };
    window.addEventListener("recording-finished", done);
    return () => window.removeEventListener("recording-finished", done);
  }, [router, toast]);
  // Once a call is closed nobody is left to record. It finishes by itself, unless the person says otherwise.
  useEffect(() => {
    if (state.about !== "ended") return;
    const soon = setTimeout(() => void finishRecorder(), 45_000);
    return () => clearTimeout(soon);
  }, [state.about]);
  if (!ready) return null;

  const { phase, title, left, note, tone, about } = state;
  const live = phase === "on" || phase === "paused";
  const discard = async () => {
    if (await confirm({ title: "Delete this recording?", message: "Everything that was written down from it is deleted. It cannot be undone.", confirmLabel: "Delete", danger: true })) await discardRecorder();
  };
  // The rest cannot be written down just now. Waiting is fine, but nobody should have to.
  const stuck = phase === "finishing" && tone === "warn" && left > 0;
  const giveUp = async () => {
    if (await confirm({ title: "Finish without the rest?", message: `${left} ${left === 1 ? "piece" : "pieces"} of the recording could not be written down and will be missing.`, confirmLabel: "Finish anyway", danger: true })) await finishWithoutRest();
  };
  const goOn = () => continueRecorder().catch((error: Error) => toast.error("Could not go on recording", error.message));
  const says = phase === "opening" ? "Opening the sound…" : phase === "reading" ? "Reading the file…" : phase === "cut" ? "This recording was interrupted. What was said is safe."
    : phase === "finishing" ? `Writing down the rest${left ? `: ${left} ${left === 1 ? "piece" : "pieces"} left` : "…"}${listensHere() ? ". Keep this tab open." : ""}` : phase === "paused" ? "Paused" : "";
  return createPortal(
    <>
      <RecordReminder />
      <div className="ui-sr-only" role="status">{phase === "on" ? `Recording ${title}` : says}</div>
      {phase !== "off" && (
        <div className="rec-bar" data-phase={phase} role="group" aria-label="Recording a meeting">
          <div className="rec-main">
            {live ? <span className="rec-dot" aria-hidden="true" /> : phase === "cut" ? null : <Spinner size="sm" />}
            <div className="rec-title">{state.id ? <Link href={`/meetings/recorded/${state.id}`}>{title}</Link> : <strong>{title}</strong>}{says && <span>{says}</span>}</div>
            {live && <><Time state={state} /><Levels call={state.source === "call"} /></>}
            {phase === "on" && <IconButton size="sm" icon="pause" label="Pause the recording" variant="ghost" onClick={pauseRecorder} />}
            {phase === "paused" && <Button size="sm" onClick={resumeRecorder}>Go on</Button>}
            {phase === "cut" && <Button size="sm" onClick={goOn}>Go on recording</Button>}
            {(live || phase === "cut") && <Button size="sm" variant="primary" onClick={() => void finishRecorder()}>Finish</Button>}
            {stuck && <Button size="sm" onClick={giveUp}>Finish without the rest</Button>}
            {(live || phase === "cut" || stuck) && <IconButton size="sm" icon="trash" label="Delete this recording" variant="ghost" onClick={discard} />}
          </div>
          {note && <p className="rec-note" data-tone={tone}>{note}{about === "ended" && <> It finishes by itself in a moment. <button type="button" className="rec-link" onClick={keepGoing}>Keep recording</button></>}</p>}
        </div>
      )}
    </>,
    document.body,
  );
}
