"use client";

import type { InsightRuleStats } from "@app/db";
import { Badge, EmptyState, Table, type Column } from "@/components/ui";
import { count, ratePercent } from "./format";

/** A rate of 10% or more on at least 5 cases is flagged as worth a look. */
const FLAG_RATE = 0.1;
const FLAG_MIN = 5;

function Rate({ rate, part, whole, what }: { rate: number | null; part: number; whole: number; what: string }) {
  if (rate === null) return <span className="ui-muted">–</span>;
  const flagged = rate >= FLAG_RATE && whole >= FLAG_MIN;
  return (
    <span title={`${part} of ${whole} ${what}`}>
      {flagged ? <Badge tone="warn">{ratePercent(rate)} high</Badge> : ratePercent(rate)}{" "}
      <span className="ui-muted">
        ({part}/{whole})
      </span>
    </span>
  );
}

const columns: Column<InsightRuleStats>[] = [
  {
    key: "ruleName", header: "Rule", sortable: true, nowrap: true,
    cell: (row) => (
      <>
        <strong>{row.ruleName}</strong> {!row.exists && <Badge>Deleted</Badge>}
      </>
    ),
  },
  { key: "matches", header: "Emails", sortable: true, align: "right", cell: (row) => count(row.matches) },
  { key: "actionsRun", header: "Actions run", sortable: true, align: "right", cell: (row) => count(row.actionsRun) },
  { key: "neededApproval", header: "Asked first", sortable: true, align: "right", cell: (row) => count(row.neededApproval) },
  { key: "rejected", header: "Rejected", sortable: true, align: "right", cell: (row) => count(row.rejected) },
  { key: "undone", header: "Undone", sortable: true, align: "right", cell: (row) => count(row.undone) },
  {
    key: "failed", header: "Failed", sortable: true, align: "right",
    cell: (row) => (row.failed > 0 ? <Badge tone="bad">{count(row.failed)} failed</Badge> : "0"),
  },
  {
    key: "undoRate", header: "Undo rate", sortable: true, align: "right", nowrap: true,
    cell: (row) => <Rate rate={row.undoRate} part={row.undone} whole={row.actionsRun} what="actions were undone" />,
  },
  {
    key: "rejectRate", header: "Reject rate", sortable: true, align: "right", nowrap: true,
    cell: (row) => <Rate rate={row.rejectRate} part={row.rejected} whole={row.neededApproval - row.waiting} what="answered approval requests were rejected" />,
  },
];

export function RuleTable({ rules }: { rules: InsightRuleStats[] }) {
  return (
    <Table
      caption="Results per rule"
      columns={columns}
      rows={rules}
      rowKey={(row) => row.key}
      defaultSort={{ key: "matches", direction: "desc" }}
      empty={<EmptyState compact icon="filter" title="No rule matched an email in this period" description="When a rule matches, its results appear here." />}
    />
  );
}
