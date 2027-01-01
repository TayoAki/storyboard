"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ASK_ASSISTANT } from "@/components/voice/registry";
import { Button, useHotkeys, type ShellNavItem } from "@/components/ui";
import { Pointer } from "./Pointer";
import "./companion.css";

// Loaded at the first opening: nobody waits for it who does not use it.
const Companion = dynamic(() => import("./Companion"), { ssr: false, loading: () => <aside className="companion" data-companion aria-label="Assistant" aria-busy="true" /> });
const OPEN = "companion-open";

/** The button for the assistant in the top bar. Whether it is open is kept for this tab, so that it stays while moving about. */
export function CompanionLauncher({ accountId, name, nav }: { accountId: string; name: string | null; nav: ShellNavItem[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(sessionStorage.getItem(OPEN) === "1"), []);
  useEffect(() => {
    // On a wide screen the page makes room, so that nothing it shows is covered.
    document.body.toggleAttribute("data-companion-open", open);
    return () => document.body.removeAttribute("data-companion-open");
  }, [open]);
  const set = (next: boolean) => {
    setOpen(next);
    sessionStorage.setItem(OPEN, next ? "1" : "0");
    if (!next) document.querySelector<HTMLElement>("[data-companion-launcher]")?.focus();
  };
  const openIt = useRef(set);
  openIt.current = set;
  useEffect(() => {
    // Asked aloud: it opens, and takes the question once it is there.
    const open = () => openIt.current(true);
    window.addEventListener(ASK_ASSISTANT, open);
    return () => window.removeEventListener(ASK_ASSISTANT, open);
  }, []);
  useHotkeys({ "mod+j": (event) => { event.preventDefault(); set(!open); } }, { allowInInputs: true });
  return (
    <>
      <Button size="sm" icon="zap" data-companion-launcher aria-expanded={open} title="Assistant (Ctrl+J, or ⌘J)" onClick={() => set(!open)}>Assistant</Button>
      {/* At the root: the top bar blurs what is behind it, which would hold a fixed panel inside it. */}
      {open && createPortal(<Companion accountId={accountId} name={name} nav={nav} onClose={() => set(false)} />, document.body)}
      <Pointer />
    </>
  );
}
