"use client";

import type { AssistantMessageRow, AssistantProposalRow, AssistantThreadRow } from "@app/db";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Drawer, EmptyState, FormActions, Grow, Row, Skeleton, Stack, Textarea, apiRequest, useApi, useDisclosure } from "@/components/ui";
import { ChatMessages } from "./ChatMessages";
import { ThreadList } from "./ThreadList";
import { usePolling } from "./usePolling";

const STARTERS = ["Why was my latest email archived?", "What did my rules do today?", "Turn off my Newsletters rule", "Make a rule that stars emails from my accountant"];

type ThreadData = { thread: AssistantThreadRow; messages: AssistantMessageRow[] };

function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1100px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

/** The assistant conversation: history, messages, suggestion cards and the box to ask something. */
export function Chat(props: { threads: AssistantThreadRow[]; initialThreadId: string | null; initialMessages: AssistantMessageRow[]; onThreadChange: (id: string | null) => void }) {
  const api = useApi();
  const wide = useWide();
  const history = useDisclosure();
  const [threads, setThreads] = useState(props.threads);
  const [threadId, setThreadId] = useState(props.initialThreadId);
  const [messages, setMessages] = useState(props.initialMessages);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const waiting = messages.some((message) => message.status === "working");
  const { slow } = usePolling<ThreadData>(waiting && threadId ? `/api/assistant/threads/${threadId}` : null, (data) => {
    setMessages(data.messages);
    return !data.messages.some((message) => message.status === "working");
  }, { everyMs: 800 });

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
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
  const current = threads.find((thread) => thread.id === threadId);

  return (
    <Row align="start" gap={5} nowrap>
      {wide && (
        <div style={{ flex: "0 0 280px", minWidth: 0 }}>
          <Card title="Conversations" actions={<Button size="sm" icon="plus" onClick={() => void open(null)}>New</Button>}>
            {list}
          </Card>
        </div>
      )}
      <Grow>
        <Stack gap={4}>
          {!wide && (
            <Row justify="between">
              <strong style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: "1 1 120px" }}>{current?.title ?? "New conversation"}</strong>
              <Row>
                <Button size="sm" icon="list" onClick={history.onOpen}>History{threads.length ? ` (${threads.length})` : ""}</Button>
                <Button size="sm" icon="plus" onClick={() => void open(null)}>New</Button>
              </Row>
            </Row>
          )}

          {loading ? (
            <Skeleton lines={4} />
          ) : messages.length === 0 ? (
            <EmptyState
              icon="help"
              title="Ask about your mail or your rules"
              description="The assistant can explain what happened to an email and suggest rule changes. It never changes anything itself: every suggestion is a card you confirm."
              action={
                <Row justify="center">
                  {STARTERS.map((starter) => <Button key={starter} size="sm" style={{ whiteSpace: "normal", height: "auto", minHeight: 30, paddingBlock: 4 }} onClick={() => void send(starter)}>{starter}</Button>)}
                </Row>
              }
            />
          ) : (
            <ChatMessages messages={messages} slow={slow} onDecided={decided} />
          )}
          <div ref={end} />

          <form onSubmit={(event) => { event.preventDefault(); void send(text); }}>
            <Stack gap={2}>
              <Textarea
                aria-label="Message to the assistant"
                rows={2}
                value={text}
                maxLength={4000}
                placeholder="Why did this email get archived?"
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void send(text);
                  }
                }}
              />
              <FormActions error={api.error}>
                <Button type="submit" variant="primary" icon="send" loading={api.busy} disabled={!text.trim() || waiting}>Send</Button>
                <span className="ui-muted">{waiting ? "Waiting for the answer…" : "Enter to send, Shift+Enter for a new line."}</span>
              </FormActions>
            </Stack>
          </form>
          <Alert tone="info">The assistant sees your rules and a short summary of recent activity (sender, subject, what was done and why). It never sees the text of your emails, which the app does not keep.</Alert>
        </Stack>
      </Grow>

      <Drawer open={history.open} onClose={history.onClose} title="Conversations">
        {list}
      </Drawer>
    </Row>
  );
}
