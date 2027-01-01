"use client";

import type { AssistantMessageRow, AssistantProposalRow, AssistantThreadRow } from "@app/db";
import { useEffect, useRef, useState } from "react";
import { Button, Drawer, IconButton, Skeleton, apiRequest, useApi, useDisclosure } from "@/components/ui";
import { ChatMessages } from "./ChatMessages";
import { ThreadList } from "./ThreadList";
import { usePolling } from "./usePolling";
import "./chat.css";

/** What can be asked first. The labels are short; what is sent says what is wanted. */
const STARTERS = [
  { label: "What happened today?", text: "What did my rules do today?" },
  { label: "Explain my latest email", text: "Why did my latest email end up where it did?" },
  { label: "Suggest a rule", text: "Which rule would save me the most work? Suggest it." },
];

type ThreadData = { thread: AssistantThreadRow; messages: AssistantMessageRow[] };

/** The assistant conversation: history, messages, suggestion cards and the box to ask something. */
export function Chat(props: { /** What to call the person. */ name: string | null; threads: AssistantThreadRow[]; initialThreadId: string | null; initialMessages: AssistantMessageRow[]; onThreadChange: (id: string | null) => void }) {
  const api = useApi();
  const history = useDisclosure();
  const [threads, setThreads] = useState(props.threads);
  const box = useRef<HTMLTextAreaElement>(null);
  const [threadId, setThreadId] = useState(props.initialThreadId);
  const [messages, setMessages] = useState(props.initialMessages);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), [threadId]);

  const waiting = messages.some((message) => message.status === "working");
  const { slow } = usePolling<ThreadData>(waiting && threadId ? `/api/assistant/threads/${threadId}` : null, (data) => {
    setMessages(data.messages);
    return !data.messages.some((message) => message.status === "working");
  }, { everyMs: 800 });

  useEffect(() => {
    if (messages.length > 0) end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [messages.length, waiting]);

  async function open(id: string | null) {
    history.onClose();
    setThreadId(id);
    props.onThreadChange(id);
    api.clearError();
    if (!id) return setMessages([]);
    setLoading(true);
    const result = await apiRequest<ThreadData>(`/api/assistant/threads/${id}`, { method: "GET" });
    setLoading(false);
    setMessages(result.ok ? result.data.messages : []);
  }

  async function send(content: string) {
    const message = content.trim();
    if (!message || waiting || api.busy) return;
    const result = await api.run<{ threadId: string }>(threadId ? `/api/assistant/threads/${threadId}/messages` : "/api/assistant/threads", { body: { content: message }, refresh: false });
    if (!result.ok) return;
    setText("");
    const id = result.data.threadId;
    const [thread, list] = await Promise.all([apiRequest<ThreadData>(`/api/assistant/threads/${id}`, { method: "GET" }), apiRequest<{ threads: AssistantThreadRow[] }>("/api/assistant/threads", { method: "GET" })]);
    if (thread.ok) setMessages(thread.data.messages);
    if (list.ok) setThreads(list.data.threads);
    if (id !== threadId) {
      setThreadId(id);
      props.onThreadChange(id);
    }
  }

  const decided = (id: string, status: AssistantProposalRow["status"]) =>
    setMessages((current) => current.map((message) => ({ ...message, proposals: message.proposals.map((proposal) => (proposal.id === id ? { ...proposal, status } : proposal)) })));

  const list = (
    <ThreadList
      threads={threads}
      selected={threadId}
      onSelect={(id) => void open(id)}
      onRenamed={(id, title) => setThreads((current) => current.map((thread) => (thread.id === id ? { ...thread, title } : thread)))}
      onDeleted={(id) => {
        setThreads((current) => current.filter((thread) => thread.id !== id));
        if (id === threadId) void open(null);
      }}
    />
  );
  const empty = messages.length === 0 && !loading;

  const ask = (
    <form className="chat-box" onSubmit={(event) => { event.preventDefault(); void send(text); }}>
      <textarea
        ref={box} aria-label="Message to the assistant" rows={2} value={text} maxLength={4000} placeholder="Ask me anything" onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send(text);
          }
        }}
      />
      <IconButton type="submit" icon="send" variant="primary" label="Send" loading={api.busy} disabled={!text.trim() || waiting} />
    </form>
  );
  return (
    <div className="chat" data-empty={empty || undefined}>
      <div className="chat-tools">
        {!empty && <Button size="sm" variant="ghost" icon="plus" onClick={() => void open(null)}>New chat</Button>}
        <IconButton icon="clock" label={`Earlier chats (${threads.length})`} onClick={history.onOpen} />
      </div>
      {loading ? <Skeleton lines={4} /> : empty ? <h1 className="chat-hello">{props.name ? `Hello, ${props.name}` : "Hello"}</h1> : <ChatMessages messages={messages} slow={slow} onDecided={decided} />}
      <div ref={end} />
      <div className="chat-ask">
        {api.error && <p className="ui-error" role="alert">{api.error}</p>}
        {ask}
        {empty && <div className="chat-starters">{STARTERS.map((starter) => <button key={starter.label} type="button" onClick={() => void send(starter.text)}>{starter.label}</button>)}</div>}
        <p className="chat-note">It sees your rules and what was done with your mail, never the text of your emails. You confirm every change.</p>
      </div>
      <Drawer open={history.open} onClose={history.onClose} title="Earlier chats">{list}</Drawer>
    </div>
  );
}
