"use client";

import "./mail.css";
import { Badge, Button, DateTime, DropdownMenu, ErrorState, IconButton, Row, Skeleton } from "@/components/ui";
import { InlineComposer, type Writing } from "@/components/compose/InlineComposer";
import { TeamBar } from "@/components/team/Presence";
import { AppDecisions } from "./AppDecisions";
import { threadState } from "./list-state";
import { MessageCard } from "./MessageCard";
import { ProjectPicker } from "@/components/projects/ProjectPicker";
import { RichBody } from "./RichBody";
import { useMailRights } from "./Rights";
import { LabelChip } from "./LabelChip";
import { replyTarget, useThreadExtras } from "./useThreadExtras";
import { threadHref, type MailAction, type ThreadData } from "./types";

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
  /** True when the list is beside it. Otherwise it fills the screen. */
  split?: boolean;
  /** To the conversation above or below in the list. Left out when there is none that way. */
  onPrevious?: () => void;
  onNext?: () => void;
  /** The answer being written under the conversation, if any. */
  writing: Writing | null;
  onWrite: (writing: Writing) => void;
  /** `done`: sent, and the conversation may be archived. */
  onWritten: (done?: boolean) => void;
};

/** What "Reply" opens: the answer already waiting in Drafts, so that there are never two, or a new one. */
export function replyWriting(data: ThreadData): Writing | null {
  const { drafts, messages } = data.thread;
  const draft = drafts[drafts.length - 1];
  const target = replyTarget(messages);
  return draft ? { kind: "draft", id: draft.draftId } : target ? { kind: "reply", id: target.id } : null;
}

