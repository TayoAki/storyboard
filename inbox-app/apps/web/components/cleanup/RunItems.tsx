"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiRequest, Button, Card, EmptyState, ErrorState, Field, Select, Spinner, Stack } from "@/components/ui";
import type { RunItemView, RunView } from "./types";
import { count } from "./words";

const PAGE = 100;
type Status = "done" | "undone" | "undo_failed" | "failed" | "skipped" | "unchanged" | "not_run" | "pending";

/** Every conversation of a run, by what became of it. Each opens in the mail screen. */
export function RunItems({ run }: { run: RunView }) {
  const pending = run.total - run.processed;
  const groups: { value: Status; label: string; total: number }[] = ([
    { value: "done", label: "Changed", total: run.done },
    { value: "undone", label: "Put back", total: run.undone },
    { value: "undo_failed", label: "Could not be put back", total: run.undoFailed },
    { value: "failed", label: "Could not be changed", total: run.failed },
    { value: "skipped", label: "Skipped, they changed after the preview", total: run.skipped },
    { value: "unchanged", label: run.action.kind === "mark_read" ? "Already read" : "Already archived", total: run.unchanged },
    { value: "not_run", label: "Not reached", total: run.notRun },
    { value: "pending", label: "Still to do", total: pending },
  ] satisfies { value: Status; label: string; total: number }[]).filter((group) => group.total > 0);
  const [picked, setPicked] = useState<Status | null>(null);
  const group = groups.find((item) => item.value === picked) ?? groups[0];
  const status = group?.value;
  const total = group?.total ?? 0;
  const [rows, setRows] = useState<RunItemView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const fetchPage = useCallback((offset: number) => apiRequest<{ items: RunItemView[] }>(`/api/cleanup/runs/${run.id}/items?status=${status}&offset=${offset}&limit=${PAGE}`, { method: "GET" }), [run.id, status]);

  // Reloads when the group's size changes too: the run moved on.
  useEffect(() => {
    if (!status) return;
    let stale = false;
    void fetchPage(0).then((result) => {
      if (stale) return;
      setFailed(!result.ok);
      setRows(result.ok ? result.data.items : []);
    });
    return () => { stale = true; };
  }, [fetchPage, status, total]);

  async function more() {
    setBusy(true);
    const result = await fetchPage(rows?.length ?? 0);
    setBusy(false);
    setFailed(!result.ok);
    if (result.ok) setRows((before) => [...(before ?? []), ...result.data.items]);
  }

  if (!group) return null;
  return (
    <Card title="Conversations" description="Every one this cleanup dealt with. Open one to see it in your mail.">
      <Stack gap={3}>
        <div style={{ maxWidth: 420 }}>
          <Field label="Show">
            <Select value={group.value} onChange={(event) => { setRows(null); setPicked(event.target.value as Status); }} options={groups.map((item) => ({ value: item.value, label: `${item.label} (${count(item.total)})` }))} />
          </Field>
        </div>
        {failed && <ErrorState compact message="The list could not be loaded." action={<Button size="sm" onClick={more}>Try again</Button>} />}
        {!rows && !failed && <Spinner label="Loading conversations" />}
        {rows && rows.length === 0 && !failed && <EmptyState compact title="Nothing here" />}
        {rows && rows.length > 0 && (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--s-2)", maxHeight: 420, overflowY: "auto" }} tabIndex={0} aria-label={group.label}>
            {rows.map((item) => (
              <li key={item.position} style={{ overflowWrap: "anywhere" }}>
                <Link href={`/mail/thread/${encodeURIComponent(item.threadId)}`}>{item.subject || "(no subject)"}</Link> <span className="ui-muted">from {item.sender || "unknown"}</span>
                {item.detail && <div className="ui-muted">{item.detail}</div>}
              </li>
            ))}
          </ul>
        )}
        {rows && rows.length < total && (
          <div>
            <Button size="sm" loading={busy} onClick={more}>Show {count(Math.min(PAGE, total - rows.length))} more</Button> <span className="ui-muted">Showing {count(rows.length)} of {count(total)}.</span>
          </div>
        )}
      </Stack>
    </Card>
  );
}
