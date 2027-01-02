"use client";

import { formatBytes } from "@app/core";
import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { apiRequest, Badge, Button, Card, Row, useToast } from "@/components/ui";
import { addRows, applyToRow } from "./list-state";
import { useMailRights } from "./Rights";
import { SnoozeDialog } from "./SnoozeDialog";
import { shortDate, useHydrated } from "./ThreadRowView";
import { senderNames, threadHref, type MailAction, type MailView, type ThreadPage, type ThreadRow } from "./types";
import { useMailActions, type ActionList } from "./useMailActions";

type Props = {
  initial: ThreadPage;
  /** The search as it stands in an address, for the next page. */
  query: string;
  view: MailView;
  empty: ReactNode;
  title?: string;
};

/** Conversations a search found, with the usual changes for the ticked ones. Give it `key={query}`, so another search starts afresh. */
export function ResultsList({ initial, query, view, empty, title }: Props) {
  const toast = useToast();
  const hydrated = useHydrated();
  const { act: mayAct } = useMailRights();
  const [rows, setRows] = useState(initial.threads);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [snoozing, setSnoozing] = useState(false);
  const filters = useMemo(() => ({ view }), [view]);
  const list = useRef<ActionList>({
    listKey: () => query, refresh: async () => {}, settle: () => {},
    applyNow: (ids, action) => setRows((current) => current.flatMap((row) => (ids.includes(row.threadId) ? (applyToRow(row, action, filters) ?? []) : row))),
    restore: (back) => setRows((current) => addRows(current, back)),
  });
  const actions = useMailActions(list.current);
  const chosen = rows.filter((row) => picked.has(row.threadId));
  const act = (action: MailAction) => {
    void actions.run(action, chosen);
    setPicked(new Set());
  };
  const more = async () => {
    setLoading(true);
    const params = new URLSearchParams(query);
    params.set("cursor", cursor!);
    const result = await apiRequest<ThreadPage>(`/api/mail/find?${params}`, { method: "GET" });
    setLoading(false);
    if (!result.ok) return void toast.error("More could not be loaded", result.error);
    setRows((current) => addRows(current, result.data.threads));
    setCursor(result.data.nextCursor);
  };
  const pick = (row: ThreadRow) => setPicked((current) => {
    const next = new Set(current);
    if (!next.delete(row.threadId)) next.add(row.threadId);
    return next;
  });
  const now = new Date();
  if (rows.length === 0 && !cursor) return <>{empty}</>;
  return (
    <Card
      flush title={title ?? `${rows.length.toLocaleString("en")}${cursor ? "+" : ""} ${rows.length === 1 && !cursor ? "conversation" : "conversations"}`}
      actions={!mayAct ? undefined :
        <Row gap={2}>
          {chosen.length > 0 ? (
            <>
              <strong aria-live="polite">{chosen.length} selected</strong>
              {view === "archived" ? <Button size="sm" icon="inbox" onClick={() => act({ op: "unarchive" })}>Move to inbox</Button> : <Button size="sm" icon="archive" onClick={() => act({ op: "archive" })}>Archive</Button>}
              <Button size="sm" icon="trash" onClick={() => act({ op: "trash" })}>Delete</Button>
              <Button size="sm" icon="eye" onClick={() => act({ op: "mark_read" })}>Mark read</Button>
              <Button size="sm" icon="clock" disabled={chosen.length > 100} onClick={() => setSnoozing(true)}>Snooze</Button>
              <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
            </>
          ) : <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(rows.map((row) => row.threadId)))}>Select all shown</Button>}
        </Row>
      }
      footer={cursor ? <Button loading={loading} onClick={() => void more()}>Load more</Button> : undefined}
    >
      <ul className="mail-results">
        {rows.map((row) => (
          <li key={row.threadId} data-unread={row.unread || undefined}>
            {mayAct && <input type="checkbox" checked={picked.has(row.threadId)} onChange={() => pick(row)} aria-label={`Select “${row.subject || "(no subject)"}”`} />}
            <Link href={row.hasDraft && view === "drafts" ? `/mail?view=drafts&thread=${encodeURIComponent(row.threadId)}` : threadHref(row.threadId)}>
              <span className="mail-results-who">{senderNames(row.participants)}</span>
              <span className="mail-results-what"><strong>{row.subject || "(no subject)"}</strong> <span className="ui-muted">{row.snippet}</span></span>
              <span className="mail-results-when ui-muted">{row.size && row.size >= 100_000 ? `${formatBytes(row.size)} · ` : ""}{row.files ? `${row.files} ${row.files === 1 ? "file" : "files"} · ` : ""}{shortDate(row.latestAt, hydrated ? now : new Date(row.latestAt), hydrated ? undefined : "UTC")}</span>
              {row.unread && <span className="ui-sr-only">Unread</span>}
            </Link>
            {row.labels.slice(0, 2).map((label) => <Badge key={label} tone="info">{label}</Badge>)}
          </li>
        ))}
      </ul>
      <SnoozeDialog open={snoozing} onClose={() => setSnoozing(false)} targets={chosen.map((row) => ({ threadId: row.threadId, subject: row.subject, who: senderNames(row.participants) }))} onDone={(batchId) => { if (batchId) void actions.snoozed(batchId, chosen); setPicked(new Set()); }} />
    </Card>
  );
}
