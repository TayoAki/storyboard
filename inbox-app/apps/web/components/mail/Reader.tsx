"use client";

import { Badge, Button, CodeBlock, DateTime, EmptyState, ErrorState, IconButton, Row, ShortcutHint, Skeleton, Stack, Tooltip } from "@/components/ui";
import { TeamBar } from "@/components/team/Presence";
import { AppDecisions } from "./AppDecisions";
import { threadState } from "./list-state";
import { MessageCard } from "./MessageCard";
import { useMailRights } from "./Rights";
import { COMPOSE, threadHref, type MailAction, type MailMessage, type ThreadData } from "./types";

type Props = {
  threadId: string | null;
  data: ThreadData | null;
  loading: boolean;
  error: { message: string; missing: boolean } | null;
  onRetry: () => void;
  onClose: () => void;
  onAction: (action: MailAction) => void;
  onLabel: () => void;
  onSnooze: () => void;
  onNavigate: (href: string) => void;
  /** The address of this screen, for coming back from the writing screen. */
  returnTo: string;
  /** True on the page that shows one conversation only: there is no list beside it. */
  alone?: boolean;
};

/** The message a reply answers: the newest one someone else sent, or the newest of all. */
export const replyTarget = (messages: MailMessage[]) => [...messages].reverse().find((message) => !message.isOutbound) ?? messages[messages.length - 1] ?? null;

/** The reading pane: one conversation, every message in order, with its actions and what the app did. */
export function Reader({ threadId, data, loading, error, onRetry, onClose, onAction, onLabel, onSnooze, onNavigate, returnTo, alone }: Props) {
  const { act } = useMailRights();
  if (!threadId) {
    return (
      <div style={{ display: "grid", placeItems: "center", height: "100%", padding: "var(--s-5)" }}>
        <EmptyState icon="mail" title="No conversation open" description={<>Choose one from the list. <ShortcutHint keys={["j", "k"]}>move</ShortcutHint> <ShortcutHint keys={["Enter", "o"]}>open</ShortcutHint> <ShortcutHint keys="?">all shortcuts</ShortcutHint></>} />
      </div>
    );
  }
  if (error) {
    return (
      <div style={{ padding: "var(--s-5)" }}>
        <ErrorState
          title={error.missing ? "This conversation is not in the mailbox" : "The conversation could not be loaded"}
          message={error.missing ? "It may have been deleted, or the link is for another mailbox." : error.message}
          action={<Row gap={2}>{!error.missing && <Button onClick={onRetry}>Try again</Button>}<Button variant="ghost" onClick={onClose}>Back to the list</Button></Row>}
        />
      </div>
    );
  }
  if (!data || loading) return <div style={{ padding: "var(--s-5)" }} aria-busy="true"><Skeleton lines={6} /></div>;

  const { thread, decisions } = data;
  const state = threadState(data);
  const target = replyTarget(thread.messages);
  const lastIndex = thread.messages.length - 1;
  return (
    <div style={{ padding: "var(--s-4)", display: "grid", gap: "var(--s-4)", alignContent: "start" }}>
      <header style={{ display: "grid", gap: "var(--s-2)" }}>
        <Row align="start" gap={2} nowrap>
          <h2 style={{ flex: 1, minWidth: 0, margin: 0, fontSize: "var(--text-xl)", overflowWrap: "anywhere" }}>{thread.subject || "(no subject)"}</h2>
          {!alone && <Tooltip content="Open on its own page" decorative><IconButton icon="external" label="Open the conversation on its own page" onClick={() => onNavigate(threadHref(threadId))} /></Tooltip>}
          {!alone && <Tooltip content="Close" decorative><IconButton icon="close" label="Close the conversation" onClick={onClose} /></Tooltip>}
        </Row>
        {(state.labels.length > 0 || state.starred || (state.hasReceived && !state.inInbox)) && (
          <Row gap={1}>
            {state.starred && <Badge tone="warn" icon="star">Starred</Badge>}
            {state.hasReceived && !state.inInbox && <Badge icon="archive">Archived</Badge>}
            {state.labels.map((label) => (
              <Badge key={label} tone="info" icon="tag">{label}</Badge>
            ))}
          </Row>
        )}
        <Row gap={2}>
          {act && target && (
            <>
              <Button variant="primary" size="sm" icon="reply" onClick={() => onNavigate(COMPOSE.reply(target.id, returnTo))}>Reply</Button>
              <Button size="sm" icon="users" onClick={() => onNavigate(COMPOSE.replyAll(target.id, returnTo))}>Reply all</Button>
              <Button size="sm" icon="arrow-right" onClick={() => onNavigate(COMPOSE.forward(target.id, returnTo))}>Forward</Button>
            </>
          )}
          {act && state.hasReceived && (state.inInbox
            ? <Button size="sm" icon="archive" onClick={() => onAction({ op: "archive" })}>Archive</Button>
            : <Button size="sm" icon="inbox" onClick={() => onAction({ op: "unarchive" })}>Move to inbox</Button>)}
          {act && state.hasReceived && state.inInbox && <Button size="sm" icon="clock" onClick={onSnooze}>Snooze</Button>}
          {act && target && <Button size="sm" icon="check-circle" onClick={() => onNavigate(`/tasks/new?message=${encodeURIComponent(target.id)}`)}>Make a task</Button>}
          {act && state.hasReceived && <Button size="sm" icon="mail" onClick={() => onAction({ op: "mark_unread" })}>Mark unread</Button>}
          {act && <Button size="sm" icon="star" aria-pressed={state.starred} onClick={() => onAction({ op: state.starred ? "unstar" : "star" })}>{state.starred ? "Remove star" : "Star"}</Button>}
          {act && <Button size="sm" icon="tag" onClick={onLabel}>Labels</Button>}
          <Button size="sm" icon="download" onClick={() => onNavigate(`${threadHref(threadId)}/print`)}>Print</Button>
        </Row>
        <TeamBar key={threadId} threadId={threadId} />
      </header>

      <AppDecisions decisions={decisions} messages={thread.messages} />

      <Stack gap={3}>
        {thread.messages.map((message, index) => (
          <MessageCard key={message.id} message={message} startOpen={index === lastIndex || message.isRead === false} returnTo={returnTo} onNavigate={onNavigate} />
        ))}
        {thread.messages.length === 0 && thread.drafts.length === 0 && <p className="ui-muted">This conversation has no messages.</p>}
        {thread.drafts.map((draft) => (
          <section key={draft.draftId} aria-label="Unsent draft" style={{ border: "1px dashed var(--field-line)", borderRadius: "var(--radius)", padding: "var(--s-3)", display: "grid", gap: "var(--s-2)" }}>
            <Row gap={2} align="center">
              <Badge tone="warn" icon="edit">Draft, not sent</Badge>
              <span className="ui-muted" style={{ overflowWrap: "anywhere" }}>To {draft.to.join(", ") || "(no one yet)"} · saved <DateTime value={draft.updatedAt} /></span>
            </Row>
            <CodeBlock>{draft.body || "(empty)"}</CodeBlock>
            {act && <Row><Button size="sm" icon="edit" onClick={() => onNavigate(COMPOSE.draft(draft.draftId, returnTo))}>Continue writing</Button></Row>}
          </section>
        ))}
      </Stack>
    </div>
  );
}
