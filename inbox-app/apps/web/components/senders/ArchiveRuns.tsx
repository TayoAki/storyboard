"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Badge, Button, Dialog, Grow, Icon, IconButton, ProgressBar, RelativeTime, Row, Stack, useApi, useToast } from "@/components/ui";
import { useKept } from "@/components/useKept";
import { time, type BatchRow } from "./types";
import "./senders.css";

const ACTIVE = ["queued", "running", "undoing"];
const plural = (count: number, word = "email") => `${count.toLocaleString("en")} ${word}${count === 1 ? "" : "s"}`;
/** A finished run stays in view this long, or until it is closed. */
const SHOWN_FOR = 60 * 60 * 1000;

function summary(batch: BatchRow): string {
  const read = batch.action === "mark_read";
  if (batch.status === "queued") return `Waiting to start: ${plural(batch.total)}`;
  if (batch.status === "running") return `${read ? "Marking read" : "Archiving"}: ${batch.processed} of ${batch.total}`;
  if (batch.status === "undoing") return `Putting ${plural(batch.archived + batch.restored)} back`;
  const parts: string[] = [];
  if (batch.status === "undone") parts.push(`${plural(batch.restored)} put back`);
  else parts.push(`${plural(batch.archived)} ${read ? "marked read" : "archived"}`);
  if (batch.unchanged > 0) parts.push(`${batch.unchanged} already ${read ? "read" : "archived"}, left alone`);
  if (batch.failed > 0) parts.push(`${batch.failed} could not be ${read ? "marked read" : "archived"}`);
  if (batch.status === "done" && batch.restored > 0) parts.push(`${batch.restored} already put back`);
  return parts.join(" · ");
}

/** The run that is going on or just ended, with its Undo, and a list of the ones before. */
export function ArchiveRuns({ batches, all, onAll }: { batches: BatchRow[]; all: boolean; onAll: (open: boolean) => void }) {
  const router = useRouter();
  const api = useApi();
  const toast = useToast();
  const [closed, close] = useKept<string>("archive-run-closed", "");
  const active = batches.some((batch) => ACTIVE.includes(batch.status));

  // While the worker is busy, reload the page's data so the bar moves.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), 1500);
    return () => clearInterval(timer);
  }, [active, router]);

  const undo = async (batch: BatchRow) => {
    const result = await api.run(`/api/senders/archive/${batch.id}/undo`);
    if (result.ok) toast.success("Putting the emails back", `${plural(batch.archived)} from ${batch.label}.`);
    else toast.error("Could not undo", result.error);
  };
  const undoButton = (batch: BatchRow) => batch.status === "done" && batch.archived > 0 && <Button size="sm" icon="undo" loading={api.busy} onClick={() => undo(batch)}>Undo</Button>;
  const bar = (batch: BatchRow) => batch.status === "running"
    ? <ProgressBar label={`Emails ${batch.action === "mark_read" ? "marked read" : "archived"}`} value={batch.processed} max={Math.max(1, batch.total)} />
    : ACTIVE.includes(batch.status) && <ProgressBar label={batch.status === "queued" ? "Waiting for the worker" : "Putting emails back"} />;

  const latest = batches.find((batch) => ACTIVE.includes(batch.status)) ?? batches[0];
  const shown = latest && (ACTIVE.includes(latest.status) || (closed !== latest.id && Date.now() - time(latest.createdAt) < SHOWN_FOR));
  return (
    <>
      {shown && (
        <div className="bulk-run" role="status" suppressHydrationWarning>
          {ACTIVE.includes(latest.status) ? <div className="bulk-run-bar">{bar(latest)}</div> : <Icon name="check-circle" size={18} />}
          <div><strong>{latest.label}</strong> <span className="ui-muted">{summary(latest)}</span></div>
          {undoButton(latest)}
          {batches.length > 1 && <Button size="sm" variant="ghost" onClick={() => onAll(true)}>Earlier runs</Button>}
          {!ACTIVE.includes(latest.status) && <IconButton icon="close" size="sm" label="Close" onClick={() => close(latest.id)} />}
        </div>
      )}
      <Dialog open={all} onClose={() => onAll(false)} size="lg" title="Earlier runs" description="Each can be undone as a whole.">
        {batches.length === 0 ? <p className="ui-muted">Nothing has been archived from here yet.</p> : (
          <Stack gap={4}>
            {batches.map((batch) => (
              <Row key={batch.id} align="start" gap={3}>
                <Grow style={{ flexBasis: 240 }}>
                  <Row gap={2}>
                    <strong style={{ overflowWrap: "anywhere" }}>{batch.label}</strong>
                    {batch.status === "undone" && <Badge>Undone</Badge>}
                    {batch.status === "done" && batch.failed > 0 && <Badge tone="warn">Done, with problems</Badge>}
                  </Row>
                  <div className="ui-muted">{summary(batch)} · <RelativeTime value={batch.createdAt} /></div>
                  {bar(batch)}
                </Grow>
                {undoButton(batch)}
              </Row>
            ))}
          </Stack>
        )}
      </Dialog>
    </>
  );
}
