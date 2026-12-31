"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest, Badge, Button, Drawer, EmptyState, ErrorState, ProgressBar, RelativeTime, Row, Skeleton, Stack, type Tone } from "@/components/ui";
import type { Batch } from "./types";
import { useMailRights } from "./Rights";

const STATUS: Record<Batch["status"], { text: string; tone: Tone }> = {
  queued: { text: "Waiting", tone: "neutral" },
  running: { text: "Working", tone: "info" },
  done: { text: "Done", tone: "good" },
  undoing: { text: "Undoing", tone: "info" },
  undone: { text: "Undone", tone: "neutral" },
};

type Props = { /** Changes when something was just done, so the list reloads. */ refreshKey?: number; open: boolean; onClose: () => void; onUndo: (batch: Batch) => Promise<boolean>; subjectOf: (threadId: string) => string | null };

/** The latest changes made by hand, each with its outcome, what failed and why, and Undo. */
export function RecentChanges({ refreshKey, open, onClose, onUndo, subjectOf }: Props) {
  const { act } = useMailRights();
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, Batch>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await apiRequest<{ batches: Batch[] }>("/api/mail/batches", { method: "GET" });
    if (result.ok) {
      setBatches(result.data.batches);
      setError(null);
    } else setError(result.error);
  }, []);

  // While the panel is open, keep it current: batches finish within moments.
  useEffect(() => {
    if (!open) return;
    void load();
    const timer = setInterval(() => void load(), 2500);
    return () => clearInterval(timer);
  }, [open, load, refreshKey]);

  const detail = async (id: string) => {
    const result = await apiRequest<{ batch: Batch }>(`/api/mail/batches/${encodeURIComponent(id)}`, { method: "GET" });
    if (result.ok) setDetails((current) => ({ ...current, [id]: result.data.batch }));
    return result.ok ? result.data.batch : null;
  };

  const undo = async (batch: Batch) => {
    setBusy(batch.id);
    const full = (await detail(batch.id)) ?? batch;
    await onUndo(full);
    setBusy(null);
    void load();
  };

  return (
    <Drawer open={open} onClose={onClose} title="Recent changes" description="Changes you made by hand here. Opening a conversation marks it read; that is not listed, and “Mark unread” reverses it.">
      {error && !batches ? (
        <ErrorState message={error} action={<Button onClick={() => void load()}>Try again</Button>} />
      ) : !batches ? (
        <Skeleton lines={4} />
      ) : batches.length === 0 ? (
        <EmptyState compact icon="undo" title="No changes yet" description="Archive, star or label a conversation and it shows up here, with Undo." />
      ) : (
        <Stack gap={3}>
          {batches.map((batch) => {
            const status = STATUS[batch.status];
            const failed = details[batch.id]?.items?.filter((item) => item.status === "failed") ?? [];
            const working = batch.status === "queued" || batch.status === "running" || batch.status === "undoing";
            return (
              <div key={batch.id} style={{ border: "1px solid var(--line)", borderRadius: "var(--radius)", padding: "var(--s-3)", display: "grid", gap: "var(--s-2)" }}>
                <Row gap={2} align="start" nowrap>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong style={{ overflowWrap: "anywhere" }}>{batch.label ?? "A change"}</strong>
                    <div className="ui-muted"><RelativeTime value={batch.createdAt} /></div>
                  </div>
                  <Badge tone={status.tone}>{status.text}</Badge>
                </Row>
                {working && batch.total > 1 && <ProgressBar label="Conversations handled" value={batch.processed} max={batch.total} />}
                {!working && (batch.unchanged > 0 || batch.failed > 0) && (
                  <div className="ui-muted">
                    {batch.done + batch.undone > 0 ? `${batch.done + batch.undone} changed. ` : ""}
                    {batch.unchanged > 0 ? `${batch.unchanged} already that way. ` : ""}
                    {batch.failed > 0 ? `${batch.failed} failed.` : ""}
                  </div>
                )}
                {failed.length > 0 && (
                  <ul style={{ margin: 0, paddingLeft: "var(--s-4)", display: "grid", gap: 4 }}>
                    {failed.slice(0, 20).map((item) => (
                      <li key={item.position} style={{ overflowWrap: "anywhere" }}>
                        <strong>{subjectOf(item.target.id) ?? item.target.id}</strong>: {item.error ?? "The mailbox refused the change."}
                      </li>
                    ))}
                    {failed.length > 20 && <li className="ui-muted">and {failed.length - 20} more</li>}
                  </ul>
                )}
                <Row gap={2}>
                  {act && batch.undoable && <Button size="sm" icon="undo" loading={busy === batch.id} onClick={() => void undo(batch)}>Undo</Button>}
                  {batch.failed > 0 && failed.length === 0 && <Button size="sm" variant="ghost" onClick={() => void detail(batch.id)}>Show what failed</Button>}
                </Row>
              </div>
            );
          })}
        </Stack>
      )}
    </Drawer>
  );
}
