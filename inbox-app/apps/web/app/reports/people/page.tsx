import { countRange, peopleReport } from "@app/db";
import Link from "next/link";
import { openReport, type Search } from "@/components/reports/context";
import { count, dayOf, middle, personHref } from "@/components/reports/format";
import { Bar, Basis, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Card, EmptyState, LinkButton, SimpleTable } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function PeoplePage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, state, range, period } = context;
  const [{ rows, total }, counted] = await Promise.all([peopleReport(db, range, state), countRange(db, range)]);
  const max = Math.max(1, ...rows.flatMap((row) => [row.received, row.sent]));
  return (
    <>
      <ReportHead title="People" description="Who you exchange most mail with. Newsletters and automatic mail are not counted here." context={context} path="/reports/people" actions={<LinkButton href={`/reports/companies?period=${period}`} iconEnd="arrow-right">By company</LinkButton>} />
      {!range.covered ? <NothingRead /> : (
        <Card title={rows.length < total ? `The ${rows.length} busiest of ${count(total)} people` : `${count(total)} ${total === 1 ? "person" : "people"}`} description="A median response needs 5 answers." footer={<Basis range={range} count={counted} state={state} define="mail" csv={`people?period=${period}`} />}>
          <SimpleTable caption="People by emails exchanged" empty={<EmptyState compact icon="users" title="No mail with people in this period" />}
            columns={[{ header: "Person" }, { header: "Received", align: "right" }, { header: "Sent", align: "right" }, { header: "You answer in", align: "right" }, { header: "They answer in", align: "right" }, { header: "Last email", align: "right" }]}
            rows={rows.map((row) => ({ key: row.email, cells: [
              <span key="p" style={{ overflowWrap: "anywhere" }}><Link href={`${personHref(row.email)}?period=${period}`}><strong>{row.name ?? row.email}</strong></Link>{row.name && <div className="ui-muted">{row.email}</div>}</span>,
              <Bar key="r" value={row.received} max={max} />, <Bar key="s" value={row.sent} max={max} />, middle(row.yours, state.useWorkingHours), middle(row.theirs, false), <span key="l" style={{ whiteSpace: "nowrap" }}>{dayOf(row.last, state.timezone)}</span>] }))} />
        </Card>
      )}
    </>
  );
}
