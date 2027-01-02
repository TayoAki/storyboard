"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, Card, IconButton, PageHeader, Row, Tooltip, useDisclosure, useToast } from "@/components/ui";
import { LabelDialog } from "./LabelDialog";
import { threadState } from "./list-state";
import type { Writing } from "@/components/compose/InlineComposer";
import { Reader, replyWriting } from "./Reader";
import { replyTarget, useThreadExtras } from "./useThreadExtras";
import { RecentChanges } from "./RecentChanges";
import { useMailPrefs } from "./MailPrefs";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { SnoozeDialog } from "./SnoozeDialog";
import { COMPOSE, threadHref, type MailAction, type ThreadData } from "./types";
import { useMailActions, type ActionList } from "./useMailActions";
import { useMailKeys, type MailKeyHandlers } from "./useMailKeys";
import { useMailVoice } from "./useMailVoice";
import { receivedFrom, snoozedUntil } from "./voice-words";
import { useAutoRead, useThread } from "./useThread";

/** There is no list on this page, so there is nothing to show at once or put back in one. */
const NO_LIST: ActionList = { listKey: () => "", refresh: async () => {}, applyNow: () => {}, settle: () => {}, restore: () => {} };
const nothing = () => {};

/** One conversation on a page of its own, at an address that can be linked to. */
export function ThreadScreen({ threadId, initial, labels: known }: { threadId: string; initial: ThreadData | null; labels: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const thread = useThread(threadId, { initial, poll: true });
  const [recentTick, setRecentTick] = useState(0);
  const prefs = useMailPrefs();
  const [snoozing, setSnoozing] = useState(false);
  const [labelling, setLabelling] = useState(false);
  const [writing, setWriting] = useState<Writing | null>(null);
  const help = useDisclosure();
  const recent = useDisclosure();
  const actions = useMailActions(NO_LIST, {
    onSettled: (_ids, quiet) => {
      if (!quiet) thread.reload();
      setRecentTick((tick) => tick + 1);
    },
  });
  const targets = [{ threadId }];
  useAutoRead(threadId, prefs.markRead === "opened" ? thread.data : null, () => void actions.run({ op: "mark_read" }, targets, { quiet: true }));

  const extras = useThreadExtras(thread.data);
  const state = thread.data ? threadState(thread.data) : null;
  const labels = useMemo(() => [...new Set([...known, ...(state?.labels ?? [])])].sort(), [known, state?.labels]);
  const returnTo = threadHref(threadId);
  const back = () => router.push("/mail");
  const act = (action: MailAction) => {
    if (!state) return;
    thread.patch(action);
    void actions.run(action, targets);
    // Staying here would only mark it read again.
    if (action.op === "mark_unread" || action.op === "trash") back();
  };
  const compose = (kind: "reply" | "replyAll" | "forward") => {
    if (!thread.data) return;
    const target = replyTarget(thread.data.thread.messages);
    const next = kind === "reply" ? replyWriting(thread.data) : target && { kind, id: target.id };
    if (next) setWriting(next);
    else toast.error("Nothing to reply to", "This conversation only has an unsent draft.");
  };

  const keys: MailKeyHandlers = {
    move: nothing, open: nothing, select: nothing,
    delete: () => state && act({ op: state.inTrash ? "untrash" : "trash" }),
    archive: () => state?.hasReceived && !state.inTrash && act({ op: state.inInbox ? "archive" : "unarchive" }),
    star: () => state && act({ op: state.starred ? "unstar" : "star" }),
    read: () => act({ op: "mark_read" }),
    unread: () => state?.hasReceived && act({ op: "mark_unread" }),
    label: () => state && setLabelling(true),
    snooze: () => state?.hasReceived && state.inInbox && setSnoozing(true),
    search: back,
    reply: () => compose("reply"),
    replyAll: () => compose("replyAll"),
    forward: () => compose("forward"),
    compose: () => router.push(COMPOSE.fresh(returnTo)),
    help: help.onOpen,
    undo: () => void actions.undoLast(),
    block: extras.block, comment: extras.comment, translate: extras.translate, copy: () => void extras.copy(),
    back: () => !writing && !document.querySelector('[role="menu"]') && back(),
  };
  useMailKeys(keys);
  const nowhere = () => "There is only this conversation here. Say “go back” for the list.";
  useMailVoice(keys, {
    about: () => thread.data && { threadId, subject: thread.data.thread.subject, people: receivedFrom(thread.data).map((person) => person.name ?? person.email) },
    change: (action) => (state ? (act(action), 1) : null),
    snooze: async (until) => {
      const made = await actions.snoozeUntil([{ threadId, subject: thread.data?.thread.subject }], until);
      if (made) { void actions.snoozed(made.batchId, targets); back(); }
      return made ? snoozedUntil(until) : "";
    },
    answer: () => compose("reply"),
    own: { next: nowhere, previous: nowhere, select: nowhere, open: () => {} },
  });

  return (
    <>
      <PageHeader
        eyebrow="Mail"
        title="Conversation"
        actions={
          <Row gap={1}>
            <Button icon="arrow-left" size="sm" onClick={back}>Back to mail</Button>
            <Button icon="undo" size="sm" onClick={recent.onOpen}>Recent changes</Button>
            <Tooltip content="Keyboard shortcuts" decorative><IconButton icon="help" label="Keyboard shortcuts" onClick={help.onOpen} /></Tooltip>
          </Row>
        }
      />
      <Card flush>
        <Reader
          alone threadId={threadId} data={thread.data} loading={thread.loading} error={thread.error} onRetry={() => thread.reload(false)} onClose={back}
          onAction={act} onLabel={() => setLabelling(true)} onSnooze={() => setSnoozing(true)} onNavigate={(href) => router.push(href)} returnTo={returnTo}
          writing={writing} onWrite={setWriting} onWritten={() => { setWriting(null); thread.reload(); }}
        />
      </Card>
      <LabelDialog open={labelling} onClose={() => setLabelling(false)} count={1} labels={labels} current={state?.labels ?? []} onApply={act} />
      <SnoozeDialog open={snoozing} onClose={() => setSnoozing(false)} targets={[{ threadId, subject: thread.data?.thread.subject }]} onDone={(batchId) => { if (batchId) void actions.snoozed(batchId, targets); back(); }} />
      <ShortcutsDialog open={help.open} onClose={help.onClose} />
      <RecentChanges refreshKey={recentTick} open={recent.open} onClose={recent.onClose} onUndo={actions.undoBatch} subjectOf={(id) => (id === threadId ? (thread.data?.thread.subject ?? null) : null)} />
    </>
  );
}
