"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * The Chat screen only marks a place. The assistant itself lives above the
 * screens (CompanionLauncher) and is laid over that place, so that a
 * conversation goes on when it opens another screen: there it is the panel.
 */
let place: HTMLElement | null = null;
const listeners = new Set<() => void>();
const set = (next: HTMLElement | null) => { place = next; listeners.forEach((tell) => tell()); };
export const useChatPlace = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, () => place, () => null);

export function ChatPlace() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    set(ref.current);
    return () => set(null);
  }, []);
  return <div ref={ref} className="companion-place"><h1 className="ui-sr-only">Chat</h1></div>;
}
