import type { SeenChange } from "@app/db";
import Link from "next/link";
import { Badge, DateTime, EmptyState, SimpleTable } from "@/components/ui";
import { describeChange } from "./text";

/** What the app saw happen in the mailbox, and what it made of each change. */
export function ChangeTable({ changes, linkItems = true, empty }: { changes: SeenChange[]; linkItems?: boolean; empty: string }) {
  return (
    <SimpleTable
      caption="Changes seen in your mailbox"
      columns={[{ header: "Email" }, { header: "What changed" }, { header: "What the app made of it" }, { header: "Seen" }]}
      rows={changes.map((change) => ({
        key: change.id,
        cells: [
          <div key="e" style={{ minWidth: 180, overflowWrap: "anywhere" }}><Link href={`/mail/thread/${encodeURIComponent(change.threadId)}`}>{change.subject || "(no subject)"}</Link><div className="ui-muted">{change.from ?? "Sender not known"}</div></div>,
          <div key="w" style={{ minWidth: 130, overflowWrap: "anywhere" }}>{describeChange(change)}{change.madeBy === "unsure" && <div><Badge>Not sure it was you</Badge></div>}</div>,
          <div key="m" style={{ minWidth: 220 }}>
            {linkItems && change.itemId && change.counts ? <Link href={`/learning/${change.itemId}`}>{change.note}</Link> : change.note}
            {change.reversedAt && <div className="ui-muted">It was changed back later, so this no longer counts.</div>}
          </div>,
          <div key="s" style={{ minWidth: 110 }}><DateTime value={change.at ?? change.seenAt} /></div>,
        ],
      }))}
      empty={<EmptyState compact icon="eye" title="Nothing yet" description={empty} />}
    />
  );
}
