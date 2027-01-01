"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Talking and listening with what the browser has built in. Nothing of it goes through our server; some browsers turn speech into text at their maker's. */
type Recognizer = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void; onresult: ((event: any) => void) | null; onerror: ((event: any) => void) | null; onend: (() => void) | null };

export function useListening(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const current = useRef<Recognizer | null>(null);
  const latest = useRef(onText);
  latest.current = onText;
  useEffect(() => {
    setSupported("SpeechRecognition" in window || "webkitSpeechRecognition" in window);
    return () => current.current?.abort();
  }, []);

  const start = useCallback(() => {
    if (current.current) return;
    const Kind = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Kind) return;
    speechSynthesis?.cancel();
    const recognizer: Recognizer = new Kind();
    let text = "";
    recognizer.lang = navigator.language || "en";
    recognizer.interimResults = true;
    recognizer.continuous = true;
    recognizer.onresult = (event) => {
      text = [...event.results].map((result: any) => result[0].transcript).join(" ").replace(/\s+/g, " ").trim();
      setHeard(text);
    };
    recognizer.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") setProblem("Your browser does not let this page use the microphone.");
      else if (event.error !== "aborted" && event.error !== "no-speech") setProblem("That could not be heard. Try again or type it.");
    };
    recognizer.onend = () => {
      current.current = null;
      setListening(false);
      setHeard("");
      if (text) latest.current(text);
    };
    current.current = recognizer;
    setProblem(null);
    setListening(true);
    recognizer.start();
  }, []);
  const stop = useCallback(() => current.current?.stop(), []);
  return { supported, listening, heard, problem, start, stop };
}

export function speak(text: string): void {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const plain = text.replace(/[*_`#>]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "a link").slice(0, 700);
  if (plain.trim()) speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(plain), { lang: navigator.language || "en", rate: 1.05 }));
}
export const hush = () => ("speechSynthesis" in window ? speechSynthesis.cancel() : undefined);
