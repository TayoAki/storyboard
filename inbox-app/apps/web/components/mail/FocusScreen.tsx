"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, DateTime, EmptyState, ErrorState, LinkButton, ProgressBar, Row, Skeleton, Stack } from "@/components/ui";
import { addRows } from "./list-state";
import { useMailPrefs } from "./MailPrefs";
import { MessageBody } from "./MessageBody";
import { replyTarget } from "./useThreadExtras";
import { useMailRights } from "./Rights";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { SnoozeDialog } from "./SnoozeDialog";
import { COMPOSE, senderNames, threadHref, type ThreadRow } from "./types";
import { useMailActions, type ActionList } from "./useMailActions";
import { useMailKeys } from "./useMailKeys";
import { useThread } from "./useThread";

type Fate = "archived" | "kept" | "snoozed";
const nothing = () => {};

/**
 * One conversation at a time, nothing else on the screen: archive it, snooze
 * it, answer it or keep it, and the next one comes. New mail waits outside.
 */
export function FocusScreen({ rows, more, returnTo }: { rows: ThreadRow[]; /** There were more than this round holds. */ more: boolean; returnTo: string }) {
  const router = useRouter();
  const prefs = useMailPrefs();
  const { act } = useMailRights();
  const [fates, setFates] = useState<Record<string, Fate>>({});
  const [snoozing, setSnoozing] = useState(false);
  const [help, setHelp] = useState(false);
  const [back, setBack] = useState<string | null>(null);
  const row = rows.find((entry) => entry.threadId === back && !fates[entry.threadId]) ?? rows.find((entry) => !fates[entry.threadId]) ?? null;
  const done = Object.keys(fates).length;
  const reopen = useCallback((ids: string[]) => setFates((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !ids.includes(id)))), []);
  // An undone or refused change brings the conversation back into the round.
  const [list] = useState<ActionList>(() => ({ listKey: () => "focus", refresh: async () => {}, applyNow: nothing, settle: nothing, restore: (rows) => reopen(addRows([], rows).map((entry) => entry.threadId)) }));
  const actions = useMailActions(list);
  const thread = useThread(row?.threadId ?? null);
  const settle = (fate: Fate) => {
    if (!row) return;
    setFates((current) => ({ ...current, [row.threadId]: fate }));
    if (fate === "archived") void actions.run({ op: "archive" }, [row]);
    else if (fate === "kept" && row.unread && act) void actions.run({ op: "mark_read" }, [row], { quiet: true });
    window.scrollTo({ top: 0 });
  };
  const target = thread.data ? replyTarget(thread.data.thread.messages) : null;
  const write = (kind: "reply" | "replyAll" | "forward") => () => target && router.push(COMPOSE[kind](target.id, returnTo));
  const undoKeep = () => {
    const last = Object.keys(fates).filter((id) => fates[id] === "kept").pop();
    if (last) { reopen([last]); setBack(last); }
  };
  useEffect(() => { if (back && fates[back]) setBack(null); }, [back, fates]);
  useMailKeys({
    move: (by) => (by === 1 ? settle("kept") : undoKeep()), open: nothing, select: nothing, label: nothing, star: () => row && void actions.run({ op: "star" }, [row]), read: () => settle("kept"), unread: nothing, search: () => router.push("/mail/search"),
    archive: () => settle("archived"), snooze: () => row && setSnoozing(true), reply: write("reply"), replyAll: write("replyAll"), forward: write("forward"), compose: () => router.push(COMPOSE.fresh(returnTo)),
    help: () => setHelp(true), back: () => router.push("/mail"),
  });
  const count = (fate: Fate) => Object.values(fates).filter((entry) => entry === fate).length;
  if (!row) {
    return (
      <EmptyState
        icon="check-circle" title={rows.length === 0 ? "Nothing to go through" : "That was all of them"}
        description={rows.length === 0 ? "There is no mail of this kind in your inbox." : `${count("archived")} archived, ${count("snoozed")} snoozed, ${count("kept")} kept.${more ? " There is more in the inbox." : ""}`}
        action={<Row gap={2}>{more && <Button variant="primary" onClick={() => window.location.reload()}>Go on with the next ones</Button>}<LinkButton href="/mail">Back to the inbox</LinkButton></Row>}
      />
    );
  }
  const messages = thread.data?.thread.messages ?? [];
  const latest = messages.findLast((message) => !message.isOutbound) ?? messages[messages.length - 1];
  return (
    <Stack gap={4}>
      <ProgressBar label={`${done} of ${rows.length} done`} value={done} max={rows.length} />
      <Row gap={2}>
        {act && <Button variant="primary" icon="archive" onClick={() => settle("archived")}>Archive</Button>}
        <Button icon="check" onClick={() => settle("kept")}>{act ? "Keep in the inbox" : "Next"}</Button>
        {act && <Button icon="clock" onClick={() => setSnoozing(true)}>Snooze</Button>}
        {act && <Button icon="reply" disabled={!target} onClick={write("reply")}>Reply</Button>}
        <Button variant="ghost" icon="help" onClick={() => setHelp(true)}>Keys</Button>
      </Row>
      <Card>
        <Stack gap={4}>
          <header>
            <h2 style={{ margin: 0, fontSize: "var(--text-xl)", overflowWrap: "anywhere" }}>{row.subject || "(no subject)"}</h2>
            <Row gap={2} className="ui-muted"><span>{senderNames(row.participants, 4)}</span><DateTime value={row.latestAt} />{row.messageCount > 1 && <Badge>{row.messageCount} messages</Badge>}{latest && !latest.isOutbound && !latest.authPass && <Badge tone="warn" icon="alert">Sender not verified</Badge>}</Row>
          </header>
          {thread.error ? <ErrorState title="It could not be loaded" message={thread.error.message} action={<Button onClick={() => thread.reload(false)}>Try again</Button>} /> : latest ? <div style={{ zoom: prefs.textSize / 100, minHeight: 160 }}><MessageBody body={latest.bodyText} /></div> : <div aria-busy="true" style={{ minHeight: 160 }}><Skeleton lines={6} /></div>}
          <Link href={threadHref(row.threadId)}>{messages.length > 1 ? "Open the whole conversation" : "Open it on its own page"}</Link>
        </Stack>
      </Card>
      {done > 0 && count("kept") > 0 && <Row><Button size="sm" variant="ghost" icon="undo" onClick={undoKeep}>Back to the last one I kept</Button></Row>}
      {!prefs.shortcutsOn && <Alert tone="info">Shortcuts are off in your mail settings.</Alert>}
      <SnoozeDialog open={snoozing} onClose={() => setSnoozing(false)} targets={[{ threadId: row.threadId, subject: row.subject, who: senderNames(row.participants) }]} onDone={(batchId) => { if (batchId) void actions.snoozed(batchId, [row]); setFates((current) => ({ ...current, [row.threadId]: "snoozed" })); }} />
      <ShortcutsDialog open={help} onClose={() => setHelp(false)} />
    </Stack>
  );
}
