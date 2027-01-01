"use client";

import { useEffect, useSyncExternalStore } from "react";
import { apiRequest } from "@/components/ui";

/** The numbers and labels around the list: for the sidebar and the inbox tabs, which both show them. Read once for both. */
export type MailOverview = { mailbox: string; labels: string[]; /** The most that is counted; more shows as "99+". */ all: number; unread: number; tabs: Record<string, number>; /** Unread conversations in the inbox, by label. */ unreadByLabel: Record<string, number>; /** The categories that have senders. */ categories: { id: string; name: string; color: string; unread: number }[]; /** The pinned ones. */ projects: { id: string; name: string; color: number; unread: number }[] };

const EVERY_MS = 60_000;
let value: MailOverview | null = null;
let reading = false;
let again = false;
let wait: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

async function read() {
  if (reading) return void (again = true);
  reading = true;
  const result = await apiRequest<MailOverview>("/api/mail/overview", { method: "GET" });
  reading = false;
  if (result.ok) {
    value = result.data;
    listeners.forEach((tell) => tell());
  }
  if (again) {
    again = false;
    void read();
  }
}
/** Something in the mailbox changed: count again, once for a burst of changes. */
export function refreshOverview(): void {
  clearTimeout(wait);
  wait = setTimeout(() => void read(), 150);
}
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};
/** Null until the first answer. */
export function useMailOverview(): MailOverview | null {
  const now = useSyncExternalStore(subscribe, () => value, () => null);
  useEffect(() => {
    // What is known shows at once; it may have changed while another screen was open.
    refreshOverview();
    const timer = setInterval(() => document.visibilityState === "visible" && refreshOverview(), EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}
