import { buildReport, getSavedReport } from "@app/db";
import { notFound } from "next/navigation";
import { BuiltReportView } from "@/components/reports/BuiltReportView";
import { openReport } from "@/components/reports/context";
import { when } from "@/components/reports/format";
import { ReportsOff } from "@/components/reports/frame";
import { PrintButton } from "@/components/reports/SavedReportForm";
import { LinkButton, PageHeader, Row, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** The report alone, narrow enough for paper. The menu and buttons are left out when it is printed. */
export default async function PrintReportPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, now } = context;
  const saved = await getSavedReport(db, account.id, (await params).id);
  if (!saved) notFound();
  const report = await buildReport(db, account.id, state, saved, now);
  return (
    <div className="rep-sheet">
      <Row className="rep-screen" style={{ marginBottom: "var(--s-5)" }}><PrintButton /><LinkButton href={`/reports/saved/${saved.id}`} icon="arrow-left">Back to the report</LinkButton></Row>
      <PageHeader title={saved.name} description={report.period} />
      <Stack gap={6}>
        <BuiltReportView report={report} />
        <div className="ui-muted">{report.coverage.join(" ")} For {account.email}, made {when(now, state.timezone)} ({state.timezone.replace(/_/g, " ")}).</div>
      </Stack>
    </div>
  );
}
