"use client";

import "./mail.css";
import { Badge, Button, DateTime, DropdownMenu, ErrorState, IconButton, Row, Skeleton } from "@/components/ui";
import { InlineComposer, type Writing } from "@/components/compose/InlineComposer";
import { TeamBar } from "@/components/team/Presence";
import { AppDecisions } from "./AppDecisions";
import { threadState } from "./list-state";
import { MessageCard } from "./MessageCard";
import { useMailRights } from "./Rights";
import { threadHref, type MailAction, type MailMessage, type ThreadData } from "./types";

type Props = {
  threadId: string;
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
  /** To the conversation above or below in the list. Left out when there is none that way. */
  onPrevious?: () => void;
  onNext?: () => void;
  /** The answer being written under the conversation, if any. */
  writing: Writing | null;
  onWrite: (writing: Writing) => void;
  onWritten: () => void;
};

/** The message a reply answers: the newest one someone else sent, or the newest of all. */
export const replyTarget = (messages: MailMessage[]) => [...messages].reverse().find((message) => !message.isOutbound) ?? messages[messages.length - 1] ?? null;

/** What "Reply" opens: the answer already waiting in Drafts, so that there are never two, or a new one. */
export function replyWriting(data: ThreadData): Writing | null {
  const { drafts, messages } = data.thread;
  const draft = drafts[drafts.length - 1];
  const target = replyTarget(messages);
  return draft ? { kind: "draft", id: draft.draftId } : target ? { kind: "reply", id: target.id } : null;
}

/** The reading pane: one conversation, every message in order, what the app did, and the answer at the end. */
export function Reader({ threadId, data, loading, error, onRetry, onClose, onAction, onLabel, onSnooze, onNavigate, returnTo, alone, onPrevious, onNext, writing, onWrite, onWritten }: Props) {
  const { act } = useMailRights();
  const state = data && !loading && !error ? threadState(data) : null;
  const target = data ? replyTarget(data.thread.messages) : null;
  const tools = (
    <div className="mail-reader-bar" role="toolbar" aria-label="This conversation">
      {!alone && <IconButton icon="close" label="Close the conversation" onClick={onClose} />}
      {!alone && <IconButton icon="chevron-up" label="Previous conversation" disabled={!onPrevious} onClick={onPrevious} />}
      {!alone && <IconButton icon="chevron-down" label="Next conversation" disabled={!onNext} onClick={onNext} />}
      <span className="mail-reader-bar-gap" />
      {act && state?.hasReceived && (state.inInbox
        ? <IconButton icon="archive" label="Archive" onClick={() => onAction({ op: "archive" })} />
        : <IconButton icon="inbox" label="Move to inbox" onClick={() => onAction({ op: "unarchive" })} />)}
      {act && state?.hasReceived && state.inInbox && <IconButton icon="clock" label="Snooze" onClick={onSnooze} />}
      {act && state?.hasReceived && <IconButton icon="mail" label="Mark unread" onClick={() => onAction({ op: "mark_unread" })} />}
      {act && state && <IconButton icon="star" label={state.starred ? "Remove star" : "Star"} aria-pressed={state.starred} className={state.starred ? "mail-starred" : undefined} onClick={() => onAction({ op: state.starred ? "unstar" : "star" })} />}
      {act && state && <IconButton icon="tag" label="Labels" onClick={onLabel} />}
      {state && (
        <DropdownMenu
          label="More for this conversation" placement="bottom-end" trigger={<IconButton icon="more" label="More for this conversation" />}
          items={[
            ...(act && target ? [{ label: "Make a task", icon: "check-circle", onSelect: () => onNavigate(`/tasks/new?message=${encodeURIComponent(target.id)}`) } as const] : []),
            ...(alone ? [] : [{ label: "Open on its own page", icon: "external", onSelect: () => onNavigate(threadHref(threadId)) } as const]),
            { label: "Print", icon: "download", onSelect: () => onNavigate(`${threadHref(threadId)}/print`) },
          ]}
        />
      )}
    </div>
  );
  if (error) {
    return (
      <div className="mail-reader">
        {tools}
        <div className="mail-reader-body">
          <ErrorState
            title={error.missing ? "This conversation is not in the mailbox" : "The conversation could not be loaded"}
            message={error.missing ? "It may have been deleted, or the link is for another mailbox." : error.message}
            action={<Row gap={2}>{!error.missing && <Button onClick={onRetry}>Try again</Button>}<Button variant="ghost" onClick={onClose}>Back to the list</Button></Row>}
          />
        </div>
      </div>
    );
  }
  if (!data || !state) return <div className="mail-reader">{tools}<div className="mail-reader-body" aria-busy="true"><Skeleton lines={6} /></div></div>;

  const { thread, decisions } = data;
  const lastIndex = thread.messages.length - 1;
  const answer = replyWriting(data);
  return (
    <div className="mail-reader">
      {tools}
      <div className="mail-reader-body">
        <header className="mail-reader-head">
          <h2>{thread.subject || "(no subject)"}</h2>
          {(state.labels.length > 0 || (state.hasReceived && !state.inInbox)) && (
            <Row gap={1}>
              {state.hasReceived && !state.inInbox && <Badge icon="archive">Archived</Badge>}
              {state.labels.map((label) => <Badge key={label} tone="info" icon="tag">{label}</Badge>)}
            </Row>
          )}
          <TeamBar key={threadId} threadId={threadId} />
        </header>

        <div>
          {thread.messages.map((message, index) => (
            <MessageCard key={message.id} message={message} startOpen={index === lastIndex || message.isRead === false} returnTo={returnTo} onNavigate={onNavigate} onWrite={onWrite} />
          ))}
          {thread.messages.length === 0 && thread.drafts.length === 0 && <p className="ui-muted">This conversation has no messages.</p>}
        </div>

        {!writing && thread.drafts.map((draft) => (
          <section key={draft.draftId} aria-label="Unsent draft" className="mail-draft">
            <p className="ui-muted"><strong className="mail-row-draft">Draft, not sent</strong> to {draft.to.join(", ") || "(no one yet)"} · saved <DateTime value={draft.updatedAt} /></p>
            <div className="mail-draft-text">{draft.body || "(empty)"}</div>
            {act && <Row><Button variant="primary" size="sm" icon="edit" onClick={() => onWrite({ kind: "draft", id: draft.draftId })}>Edit and send</Button></Row>}
          </section>
        ))}
        {writing && <InlineComposer key={`${writing.kind}:${writing.id}`} writing={writing} threadId={threadId} onDone={onWritten} />}

        <AppDecisions decisions={decisions} messages={thread.messages} />
      </div>
      {act && target && !writing && (
        <div className="mail-reply-bar">
          <Button variant={thread.drafts.length > 0 ? "secondary" : "primary"} icon="reply" onClick={() => answer && onWrite(answer)}>Reply</Button>
          <Button icon="users" onClick={() => onWrite({ kind: "replyAll", id: target.id })}>Reply all</Button>
          <Button icon="arrow-right" onClick={() => onWrite({ kind: "forward", id: target.id })}>Forward</Button>
        </div>
      )}
    </div>
  );
}
