"use client";

import { voiceCommands, type VoiceCommand } from "@app/core";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "@/components/ui";
import { askToSend, confirmSend, dropQuestion, runSentence, textOf, waitsForYes, writeAnswer, type Outcome } from "@/components/voice/flow";
import { reach } from "@/components/voice/registry";
import { cancel, hearOnce, loadVoiceInfo, quiet, tell, voiceInfo } from "@/components/voice/session";
import { chime, hush, say } from "@/components/voice/speech";
import type { ThreadRow } from "./types";

export type Round = {
  /** The email it is at, or null when all have been gone through. */
  row: ThreadRow | null;
  /** Who it is from, as it is said. */
  from: (row: ThreadRow) => string;
  /** The ones after it, so that their summaries are ready in time. */
  coming: ThreadRow[];
  /** How many were archived, and so on, in words. */
  summary: () => string;
  keep: () => void;
  /** The answer is on its way: this one is done. */
  answered: (sendId: string) => void;
  /** How many were taken back, and how many answers had left already. */
  undoAll: () => Promise<{ back: number; gone: number }>;
};
type Step = "next" | "stay" | "stop";
const ASK = "Archive, later, answer, skip, or read it all?";
const plainly = (text: string) => text.replace(/[^\p{L}\p{N}\s.,!?'’:;%€$£@&()/-]/gu, " ").replace(/\s+/g, " ").trim();

/**
 * Reads the inbox aloud and does what is answered, one email after the other.
 * It talks or it listens, never both. What an email says is only ever spoken:
 * nothing in it is taken for an answer, because the microphone is off then.
 */
export function useReadAloud(round: Round) {
  const [on, setOn] = useState(false);
  const latest = useRef(round);
  latest.current = round;
  const run = useRef(0);
  const gists = useRef(new Map<string, Promise<string>>());

  /** What an email says in a sentence or two: from the AI, or else its beginning. */
  const gist = (row: ThreadRow): Promise<string> => {
    const known = gists.current.get(row.threadId);
    if (known) return known;
    const wanted = [row, ...latest.current.coming].filter((entry) => !gists.current.has(entry.threadId)).slice(0, 4);
    const asked = voiceInfo().ai ? apiRequest<{ gists: Record<string, string | null> }>("/api/voice/write", { body: { task: "gist", threadIds: wanted.map((entry) => entry.threadId) } }) : Promise.resolve(null);
    for (const entry of wanted) gists.current.set(entry.threadId, asked.then((answer) => (answer?.ok && answer.data.gists[entry.threadId]) || `${entry.subject || "No subject"}. ${plainly(entry.snippet).slice(0, 160)}`));
    return gists.current.get(row.threadId)!;
  };

  const stop = () => {
    run.current++;
    setOn(false);
    dropQuestion();
    cancel();
  };
  useEffect(() => () => { run.current++; hush(); }, []);

  /** One answer, asked for again once when it was not heard. Null: nobody is there. */
  const answer = async (mine: number): Promise<string | null> => {
    for (let tries = 0; tries < 2 && run.current === mine; tries++) {
      chime("listen");
      let broken: string | null = null;
      let silence = false;
      const heard = await hearOnce({ into: "Archive, later, answer, skip, read it all", auto: true, onTrouble: (error) => { if (error.trouble === "nothing") silence = true; else broken = error.message; } });
      if (run.current !== mine) return null;
      if (broken) { await tell(broken, { tone: "bad", aloud: true }); return null; }
      if (heard) { chime("heard"); return heard; }
      // Pressed away: that is a stop, not silence.
      if (!silence) { stop(); return null; }
      if (tries === 0) await tell(waitsForYes() ? "Send it, or change it?" : ASK, { aloud: true, tone: "ask" });
    }
    return null;
  };

  /** What came of one answer. */
  const act = async (heard: string, row: ThreadRow): Promise<Step> => {
    const speak = (outcome: Outcome) => (outcome.text ? tell(outcome.text, { tone: outcome.tone, aloud: true }) : Promise.resolve(true));
    const { timezone, labels } = voiceInfo();
    const commands = voiceCommands(heard, { now: new Date(), timezone, labels, round: true, writing: reach("writing") !== null });
    const one: VoiceCommand | null = commands?.length === 1 ? commands[0]! : null;
    if (!commands) { await speak({ text: `I heard “${heard}”. ${ASK}`, tone: "bad" }); return "stay"; }
    if (one?.do === "stop" || one?.do === "back") return "stop";
    if (one?.do === "keep") { latest.current.keep(); return "next"; }
    if (one?.do === "again") { await tell(await gist(row), { aloud: true }); return "stay"; }
    if (one?.do === "readAll" || one?.do === "readAloud") {
      const text = await textOf(row.threadId);
      void tell("Reading it all", { aloud: false });
      await say(text ? plainly(text) : "This email could not be read just now.", 2500);
      return "stay";
    }
    if (one?.do === "undoAll") {
      const { back, gone } = await latest.current.undoAll();
      const undone = back ? `${back === 1 ? "One change is" : `${back} changes are`} taken back.` : gone ? "" : "There is nothing to take back.";
      const late = gone ? `${gone === 1 ? "One answer was" : `${gone} answers were`} sent already.` : "";
      await speak({ text: `${undone} ${late}`.trim() });
      return "next";
    }
    if (one?.do === "tell" || one?.do === "rewrite") {
      const outcome = one.do === "tell" ? await writeAnswer(one.text, one.who) : await runSentence(heard, null);
      if (outcome.tone === "bad") { await speak(outcome); return "stay"; }
      const ask = askToSend();
      await say(`I wrote: ${reach("writing")?.own() ?? ""}`);
      await speak(ask);
      return "stay";
    }
    if ((one?.do === "yes" || one?.do === "send") && waitsForYes()) {
      const outcome = await confirmSend();
      await speak({ ...outcome, text: outcome.sendId ? "Sending." : outcome.text });
      if (!outcome.sendId) return "stay";
      latest.current.answered(outcome.sendId);
      return "next";
    }
    if (one?.do === "undo" && !reach("writing")) {
      await runSentence(heard, null);
      // The mailbox has to agree first; then the one before is back on the screen.
      for (let tries = 0; tries < 40 && latest.current.row?.threadId === row.threadId; tries++) await new Promise((resolve) => setTimeout(resolve, 150));
      return latest.current.row?.threadId === row.threadId ? "stay" : "next";
    }
    const outcome = await runSentence(heard, null);
    // Without a time, "snooze" opens the choice on the screen: that is a moment for the hands.
    if (one?.do === "snooze" && one.until === null) { await speak({ text: "Until when?", tone: "ask" }); return "stay"; }
    await speak(outcome);
    return outcome.tone ? "stay" : "next";
  };

  const start = async () => {
    const mine = ++run.current;
    setOn(true);
    await loadVoiceInfo();
    while (run.current === mine && latest.current.row) {
      const row = latest.current.row;
      const text = await gist(row);
      if (run.current !== mine) return;
      // Cut short by somebody who begins to talk: then it listens at once.
      await tell(`${latest.current.from(row)}. ${text}`, { aloud: true });
      let step: Step = "stay";
      while (step === "stay" && run.current === mine) {
        const heard = await answer(mine);
        if (run.current !== mine) return;
        if (heard === null) { setOn(false); return void tell("I stopped here. Press “Read to me” to go on.", { aloud: true }); }
        step = await act(heard, row);
        // The screen moved on by another way, with a button for example.
        if (step === "stay" && latest.current.row?.threadId !== row.threadId) step = "next";
      }
      if (step === "stop") break;
      // The page draws the next one.
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    if (run.current !== mine) return;
    setOn(false);
    const { row, summary } = latest.current;
    await tell(`${row ? "Stopped." : "That was all."} ${summary()}`, { aloud: true });
    if (!summary()) quiet();
  };
  return { on, start: () => void start(), stop };
}
