"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ASK_ASSISTANT } from "@/components/voice/registry";
import { Button, useHotkeys, type ShellNavItem } from "@/components/ui";
import { useChatPlace } from "./chat-slot";
import { Pointer } from "./Pointer";
import "./companion.css";

// Loaded at the first opening: nobody waits for it who does not use it.
const Companion = dynamic(() => import("./Companion"), { ssr: false, loading: () => <aside className="companion" data-companion data-loading aria-label="Assistant" aria-busy="true" /> });
const OPEN = "companion-open";

/** The button for the assistant in the top bar. Whether it is open is kept for this tab, so that it stays while moving about. */
export function CompanionLauncher({ accountId, name, nav }: { accountId: string; name: string | null; nav: ShellNavItem[] }) {
  const [open, setOpen] = useState(false);
  const place = useChatPlace();
  useEffect(() => setOpen(sessionStorage.getItem(OPEN) === "1"), []);
  useEffect(() => {
    // On a wide screen the page makes room, so that nothing it shows is covered.
    document.body.toggleAttribute("data-companion-open", open && !place);
    return () => document.body.removeAttribute("data-companion-open");
  }, [open, place]);
  // Leaving the Chat screen in the middle of an answer, or of a spoken conversation: it goes on beside the next screen.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!place && held && document.querySelector(".companion[data-busy]")) openIt.current(true);
    setHeld(place !== null);
  }, [place, held]);
  const set = (next: boolean) => {
    setOpen(next);
    sessionStorage.setItem(OPEN, next ? "1" : "0");
    if (!next) document.querySelector<HTMLElement>("[data-companion-launcher]")?.focus();
  };
  const openIt = useRef(set);
  openIt.current = set;
  useEffect(() => {
    // Asked aloud: it opens, and takes the question once it is there.
    const open = () => void (document.querySelector(".companion[data-page]") || openIt.current(true));
    window.addEventListener(ASK_ASSISTANT, open);
    return () => window.removeEventListener(ASK_ASSISTANT, open);
  }, []);
  useHotkeys({ "mod+j": (event) => { event.preventDefault(); if (!place) set(!open); } }, { allowInInputs: true });
  return (
    <>
      {!place && <Button size="sm" icon="zap" data-companion-launcher aria-expanded={open} title="Assistant (Ctrl+J, or ⌘J)" onClick={() => set(!open)}>Assistant</Button>}
      {/* At the root: the top bar blurs what is behind it, which would hold a fixed panel inside it. */}
      {(open || place || held) && createPortal(<Companion accountId={accountId} name={name} nav={nav} place={place} onClose={() => set(false)} />, document.body)}
      <Pointer />
    </>
  );
}
