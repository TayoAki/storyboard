"use client";

import { meetingHref } from "@app/core";
import { useEffect, useState } from "react";
import { Button, IconButton } from "@/components/ui";
import { RecordDialog } from "./RecordDialog";
import { useRecorder } from "./recorder";

type Call = { ref: string; title: string; start: string; end: string; link: { url: string; name: string } | null };
/** Somebody changed which calls are offered. */
export const CALLS_CHANGED = "recorder-calls-changed";
const EARLY = 60_000;
const LATE = 15 * 60_000;
const KEY = "recorder-not-now";
const dismissed = (): string[] => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as string[]; } catch { return []; } };
const name = (call: Call) => `${call.ref} ${call.start}`;

/** When a call begins that the person wants recorded, the app offers it: one press and it records. */
export function RecordReminder() {
  const { phase } = useRecorder();
  const [calls, setCalls] = useState<Call[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [gone, setGone] = useState<string[]>([]);
  const [open, setOpen] = useState<Call | null>(null);
  useEffect(() => {
    setGone(dismissed());
    let last = 0;
    const load = async (force = false) => {
      if (!force && Date.now() - last < 240_000) return;
      last = Date.now();
      const answer = await fetch("/api/meetings/coming").catch(() => null);
      if (answer?.ok) setCalls(((await answer.json()) as { calls: Call[] }).calls);
      else last = 0;
    };
    const soon = setTimeout(() => void load(), 3_000);
    const tick = setInterval(() => { setNow(Date.now()); void load(); }, 15_000);
    const back = () => { if (!document.hidden) { setNow(Date.now()); void load(); } };
    const changed = () => void load(true);
    document.addEventListener("visibilitychange", back);
    window.addEventListener(CALLS_CHANGED, changed);
    return () => { clearTimeout(soon); clearInterval(tick); document.removeEventListener("visibilitychange", back); window.removeEventListener(CALLS_CHANGED, changed); };
  }, []);
  const due = calls.find((call) => { const start = Date.parse(call.start); return now >= start - EARLY && now < Math.min(Date.parse(call.end), start + LATE) && !gone.includes(name(call)); });
  const which = due ? name(due) : "";
  useEffect(() => {
    if (!due || !("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
    const notice = new Notification(`Record “${due.title}”?`, { body: "It is starting now.", tag: which });
    notice.onclick = () => { window.focus(); notice.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [which]);
  const away = (call: Call) => { const next = [...gone, name(call)]; setGone(next); try { sessionStorage.setItem(KEY, JSON.stringify(next)); } catch { /* only until the next page */ } };
  return (
    <>
      {due && phase === "off" && !open && (
        <div className="rec-bar" role="alertdialog" aria-label="A call is starting">
          <div className="rec-main">
            <span className="rec-dot" aria-hidden="true" />
            <div className="rec-title"><a href={meetingHref(due.ref)}>{due.title}</a><span>{Date.parse(due.start) > now ? "Starts in a moment" : "Has started"}</span></div>
            <Button size="sm" variant="primary" icon="record" onClick={() => setOpen(due)}>Record it</Button>
            <IconButton size="sm" icon="close" label="Not this one" variant="ghost" onClick={() => away(due)} />
          </div>
        </div>
      )}
      {open && <RecordDialog meeting={{ ref: open.ref, title: open.title, link: open.link }} onClose={() => { away(open); setOpen(null); }} />}
    </>
  );
}