/** The reading pane: one conversation, every message in order, what the app did, and the answer at the end. */
export function Reader({ threadId, data, loading, error, onRetry, onClose, onAction, onLabel, onSnooze, onNavigate, returnTo, alone, split, onPrevious, onNext, writing, onWrite, onWritten }: Props) {
  const { act } = useMailRights();
  const state = data && !loading && !error ? threadState(data) : null;
  const target = data ? replyTarget(data.thread.messages) : null;
  const extras = useThreadExtras(data);
  const tools = (
    <div className="mail-reader-bar">
      {!alone && <IconButton icon={split ? "close" : "arrow-left"} label={split ? "Close the email" : "Back to the list"} onClick={onClose} />}
      <div className="mail-reader-title">
        {data && <h2>{data.thread.subject || "(no subject)"}</h2>}
        {data && <ProjectPicker threadId={threadId} mark={String(data.thread.messages.length)} />}
        {state?.labels.map((label) => <LabelChip key={label} name={label} />)}
        {state?.inTrash ? <Badge icon="trash" tone="warn">In the trash</Badge> : state?.hasReceived && !state.inInbox && <Badge icon="archive">Archived</Badge>}
      </div>
      <div className="mail-reader-tools" role="toolbar" aria-label="This email">
        {!alone && <IconButton className="mail-reader-step" icon="chevron-up" label="Previous email" disabled={!onPrevious} onClick={onPrevious} />}
        {!alone && <IconButton className="mail-reader-step" icon="chevron-down" label="Next email" disabled={!onNext} onClick={onNext} />}
        {act && state?.inTrash && <Button variant="ghost" icon="undo" nowrap onClick={() => onAction({ op: "untrash" })}>Put back</Button>}
        {act && state?.hasReceived && !state.inTrash && (state.inInbox
          ? <IconButton icon="archive" label="Archive" onClick={() => onAction({ op: "archive" })} />
          : <IconButton icon="inbox" label="Move to inbox" onClick={() => onAction({ op: "unarchive" })} />)}
        {act && data && data.thread.messages.length > 0 && !state?.inTrash && <IconButton icon="trash" label="Delete" onClick={() => onAction({ op: "trash" })} />}
        {act && state?.hasReceived && <IconButton icon="mail" label="Mark unread" onClick={() => onAction({ op: "mark_unread" })} />}
        {act && state?.hasReceived && state.inInbox && !state.inTrash && <Button variant="ghost" icon="clock" nowrap onClick={onSnooze}>Snooze</Button>}
        {state && <IconButton icon="chat" label="Comment for your team" onClick={extras.comment} />}
        {state && (
          <DropdownMenu
            label="More for this email" placement="bottom-end" trigger={<IconButton icon="more" label="More for this email" />}
            items={[
              ...(act ? [
                { label: "Label", icon: "tag", onSelect: onLabel } as const,
                { label: state.starred ? "Remove star" : "Star", icon: "star", onSelect: () => onAction({ op: state.starred ? "unstar" : "star" }) } as const,
                ...(extras.sender ? [
                  { label: "Stop mail from this sender", icon: "shield", onSelect: extras.block } as const,
                  { label: "Make a rule for this sender", icon: "zap", onSelect: () => onNavigate(`/rules/new?from=${encodeURIComponent(extras.sender!)}`) } as const,
                ] : []),
                ...(target ? [{ label: "Make a task", icon: "check-circle", onSelect: () => onNavigate(`/tasks/new?message=${encodeURIComponent(target.id)}`) } as const] : []),
                { type: "separator" } as const,
              ] : []),
              { label: "Translate", icon: "copy", onSelect: extras.translate },
              { label: "Copy the email", icon: "copy", onSelect: () => void extras.copy() },
              { label: "Print", icon: "download", onSelect: () => onNavigate(`${threadHref(threadId)}/print`) },
              ...(alone ? [] : [{ label: "Open on its own page", icon: "external", onSelect: () => onNavigate(threadHref(threadId)) } as const]),
            ]}
          />
        )}
      </div>
    </div>
  );
  if (error) {
    return (
      <div className="mail-reader" data-split={split || undefined}>
        {tools}
        <div className="mail-reader-body">
          <ErrorState
            title={error.missing ? "This conversation is not in the mailbox" : "The email could not be loaded"}
            message={error.missing ? "It may have been deleted, or the link is for another mailbox." : error.message}
            action={<Row gap={2}>{!error.missing && <Button onClick={onRetry}>Try again</Button>}<Button variant="ghost" onClick={onClose}>Back to the list</Button></Row>}
          />
        </div>
      </div>
    );
  }
  if (!data || !state) return <div className="mail-reader" data-split={split || undefined}>{tools}<div className="mail-reader-body" aria-busy="true"><Skeleton lines={6} /></div></div>;

  const { thread, decisions } = data;
  const lastIndex = thread.messages.length - 1;
  const answer = replyWriting(data);
  return (
    <div className="mail-reader" data-split={split || undefined}>
      {tools}
      <div className="mail-reader-body">
        <TeamBar key={threadId} threadId={threadId} />

        <div className="mail-messages">
          {thread.messages.map((message, index) => (
            <MessageCard key={message.id} message={message} startOpen={index === lastIndex || message.isRead === false} returnTo={returnTo} onNavigate={onNavigate} onWrite={onWrite} />
          ))}
          {thread.messages.length === 0 && thread.drafts.length === 0 && <p className="ui-muted">This conversation has no messages.</p>}
        </div>

        {!writing && thread.drafts.map((draft) => (
          <section key={draft.draftId} aria-label="Unsent draft" className="mail-draft">
            <p className="ui-muted"><strong className="mail-row-draft">Draft, not sent</strong> to {draft.to.join(", ") || "(no one yet)"} · saved <DateTime value={draft.updatedAt} /></p>
            <div className="mail-draft-text">{draft.body ? <RichBody text={draft.body} /> : "(empty)"}</div>
            {act && <Row><Button variant="primary" size="sm" icon="edit" onClick={() => onWrite({ kind: "draft", id: draft.draftId })}>Edit and send</Button></Row>}
          </section>
        ))}
        {writing && <InlineComposer key={`${writing.kind}:${writing.id}`} writing={writing} threadId={threadId} onDone={onWritten} />}

        {act && target && !writing && !state.inTrash && (
          <div className="mail-reply-bar">
            <Button icon="reply" onClick={() => answer && onWrite(answer)}>Reply</Button>
            <Button icon="users" onClick={() => onWrite({ kind: "replyAll", id: target.id })}>Reply all</Button>
            <Button icon="arrow-right" onClick={() => onWrite({ kind: "forward", id: target.id })}>Forward</Button>
          </div>
        )}
        <AppDecisions decisions={decisions} messages={thread.messages} canCorrect={act} onCorrected={onRetry} />
      </div>
    </div>
  );
}
