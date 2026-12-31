"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, apiRequest, Badge, Button, Card, EmptyState, Skeleton, Stack, useToast } from "@/components/ui";
import { mergeBoxes, type Box, type MergedRow } from "./merge";
import { shortDate } from "./ThreadRowView";
import { senderNames, threadHref, type ThreadPage } from "./types";
import "./mail.css";

/**
 * The inboxes of all this person's mailboxes as one list. Each mailbox is read
 * by itself, with its own permission check. The list only shows: to change
 * something, a conversation is opened in the mailbox it belongs to, where the
 * person's role in that mailbox decides.
 */
export function AllMailboxes({ mailboxes, current }: { mailboxes: { id: string; email: string; label: string | null; viewOnly: boolean }[]; current: string | null }) {
  const toast = useToast();
  const [boxes, setBoxes] = useState<Box[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [only, setOnly] = useState<string | null>(null);
  const read = async (id: string, cursor?: string | null) => apiRequest<ThreadPage>(`/api/mail/all?${new URLSearchParams({ box: id, ...(cursor ? { cursor } : {}) })}`, { method: "GET" });
  const load = async () => {
    setBoxes(await Promise.all(mailboxes.map(async (box) => {
      const result = await read(box.id);
      return { ...box, rows: result.ok ? result.data.threads : [], cursor: result.ok ? result.data.nextCursor : null, error: result.ok ? null : result.error };
    })));
  };
  const ids = mailboxes.map((box) => box.id).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [ids]);
  const merged = useMemo(() => mergeBoxes((boxes ?? []).filter((box) => !only || box.id === only)), [boxes, only]);
  const nameOf = (id: string) => { const box = mailboxes.find((entry) => entry.id === id); return box?.label || box?.email || ""; };
  const more = async () => {
    setBusy(true);
    const pages = await Promise.all(merged.next.map(async (id) => ({ id, result: await read(id, boxes!.find((box) => box.id === id)!.cursor) })));
    setBusy(false);
    const failed = pages.find((page) => !page.result.ok);
    if (failed) toast.error("More could not be loaded", failed.result.error ?? undefined);
    setBoxes((now) => now!.map((box) => {
      const page = pages.find((entry) => entry.id === box.id)?.result;
      if (!page?.ok) return box;
      const have = new Set(box.rows.map((row) => row.threadId));
      return { ...box, rows: [...box.rows, ...page.data.threads.filter((row) => !have.has(row.threadId))], cursor: page.data.nextCursor };
    }));
  };
  const open = async (row: MergedRow) => {
    setOpening(true);
    if (row.box !== current) {
      const result = await apiRequest("/api/accounts/select", { body: { id: row.box } });
      if (!result.ok) {
        setOpening(false);
        return void toast.error("Could not open that mailbox", result.error);
      }
    }
    // A full load: every part of the page has to change to the other mailbox at once.
    window.location.assign(threadHref(row.threadId));
  };
  if (!boxes) return <Card><div aria-busy="true"><Skeleton lines={8} /></div></Card>;
  const broken = boxes.filter((box) => box.error);
  const now = new Date();
  return (
    <Stack gap={4}>
      {broken.map((box) => <Alert key={box.id} tone="warn" title={`${box.label || box.email} could not be read`}>{box.error}</Alert>)}
      {mailboxes.length > 1 && (
        <div role="group" aria-label="Show one mailbox" style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)" }}>
          <Button size="sm" aria-pressed={!only} variant={only ? "ghost" : "secondary"} onClick={() => setOnly(null)}>All</Button>
          {boxes.map((box) => <Button key={box.id} size="sm" aria-pressed={only === box.id} variant={only === box.id ? "secondary" : "ghost"} onClick={() => setOnly(box.id)}>{box.label || box.email}</Button>)}
        </div>
      )}
      {merged.rows.length === 0 ? <EmptyState icon="inbox" title="Nothing in these inboxes" description="New mail in any of your mailboxes shows up here." /> : (
        <Card flush title={`${merged.rows.length.toLocaleString("en")}${merged.next.length > 0 ? "+" : ""} conversations`} actions={<Button size="sm" icon="refresh" onClick={() => void load()}>Check for new mail</Button>} footer={merged.next.length > 0 ? <Button loading={busy} onClick={() => void more()}>Load more</Button> : undefined}>
          <ul className="mail-results">
            {merged.rows.map((row) => (
              <li key={`${row.box}:${row.threadId}`} data-unread={row.unread || undefined}>
                <button type="button" className="mail-results-open" disabled={opening} onClick={() => void open(row)}>
                  <span className="mail-results-who">{senderNames(row.participants)}</span>
                  <span className="mail-results-what"><strong>{row.subject || "(no subject)"}</strong> <span className="ui-muted">{mailboxes.length > 1 && <span className="mail-results-box">{nameOf(row.box)} · </span>}{row.snippet}</span></span>
                  <span className="mail-results-when ui-muted">{shortDate(row.latestAt, now)}</span>
                  {row.unread && <span className="ui-sr-only">Unread</span>}
                </button>
                {mailboxes.length > 1 && <Badge tone={row.box === current ? "good" : "neutral"}>{nameOf(row.box)}{mailboxes.find((box) => box.id === row.box)?.viewOnly ? " · view only" : ""}</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Stack>
  );
}
