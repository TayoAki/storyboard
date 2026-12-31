import type { EnrollmentView } from "@app/db";
import Link from "next/link";
import { dayTime } from "@/components/people/format";
import { Card, EmptyState, LinkButton, SimpleTable } from "@/components/ui";
import { EnrollmentBadge } from "./bits";

/** People in a sequence and where each of them is. */
export function EnrollmentTable({ people, title, tz, sequenceId }: { people: EnrollmentView[]; title: string; tz: string; /** Leaves the sequence's name out. */ sequenceId?: string }) {
  return (
    <Card flush title={title}>
      <SimpleTable
        caption="People in sequences" columns={[{ header: "Person" }, ...(sequenceId ? [] : [{ header: "Sequence" }]), { header: "Where they are" }, { header: "Step", align: "right" }, { header: "Next" }]}
        empty={<EmptyState compact icon="users" title="Nobody here" action={sequenceId ? <LinkButton size="sm" href={`/leads/sequences/${sequenceId}/add`}>Add people</LinkButton> : undefined} />}
        rows={people.map((entry) => ({
          key: entry.id, cells: [
            <div key="p" style={{ minWidth: 150, overflowWrap: "anywhere" }}><Link href={`/leads/sequences/people/${entry.id}`}><strong>{entry.name ?? entry.email}</strong></Link><div className="ui-muted">{entry.leadTitle ?? entry.email}</div></div>,
            ...(sequenceId ? [] : [<Link key="s" href={`/leads/sequences/${entry.sequenceId}`}>{entry.sequenceName}</Link>]),
            <div key="w"><EnrollmentBadge person={entry} />{entry.status === "held" && <div className="ui-muted">{entry.reason}</div>}</div>,
            <span key="n" style={{ whiteSpace: "nowrap" }}>{entry.position} of {entry.steps}</span>,
            <span key="t" style={{ whiteSpace: "nowrap" }}>{entry.status === "active" && entry.sequenceStatus === "active" ? dayTime(entry.runAt, tz) : "–"}</span>,
          ],
        }))}
      />
    </Card>
  );
}
