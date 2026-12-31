"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Badge, Button, Card, Grow, ProgressBar, RelativeTime, Row, Stack, useApi, useToast } from "@/components/ui";
import type { BatchRow } from "./types";

const ACTIVE = ["queued", "running", "undoing"];
const plural = (count: number, word = "email") => `${count} ${word}${count === 1 ? "" : "s"}`;

function summary(batch: BatchRow): string {
  if (batch.status === "queued") return `Waiting to start: ${plural(batch.total)}`;
  if (batch.status === "running") return `Archiving: ${batch.processed} of ${batch.total}`;
  if (batch.status === "undoing") return `Putting ${plural(batch.archived + batch.restored)} back in the inbox`;
  const parts: string[] = [];
  if (batch.status === "undone") parts.push(`${plural(batch.restored)} put back in the inbox`);
  else parts.push(`${plural(batch.archived)} archived`);
  if (batch.unchanged > 0) parts.push(`${batch.unchanged} already archived, left alone`);
  if (batch.failed > 0) parts.push(`${batch.failed} could not be archived`);
  if (batch.status === "done" && batch.restored > 0) parts.push(`${batch.restored} already put back`);
  return parts.join(" · ");
}

/** Recent "archive their emails" runs: progress while the worker is busy, then one Undo for the whole batch. */
export function ArchiveBatches({ batches }: { batches: BatchRow[] }) {
  const router = useRouter();
  const api = useApi();
  const toast = useToast();
  const active = batches.some((batch) => ACTIVE.includes(batch.status));

  // While the worker is busy, reload the page's data so the bars move.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), 1500);
    return () => clearInterval(timer);
  }, [active, router]);

  if (batches.length === 0) return null;
  const undo = async (batch: BatchRow) => {
    const result = await api.run(`/api/senders/archive/${batch.id}/undo`);
    if (result.ok) toast.success("Putting the emails back", `${plural(batch.archived)} from ${batch.label}.`);
    else toast.error("Could not undo", result.error);
  };

  return (
    <Card title="Archived from this screen" description="Each run can be undone as a whole.">
      <Stack gap={4}>
        {batches.map((batch) => (
          <Row key={batch.id} align="start" gap={3}>
            <Grow style={{ flexBasis: 240 }}>
              <Row gap={2}>
                <strong style={{ overflowWrap: "anywhere" }}>{batch.label}</strong>
                {batch.status === "undone" && <Badge>Undone</Badge>}
                {batch.status === "done" && batch.failed === 0 && <Badge tone="good" icon="check">Done</Badge>}
                {batch.status === "done" && batch.failed > 0 && <Badge tone="warn">Done, with problems</Badge>}
              </Row>
              <div className="ui-muted">
                {summary(batch)} · <RelativeTime value={batch.createdAt} />
              </div>
              {ACTIVE.includes(batch.status) && (
                <div style={{ marginTop: "var(--s-2)" }}>
                  {batch.status === "running" ? (
                    <ProgressBar label="Emails archived" value={batch.processed} max={Math.max(1, batch.total)} />
                  ) : (
                    <ProgressBar label={batch.status === "queued" ? "Waiting for the worker" : "Putting emails back"} />
                  )}
                </div>
              )}
            </Grow>
            {batch.status === "done" && batch.archived > 0 && (
              <Button size="sm" icon="undo" loading={api.busy} onClick={() => undo(batch)}>
                Undo
              </Button>
            )}
          </Row>
        ))}
      </Stack>
    </Card>
  );
}
