"use client";

import { AutoRefresh } from "@/components/Buttons";
import { Badge, Card, EmptyState, IconButton, LinkButton, RelativeTime, Table, useApi, useConfirm, useToast, type Column } from "@/components/ui";
import { inProgress, number, RUN_STATUS, rulesLabel, whatLabel, type RunSummary } from "./types";

const columns: Column<RunSummary>[] = [
  { key: "createdAt", header: "Started", sortable: true, nowrap: true, cell: (run) => <RelativeTime value={run.createdAt} /> },
  {
    key: "what", header: "What was tested", sortValue: (run) => whatLabel(run),
    cell: (run) => (
      <>
        <strong>{whatLabel(run)}</strong>
        <div className="ui-muted">{rulesLabel(run)}</div>
      </>
    ),
  },
  { key: "status", header: "Status", sortable: true, cell: (run) => <Badge tone={(RUN_STATUS[run.status] ?? RUN_STATUS.queued!).tone}>{(RUN_STATUS[run.status] ?? RUN_STATUS.queued!).label}</Badge> },
  { key: "checked", header: "Checked", align: "right", sortable: true, sortValue: (run) => run.totals.checked, cell: (run) => number(run.totals.checked) },
  { key: "matched", header: "Matched", align: "right", sortable: true, sortValue: (run) => run.totals.matched, cell: (run) => number(run.totals.matched) },
  { key: "ask", header: "Would ask first", align: "right", sortable: true, sortValue: (run) => run.totals.wouldAsk, cell: (run) => number(run.totals.wouldAsk) },
  { key: "tokens", header: "AI tokens", align: "right", sortable: true, sortValue: (run) => run.totals.tokensIn + run.totals.tokensOut, cell: (run) => number(run.totals.tokensIn + run.totals.tokensOut) },
];

/** Past dry runs with their settings and totals. */
export function RunHistory({ runs }: { runs: RunSummary[] }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();

  async function remove(run: RunSummary) {
    const ok = await confirm({ title: `Delete “${whatLabel(run)}”?`, message: "Its results are removed. Your mailbox and your rules are not affected.", confirmLabel: "Delete run", danger: true });
    if (!ok) return;
    const result = await api.run(`/api/lab/runs/${run.id}`, { method: "DELETE" });
    if (result.ok) toast.success("Run deleted");
    else toast.error("Could not delete the run", result.error);
  }

  return (
    <Card flush>
      {runs.some(inProgress) && <AutoRefresh seconds={2} />}
      <Table
        caption="Past dry runs"
        columns={columns}
        rows={runs}
        rowKey={(run) => run.id}
        defaultSort={{ key: "createdAt", direction: "desc" }}
        empty={<EmptyState compact icon="eye" title="No dry runs yet" description="Run one above. Each run is kept here until you delete it." />}
        rowActions={(run) => (
          <>
            <LinkButton size="sm" href={`/lab/runs/${run.id}`}>Open</LinkButton>
            <IconButton icon="trash" variant="danger" size="sm" label={`Delete the run “${whatLabel(run)}”`} onClick={() => remove(run)} />
          </>
        )}
      />
    </Card>
  );
}
