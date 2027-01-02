"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { openEars } from "@/components/voice/ears";
import { engineFor } from "@/components/voice/listen";
import { openMouth } from "@/components/voice/mouth";
import { holdTalk, loadVoiceInfo, voiceInfo } from "@/components/voice/session";
import { chime } from "@/components/voice/speech";
import { Talk, type TalkState } from "@/components/voice/talk";
import { ListenError } from "@/components/voice/listen";

type Chat = { send: (words: string) => Promise<{ text: string; error: string | null }>; stop: () => void; /** The answer so far. */ answer: string };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const OPEN_CARD = ".companion-card:not([data-settled])";

/** The suggestion of the newest answer, when there is exactly one: an older one is not what a "yes" is about. */
function openCard(log: HTMLElement | null): HTMLElement | null {
  const asked = [...(log?.querySelectorAll(".companion-said") ?? [])].at(-1);
  const cards = [...(log?.querySelectorAll<HTMLElement>(OPEN_CARD) ?? [])].filter((card) => !asked || asked.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING);
  return cards.length === 1 ? cards[0]! : null;
}
async function press(card: HTMLElement): Promise<string> {
  card.querySelector<HTMLButtonElement>("[data-accept]")?.click();
  // What came of it is written on the card, where everybody can read it.
  for (let tries = 0; tries < 300 && card.isConnected; tries++) {
    await wait(120);
    const wrong = card.querySelector('[role="alert"]')?.textContent;
    if (wrong) return `That did not work. ${wrong}`;
    if (card.hasAttribute("data-settled")) return card.querySelector("footer span")?.textContent || "Done.";
  }
  return "It is taking longer than usual. See the card on the screen.";
}

/** Talking with the assistant without touching anything: for as long as this is open, the microphone is too. */
export function useTalk(log: RefObject<HTMLElement | null>, chat: Chat) {
  const [state, setState] = useState<TalkState | null>(null);
  const [ended, setEnded] = useState("");
  const talk = useRef<Talk | null>(null);
  const orb = useRef<HTMLButtonElement>(null);
  const latest = useRef(chat);
  latest.current = chat;

  const start = useCallback(() => {
    if (talk.current) return;
    setEnded("");
    // Made while the press still counts as one: a browser lets a page make sound only after that.
    const context = new AudioContext();
    void context.resume();
    chime("listen");
    let light: WakeLockSentinel | null = null;
    const hidden = () => document.hidden && mine.end("I stopped listening when you left the page.");
    const mine: Talk = (talk.current = new Talk({
      ears: async (on) => {
        await Promise.race([loadVoiceInfo(), wait(1500)]);
        const engine = engineFor(voiceInfo().engine, voiceInfo().ai);
        if (!engine) throw new ListenError(window.isSecureContext ? "unsupported" : "insecure");
        return openEars(engine, navigator.language || "en", context, on);
      },
      mouth: (on) => openMouth(context, true, on),
      ask: (words) => latest.current.send(words),
      stopAnswer: () => latest.current.stop(),
      card: () => { const card = openCard(log.current); return card && { id: card.dataset.card ?? "", safe: card.dataset.spoken === "yes" }; },
      accept: async () => { const card = openCard(log.current); return card ? press(card) : "That suggestion is no longer there."; },
      decline: () => openCard(log.current)?.querySelector<HTMLButtonElement>("[data-decline]")?.click(),
      onLevel: (level) => orb.current?.style.setProperty("--level", level.toFixed(2)),
      onState: setState,
      onEnd: (why) => {
        talk.current = null;
        holdTalk(null);
        document.removeEventListener("visibilitychange", hidden);
        void light?.release().catch(() => {});
        void context.close().catch(() => {});
        setState(null);
        setEnded(why);
      },
    }));
    setState({ phase: "opening", muted: false, through: true, heard: "", note: "" });
    holdTalk(() => mine.end(""));
    document.addEventListener("visibilitychange", hidden);
    // A phone that is only being talked to would go dark.
    void navigator.wakeLock?.request("screen").then((lock) => { light = lock; if (talk.current !== mine) void lock.release(); }).catch(() => {});
  }, [log]);

  useEffect(() => { talk.current?.follow(chat.answer); }, [chat.answer]);
  useEffect(() => () => talk.current?.end(""), []);
  return { state, ended, orb, start, press: () => talk.current?.press(), mute: (on: boolean) => talk.current?.mute(on), end: () => talk.current?.end(""), forget: () => setEnded("") };
}
