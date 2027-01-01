"use client";

import type { AssistantMessageRow, AssistantThreadRow } from "@app/db";
import { Chat } from "./Chat";

/** The chat screen. The open conversation is kept in the address, so a reload returns to it. */
export function ChatHome(props: { name: string | null; threads: AssistantThreadRow[]; initialThreadId: string | null; initialMessages: AssistantMessageRow[] }) {
  return <Chat {...props} onThreadChange={(id) => window.history.replaceState(null, "", id ? `/assistant?thread=${encodeURIComponent(id)}` : "/assistant")} />;
}
