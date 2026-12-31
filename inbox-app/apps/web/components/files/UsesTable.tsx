import type { RuleFileUse } from "@app/db";
import Link from "next/link";
import { Badge, DateTime, EmptyState, SimpleTable } from "@/components/ui";

const STATUS = { queued: ["Working", "neutral"], attached: ["Attached", "good"], skipped: ["Not attached", "warn"], failed: ["Failed", "bad"] } as const;

/** What rules did with files lately, one row per drafted reply. */
export function UsesTable({ uses }: { uses: RuleFileUse[] }) {
  return (
    <SimpleTable
      caption="Files put on drafts by rules"
      columns={[{ header: "Email" }, { header: "Rule" }, { header: "Files" }, { header: "Result" }, { header: "When" }]}
      rows={uses.map((use) => ({
        key: use.actionId,
        cells: [
          <div key="e" style={{ minWidth: 160, overflowWrap: "anywhere" }}><Link href={`/activity/${use.decisionId}`}>{use.subject || "(no subject)"}</Link><div className="ui-muted">{use.from}</div></div>,
          use.ruleName ?? "Deleted rule",
          <div key="f" style={{ minWidth: 120, overflowWrap: "anywhere" }}>{use.fileNames.join(", ")}</div>,
          <div key="r" style={{ minWidth: 110 }}><Badge tone={STATUS[use.status][1]}>{STATUS[use.status][0]}</Badge>{use.note && <div className="ui-muted">{use.note}</div>}</div>,
          <div key="w" style={{ minWidth: 100 }}><DateTime value={use.createdAt} /></div>,
        ],
      }))}
      empty={<EmptyState compact icon="edit" title="Nothing yet" description="When a rule drafts a reply with files, it is listed here." />}
    />
  );
}
