import { describeCleanupAction, describeCleanupCriteria } from "@app/core";
import { Badge, Card, DateTime, EmptyState, Grow, LinkButton, Row, Stack } from "@/components/ui";
import { RunControls } from "./RunProgress";
import type { RunView } from "./types";
import { count, periodWords, RUN_STATUS, runCounts } from "./words";

/** Every run, newest first: what it was for, what it did, and its undo. */
export function RunHistory({ runs }: { runs: RunView[] }) {
  if (runs.length === 0) {
    return (
      <Card>
        <EmptyState compact icon="archive" title="No cleanups yet" description="Runs you start, and scheduled ones, are listed here with their undo." action={<LinkButton href="/cleanup/new" variant="primary">New cleanup</LinkButton>} />
      </Card>
    );
  }
  return (
    <Stack gap={3}>
      {runs.map((run) => {
        const status = RUN_STATUS[run.status];
        return (
          <Card key={run.id}>
            <Row align="start" gap={3}>
              <Grow style={{ flexBasis: 280 }}>
                <strong>{run.presetName ?? describeCleanupAction(run.action)}</strong>{" "}
                {run.trigger === "scheduled" && <Badge tone="info" icon="clock">Scheduled, {periodWords(run.period)}</Badge>}
                <div className="ui-muted">
                  <DateTime value={run.createdAt} /> · {describeCleanupAction(run.action)} · {run.status === "held" ? `would have touched ${count(run.previewed)}` : `${count(run.total)} of ${count(run.previewed)} previewed`}
                </div>
                <div>{run.status === "held" ? run.note : runCounts(run)}</div>
                <div className="ui-muted">{describeCleanupCriteria(run.criteria)}</div>
                {run.undoNote && <div style={{ color: "var(--bad)" }}>{run.undoNote}</div>}
              </Grow>
              <Stack gap={2} align="end">
                <Badge tone={status.tone} dot>{status.label}</Badge>
                <Row gap={2}>
                  <RunControls run={run} size="sm" />
                  <LinkButton size="sm" href={`/cleanup/${run.id}`} iconEnd="arrow-right">Details</LinkButton>
                </Row>
              </Stack>
            </Row>
          </Card>
        );
      })}
    </Stack>
  );
}
