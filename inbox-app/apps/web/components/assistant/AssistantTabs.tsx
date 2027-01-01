"use client";

import type { AssistantMessageRow, AssistantThreadRow } from "@app/db";
import { useState } from "react";
import { Tabs } from "@/components/ui";
import { Chat } from "./Chat";
import { DESCRIBE_START, DescribeRule, type DescribeState } from "./DescribeRule";

/** The two halves of the assistant screen. The tab and the open conversation are kept in the address, so a reload returns to the same place. */
export function AssistantTabs(props: { initialTab: "describe" | "chat"; threads: AssistantThreadRow[]; initialDraft?: { id: string; text: string } | null; initialThreadId: string | null; initialMessages: AssistantMessageRow[] }) {
  const [tab, setTab] = useState<string>(props.initialTab);
  const [threadId, setThreadId] = useState(props.initialThreadId);
  // Held here so a draft in progress survives a look at the chat tab.
  const [describe, setDescribe] = useState<DescribeState>(props.initialDraft ? { text: props.initialDraft.text, step: "working", draftId: props.initialDraft.id } : DESCRIBE_START);

  const remember = (nextTab: string, nextThread: string | null) => {
    const query = new URLSearchParams();
    if (nextTab === "chat") query.set("tab", "chat");
    if (nextTab === "chat" && nextThread) query.set("thread", nextThread);
    const text = query.toString();
    window.history.replaceState(null, "", text ? `/assistant?${text}` : "/assistant");
  };

  return (
    <Tabs
      label="Assistant"
      value={tab}
      onChange={(next) => {
        setTab(next);
        remember(next, threadId);
      }}
      items={[
        { id: "describe", label: "Describe a rule", content: <DescribeRule key={props.initialDraft?.id} state={describe} onChange={setDescribe} /> },
        {
          id: "chat",
          label: "Ask the assistant",
          content: (
            <Chat
              threads={props.threads}
              initialThreadId={threadId}
              initialMessages={threadId === props.initialThreadId ? props.initialMessages : []}
              onThreadChange={(id) => {
                setThreadId(id);
                remember("chat", id);
              }}
            />
          ),
        },
      ]}
    />
  );
}
