import type { ToolCall } from "@app/db";
import Link from "next/link";
import { EmptyState, SimpleTable } from "@/components/ui";
import { CallBadge, SampleBadge, subjectText, took, When, Wrap } from "./status";

/** Calls in a list, newest first. */
export function CallsTable({ calls, caption, empty }: { calls: ToolCall[]; caption: string; empty: string }) {
  return (
    <SimpleTable
      caption={caption}
      columns={[{ header: "Tool" }, { header: "State" }, { header: "Asked for by" }, { header: "When" }, { header: "Took", align: "right" }]}
      rows={calls.map((call) => ({
        key: call.id,
        cells: [
          <Wrap key="t"><Link href={`/tools/calls/${call.id}`}>{call.toolName}</Link><div className="ui-muted">{call.connectionName}</div></Wrap>,
          <span key="s"><CallBadge status={call.status} /> <SampleBadge sample={call.sample} /></span>,
          <Wrap key="b">{call.email ? <>{call.email.ruleName ? `Rule “${call.email.ruleName}”` : "A rule"}<div className="ui-muted">{subjectText(call.email.subject)}</div></> : call.approvedBy?.endsWith("by letting the assistant look things up") ? "The assistant" : "By hand"}</Wrap>,
          <When key="w" at={call.createdAt} />,
          <span key="d" style={{ whiteSpace: "nowrap" }}>{took(call.durationMs)}</span>,
        ],
      }))}
      empty={<EmptyState compact icon="send" title={empty} />}
    />
  );
}
