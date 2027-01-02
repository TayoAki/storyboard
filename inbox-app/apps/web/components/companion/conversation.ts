"use client";

import { CopilotKitCore, type FrontendTool } from "@copilotkit/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "@/components/ui";
import { cardFrom } from "@/lib/companion/cards";

/**
 * The conversation with the assistant, on CopilotKit's core (its own screens
 * are not used). This tab keeps it in sessionStorage for reloads, and the server
 * keeps it among the person's own chats, without what was looked up in mail or
 * in apps.
 */
export type Turn = { id: string; role: string; content?: unknown; toolCalls?: { id: string; function: { name: string; arguments: string } }[]; toolCallId?: string };
type Agent = NonNullable<ReturnType<CopilotKitCore["getAgent"]>>;
const KEEP = 40;

/** The newest part of a long conversation, beginning with something the person said so that no answer stands without its question. */
export function recent(messages: Turn[], keep = KEEP): Turn[] {
  if (messages.length <= keep) return messages;
  const from = messages.findIndex((message, index) => index >= messages.length - keep && message.role === "user");
  return from === -1 ? messages.slice(messages.findLastIndex((message) => message.role === "user")) : messages.slice(from);
}
/** The person's closing of the page half way leaves a tool call without an answer, which a model refuses to read. */
export function whole(messages: Turn[]): Turn[] {
  const answered = new Set(messages.filter((message) => message.role === "tool").map((message) => message.toolCallId));
  return messages.filter((message) => !message.toolCalls?.length || message.toolCalls.every((call) => answered.has(call.id)));
}

/** What is stored of a conversation: what was said, and the cards. Mail and other things that were looked up are not copied. */
export function forKeeping(messages: Turn[]): Turn[] {
  const names = new Map(messages.flatMap((message) => message.toolCalls ?? []).map((call) => [call.id, call.function.name]));
  return whole(messages).map((message) => (message.role === "tool" && !cardFrom(names.get(message.toolCallId ?? "") ?? "", message.content) ? { ...message, content: JSON.stringify({ note: "This was looked up earlier and is no longer here. Look again if it is needed." }) } : message));
}

/** Everything the assistant said since the person's last words, which can be several messages with lookups between them. */
export const answerIn = (messages: Turn[]): string => messages.slice(messages.findLastIndex((message) => message.role === "user") + 1).filter((message) => message.role === "assistant" && typeof message.content === "string" && message.content).map((message) => message.content).join("\n\n");

const readable = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  const json = /\{.*"error"\s*:\s*"((?:[^"\\]|\\.)*)"/s.exec(text);
  if (json) return JSON.parse(`"${json[1]}"`) as string;
  if (/failed to fetch|networkerror|load failed/i.test(text)) return "The server cannot be reached right now.";
  return "The assistant could not answer. Try again in a moment.";
};

