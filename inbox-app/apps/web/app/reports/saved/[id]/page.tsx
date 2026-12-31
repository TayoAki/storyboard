import { buildReport, getSavedReport, listReportSends, upcomingReports } from "@app/db";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { BuiltReportView } from "@/components/reports/BuiltReportView";
import { openReport } from "@/components/reports/context";
import { when } from "@/components/reports/format";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { DeleteButton } from "@/components/reports/GoalForm";
import { SendNow } from "@/components/reports/SavedReportForm";
import { isPending, scheduleText, SendList } from "@/components/reports/sends";
import { Card, EmptyState, LinkButton, Row, Section, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SavedReportPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, now } = context;
  const saved = await getSavedReport(db, account.id, (await params).id);
  if (!saved) notFound();
  const [report, sends, next] = await Promise.all([buildReport(db, account.id, state, saved, now), listReportSends(db, account.id, saved.id), upcomingReports(db, account.id)]);
  const pending = isPending(sends);
  const at = next.get(saved.id);
  return (
    <>
      {pending && <AutoRefresh />}
      <ReportHead title={saved.name} description={report.period} context={context} period={false} actions={<><LinkButton href={`/reports/saved/${saved.id}/edit`} icon="edit">Edit</LinkButton><LinkButton href={`/reports/saved/${saved.id}/print`} variant="primary">Printable page</LinkButton></>} />
      <Stack gap={6}>
        <Card footer={<div className="ui-muted">{report.coverage.join(" ")}</div>}><BuiltReportView report={report} /></Card>
        <Section title="By email" description={`${scheduleText(saved.schedule)}, to ${account.email}.${at ? ` Next: ${when(at, state.timezone)}.` : ""}`} className="rep-screen">
          <Stack gap={4}>
            <Row><SendNow id={saved.id} address={account.email} pending={pending} /><DeleteButton url={`/api/reports/saved/${saved.id}`} back="/reports/saved" title={`Delete the report “${saved.name}”?`} message="It is not sent any more. What was sent stays in the list." /></Row>
            {sends.length === 0 ? <Card><EmptyState compact icon="mail" title="Not sent yet" /></Card> : <SendList sends={sends} timezone={state.timezone} />}
          </Stack>
        </Section>
      </Stack>
    </>
  );
}
