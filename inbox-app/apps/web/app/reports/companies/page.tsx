import { companiesReport, countRange } from "@app/db";
import Link from "next/link";
import { openReport, type Search } from "@/components/reports/context";
import { companyHref, count, dayOf, middle } from "@/components/reports/format";
import { Bar, Basis, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Card, EmptyState, LinkButton, SimpleTable } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function CompaniesPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, state, range, period } = context;
  const [{ rows, total }, counted] = await Promise.all([companiesReport(db, range, state), countRange(db, range)]);
  const max = Math.max(1, ...rows.flatMap((row) => [row.received, row.sent]));
  return (
    <>
      <ReportHead title="Companies" description="The same as People, grouped by the part of the address after the @. Public mail services are left out." context={context} path="/reports/companies" actions={<LinkButton href={`/reports/people?period=${period}`} iconEnd="arrow-right">By person</LinkButton>} />
      {!range.covered ? <NothingRead /> : (
        <Card title={rows.length < total ? `The ${rows.length} busiest of ${count(total)} companies` : `${count(total)} ${total === 1 ? "company" : "companies"}`} description="A median response needs 5 answers." footer={<Basis range={range} count={counted} state={state} define="companies" csv={`companies?period=${period}`} />}>
          <SimpleTable caption="Companies by emails exchanged" empty={<EmptyState compact icon="users" title="No mail with companies in this period" />}
            columns={[{ header: "Company" }, { header: "People", align: "right" }, { header: "Received", align: "right" }, { header: "Sent", align: "right" }, { header: "You answer in", align: "right" }, { header: "They answer in", align: "right" }, { header: "Last email", align: "right" }]}
            rows={rows.map((row) => ({ key: row.domain, cells: [
              <Link key="c" href={`${companyHref(row.domain)}?period=${period}`}><strong>{row.domain}</strong></Link>, count(row.people), <Bar key="r" value={row.received} max={max} />, <Bar key="s" value={row.sent} max={max} />,
              middle(row.yours, state.useWorkingHours), middle(row.theirs, false), <span key="l" style={{ whiteSpace: "nowrap" }}>{dayOf(row.last, state.timezone)}</span>] }))} />
        </Card>
      )}
    </>
  );
}
