import { categoryReport } from "@app/db";
import Link from "next/link";
import { openReport, type Search } from "@/components/reports/context";
import { count, middle, percent } from "@/components/reports/format";
import { Bar, Basis, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Alert, Card, EmptyState, LinkButton, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function CategoriesReportPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, state, range, period } = context;
  const report = await categoryReport(db, range, state);
  const max = Math.max(1, ...report.rows.map((row) => row.emails));
  const share = report.received > 0 ? (report.sorted / report.received) * 100 : 0;
  return (
    <>
      <ReportHead title="Categories" description="What you receive, by the category you gave each sender." context={context} path="/reports/categories" actions={<LinkButton href="/categories" iconEnd="arrow-right">Your categories</LinkButton>} />
      {!range.covered ? <NothingRead /> : report.received === 0 ? <EmptyState icon="tag" title="No mail in this period" /> : (
        <Stack gap={4}>
          {share < 50 && <Alert tone="info" title={`Only ${percent(share)} of this mail comes from senders with a category`}>Sort more senders on the <Link href="/categories">Categories</Link> screen to make this report say more.</Alert>}
          <Card title="Received by category" description="Categories as they are now, also for older mail." footer={<Basis range={range} state={state} define="mail" csv={`categories?period=${period}`} note={`${count(report.sorted)} of ${count(report.received)} received emails are from senders with a category.`} />}>
            <SimpleTable caption="Received by category" columns={[{ header: "Category" }, { header: "Emails", align: "right" }, { header: "Share", align: "right" }, { header: "Senders", align: "right" }, { header: "You answer in", align: "right" }]}
              rows={report.rows.map((row) => ({ key: row.id ?? "none", cells: [row.id ? <Link key="n" href={`/categories/${row.id}`}><strong>{row.name}</strong></Link> : <span key="n" className="ui-muted">{row.name}</span>, <Bar key="b" value={row.emails} max={max} />, percent((row.emails / report.received) * 100), count(row.senders), middle(row.yours, state.useWorkingHours)] }))} />
          </Card>
        </Stack>
      )}
    </>
  );
}