export function useConversation(options: { storageKey: string; tools: FrontendTool<any>[]; context: string; onAnswer: (text: string) => void }) {
  const [messages, setMessages] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, showError] = useState<string | null>(null);
  const wrong = useRef<string | null>(null);
  const setError = useCallback((next: string | null, keepFirst = false) => { wrong.current = keepFirst ? wrong.current ?? next : next; showError(wrong.current); }, []);
  const [ready, setReady] = useState(false);
  const core = useRef<CopilotKitCore | null>(null);
  const agent = useRef<Agent | null>(null);
  const latest = useRef(options);
  const chatId = useRef("");
  const idKey = `${options.storageKey}:chat`;
  const nameChat = useCallback((id: string) => { chatId.current = id; try { sessionStorage.setItem(idKey, id); } catch { /* it gets a new name after a reload */ } }, [idKey]);
  latest.current = options;

  const keep = useCallback(() => {
    const said = forKeeping((agent.current?.messages ?? []) as Turn[]);
    // Not being able to keep it is no reason to disturb the conversation.
    if (said.some((message) => message.role === "user")) void apiRequest(`/api/assistant/chats/${chatId.current}`, { method: "PUT", body: { messages: said } });
  }, []);

  useEffect(() => {
    nameChat(sessionStorage.getItem(idKey) || crypto.randomUUID());
    const kit = new CopilotKitCore({
      runtimeUrl: "/api/copilotkit", runtimeTransport: "rest", credentials: "same-origin", defaultWebMCPTools: false,
      // Each tool is looked up when it is used, so it always sees the newest page and state.
      tools: latest.current.tools.map((tool) => ({ ...tool, handler: (args: any, more: any) => latest.current.tools.find((entry) => entry.name === tool.name)!.handler!(args, more) })),
    });
    core.current = kit;
    let detach = () => {};
    const adopt = () => {
      const found = kit.getAgent("default");
      if (!found || found === agent.current) return;
      detach();
      const before = agent.current?.messages;
      agent.current = found;
      let saved: Turn[] = [];
      try {
        saved = JSON.parse(sessionStorage.getItem(latest.current.storageKey) ?? "[]");
      } catch {
        // A conversation that cannot be read is a new one.
      }
      found.setMessages((before?.length ? before : whole(saved)) as never);
      const sync = () => setMessages([...(found.messages as Turn[])]);
      const subscription = found.subscribe({ onMessagesChanged: sync, onTextMessageContentEvent: sync, onRunFinalized: sync, onRunErrorEvent: ({ event }) => setError(readable(event.message)) });
      detach = () => subscription.unsubscribe();
      sync();
      setReady(true);
    };
    const subscription = kit.subscribe({
      onAgentsChanged: adopt,
      onRuntimeConnectionStatusChanged: adopt,
      onError: ({ error: problem }) => setError(readable(problem), true),
    });
    adopt();
    return () => {
      subscription.unsubscribe();
      detach();
      if (agent.current) kit.stopAgent({ agent: agent.current });
      agent.current = core.current = null;
    };
  }, [idKey, nameChat, setError]);

  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(latest.current.storageKey, JSON.stringify(recent(messages)));
    } catch {
      // Full or blocked storage: the conversation just does not survive a reload.
    }
  }, [messages, ready]);

  /** Asks it, and is done when the answer is complete: what was said, or what went wrong. */
  const send = useCallback(async (text: string): Promise<{ text: string; error: string | null }> => {
    if (!text.trim()) return { text: "", error: null };
    setError(null);
    setBusy(true);
    // Asked before the connection stands, just after opening: it waits rather than getting lost.
    for (let i = 0; i < 100 && !agent.current; i++) await new Promise((resolve) => setTimeout(resolve, 150));
    const kit = core.current;
    const current = agent.current;
    if (!kit || !current) {
      setBusy(false);
      setError("The assistant cannot be reached right now.");
      return { text: "", error: wrong.current };
    }
    const note = kit.addContext({ description: "The screen the person is looking at, and the screens there are", value: latest.current.context });
    current.setMessages(recent(whole(current.messages as Turn[])) as never);
    current.addMessage({ id: crypto.randomUUID(), role: "user", content: text.trim() });
    setMessages([...(current.messages as Turn[])]);
    try {
      await kit.runAgent({ agent: current });
      const last = (current.messages as Turn[]).at(-1);
      if (last?.role === "assistant" && typeof last.content === "string") latest.current.onAnswer(last.content);
    } catch (problem) {
      setError(readable(problem));
    } finally {
      kit.removeContext(note);
      setMessages([...(current.messages as Turn[])]);
      setBusy(false);
      keep();
    }
    return { text: answerIn(current.messages as Turn[]), error: wrong.current };
  }, [keep, setError]);
  const stop = useCallback(() => agent.current && core.current?.stopAgent({ agent: agent.current }), []);
  const clear = useCallback(() => {
    stop();
    agent.current?.setMessages([]);
    setMessages([]);
    setError(null);
    nameChat(crypto.randomUUID());
  }, [stop, nameChat, setError]);
  const open = useCallback(async (id: string) => {
    stop();
    const found = await apiRequest<{ messages: Turn[] }>(`/api/assistant/chats/${encodeURIComponent(id)}`, { method: "GET" });
    if (!found.ok) return setError(found.error);
    nameChat(id);
    agent.current?.setMessages(whole(found.data.messages) as never);
    setMessages([...((agent.current?.messages ?? []) as Turn[])]);
    setError(null);
  }, [stop, nameChat, setError]);
  /** Write what became of a card into the tool's own answer, so that the assistant knows and a reload shows it. */
  const note = useCallback((toolCallId: string, change: Record<string, unknown>) => {
    const current = agent.current;
    if (!current) return;
    current.setMessages((current.messages as Turn[]).map((message) => (message.role === "tool" && message.toolCallId === toolCallId ? { ...message, content: JSON.stringify({ ...JSON.parse(String(message.content)), note: undefined, ...change }) } : message)) as never);
    setMessages([...(current.messages as Turn[])]);
    keep();
  }, [keep]);
  return { messages, busy, error, ready, send, stop, clear, open, note, chatId, dismissError: () => setError(null) };
}
