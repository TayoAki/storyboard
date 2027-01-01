"use client";

import Link from "next/link";
import { threadHref } from "@/components/mail/types";
import { useState } from "react";
import {
  Avatar, Badge, Button, CodeBlock, DateTime, DropdownMenu, Grow, IconButton, LinkButton, RelativeTime, Row, Spinner, Stack, useApi, useToast, type MenuItem,
} from "@/components/ui";
import { SimulateDialog } from "./SimulateDialog";
import { SnoozeDialog } from "./SnoozeDialog";
import { overdue, snoozed, type ReplyItem } from "./types";

const URGENCY_TEXT = { high: "Urgent", normal: null, low: "Low priority" } as const;

export function ReplyRow({ item, now, overdueDays, sandbox }: { item: ReplyItem; now: number; overdueDays: number; sandbox: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [dialog, setDialog] = useState<"snooze" | "mine" | "theirs" | null>(null);
  const waiting = item.state === "waiting";
  const isSnoozed = snoozed(item, now);
  const who = item.contactName ?? item.contactEmail;
  const thread = `/api/replies/threads/${item.id}`;

  async function act(body: Record<string, unknown>, done: string, undoable = false) {
    const result = await api.run(thread, { body });
    if (!result.ok) return void toast.error("That did not work", result.error);
    if (!undoable) return void toast.success(done);
    toast({ title: done, tone: "good", action: { label: "Undo", onClick: () => void api.run(thread, { body: { action: "reopen", state: item.state } }) } });
  }

  async function followUp() {
    const result = await api.run(`${thread}/follow-up`);
    if (result.ok) toast.success("Writing a follow-up", "It will be saved as a draft in your mailbox. Nothing is sent.");
    else toast.error("Could not start the follow-up", result.error);
  }

  async function draftAction(action: "undo" | "dismiss") {
    const result = await api.run(`/api/replies/follow-ups/${item.followUp!.id}`, { body: { action } });
    if (!result.ok) toast.error("That did not work", result.error);
    else if (action === "undo") toast.success("Removing the draft");
  }

  const more: MenuItem[] = [
    { label: "History", icon: "activity", href: `/replies/${item.id}` },
    { label: "Not needed", icon: "close", onSelect: () => void act({ action: "not_needed" }, waiting ? "Stopped waiting" : "Marked as not needed", true) },
    { label: "Not needed, and never track this sender", icon: "x-circle", onSelect: () => void act({ action: "not_needed", neverTrackSender: true }, `${item.contactEmail} will not be tracked again`) },
  ];
  if (sandbox) {
    more.push({ type: "separator" }, { type: "label", label: "Sandbox" });
    more.push(waiting ? { label: "Simulate their reply", icon: "mail", onSelect: () => setDialog("theirs") } : { label: "Simulate my reply", icon: "reply", onSelect: () => setDialog("mine") });
    if (waiting) more.push({ label: "Simulate another message from me", icon: "reply", onSelect: () => setDialog("mine") });
  }

  const draft = item.followUp;
  return (
    <li style={{ listStyle: "none", padding: "var(--s-4)", borderTop: "1px solid var(--line)" }}>
      <Stack gap={3}>
        <Row align="start" gap={3}>
          <Avatar name={who} />
          <Grow style={{ flexBasis: 240 }}>
            <Row gap={2}>
              <strong>{who}</strong>
              {item.contactName && <span className="ui-muted">{item.contactEmail}</span>}
            </Row>
            <div><Link href={threadHref(item.threadId)}>{item.subject || "(no subject)"}</Link></div>
            <div className="ui-muted">
              {item.state === "unclassified" && "This email could not be checked, so it is listed here to be safe. "}
              {item.state === "needs_reply" && item.reason && `${item.reason} · `}
              {waiting ? "You wrote " : "Received "}
              <RelativeTime value={item.since} />
            </div>
            <Row gap={1} style={{ marginTop: "var(--s-2)" }}>
              {overdue(item, now, overdueDays) && <Badge tone="bad" icon="clock">Overdue</Badge>}
              {!waiting && item.state !== "unclassified" && URGENCY_TEXT[item.urgency] && <Badge tone={item.urgency === "high" ? "warn" : "neutral"}>{URGENCY_TEXT[item.urgency]}</Badge>}
              {!waiting && item.hasDraft && <Badge tone="good" icon="edit">Answer written for you</Badge>}
              {item.state === "unclassified" && <Badge tone="info" icon="help">Not checked</Badge>}
              {isSnoozed && <Badge icon="clock">Snoozed until <DateTime value={item.snoozedUntil!} /></Badge>}
            </Row>
          </Grow>
          <Row gap={2}>
            {item.state === "unclassified" && <Button size="sm" icon="refresh" disabled={api.busy} onClick={() => act({ action: "recheck" }, "Checking again")}>Check again</Button>}
            {!waiting && <LinkButton size="sm" variant="primary" icon={item.hasDraft ? "edit" : "reply"} href={`/replies/${item.id}/answer`}>{item.hasDraft ? "Review draft" : "Reply"}</LinkButton>}
            {waiting && !draft && (
              <Button size="sm" variant="primary" icon="edit" disabled={api.busy} onClick={followUp}>
                Draft a follow-up
              </Button>
            )}
            <Button size="sm" icon="check" disabled={api.busy} onClick={() => act({ action: "done" }, "Marked done", true)}>
              Mark done
            </Button>
            {isSnoozed ? (
              <Button size="sm" disabled={api.busy} onClick={() => act({ action: "wake" }, "Back on the list")}>Wake now</Button>
            ) : (
              <Button size="sm" icon="clock" disabled={api.busy} onClick={() => setDialog("snooze")}>Snooze</Button>
            )}
            <DropdownMenu label={`More for ${item.subject}`} trigger={<IconButton icon="more" label="More" />} items={more} />
          </Row>
        </Row>

        {draft && (draft.status === "queued" || draft.status === "drafting") && <Spinner size="sm" label="Writing a follow-up draft" />}
        {draft?.status === "undo_requested" && <Spinner size="sm" label="Removing the draft" />}
        {draft?.status === "failed" && (
          <Row gap={2}>
            <Grow style={{ flexBasis: 220 }}><Badge tone="bad">Follow-up failed</Badge> <span className="ui-muted">{draft.error}</span></Grow>
            <Button size="sm" disabled={api.busy} onClick={() => draftAction("dismiss")}>Clear</Button>
          </Row>
        )}
        {draft?.status === "drafted" && (
          <Stack gap={2}>
            <Row gap={2} justify="between">
              <Grow style={{ flexBasis: 220 }}>
                <Badge tone="good" icon="edit">Follow-up saved as a draft</Badge> <span className="ui-muted">Not sent. Open your mailbox to review and send it.</span>
              </Grow>
              <Button size="sm" icon="undo" disabled={api.busy} onClick={() => draftAction("undo")}>Undo (delete draft)</Button>
            </Row>
            {draft.body && <CodeBlock>{draft.body}</CodeBlock>}
          </Stack>
        )}
      </Stack>

      {dialog === "snooze" && (
        <SnoozeDialog
          subject={item.subject}
          busy={api.busy}
          onClose={() => setDialog(null)}
          onPick={async (until) => {
            await act({ action: "snooze", until: until.toISOString() }, "Snoozed");
            setDialog(null);
          }}
        />
      )}
      {(dialog === "mine" || dialog === "theirs") && <SimulateDialog item={item} direction={dialog} onClose={() => setDialog(null)} />}
    </li>
  );
}
