import { REPORT_PERIOD_LABEL, REPORT_SECTION_LABEL } from "@app/core";
import { listReportSends, listSavedReports, MAX_SAVED_REPORTS, upcomingReports } from "@app/db";
import Link from "next/link";
import { AutoRefresh } from "@/components/Buttons";
import { openReport } from "@/components/reports/context";
import { when } from "@/components/reports/format";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { isPending, scheduleText, SendList } from "@/components/reports/sends";
import { Card, EmptyState, Grid, LinkButton, Row, Section, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SavedReportsPage() {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state } = context;
  const [reports, next, sends] = await Promise.all([listSavedReports(db, account.id), upcomingReports(db, account.id), listReportSends(db, account.id, undefined, 20)]);
  const add = <LinkButton href="/reports/saved/new" variant="primary" icon="plus">New report</LinkButton>;
  return (
    <>
      {isPending(sends) && <AutoRefresh />}
      <ReportHead title="Saved reports" description={`Put the figures you care about on one page. Print it, or have it emailed to ${account.email}.`} context={context} period={false} actions={reports.length > 0 && reports.length < MAX_SAVED_REPORTS ? add : undefined} />
      <Stack gap={6}>
        {reports.length === 0 ? <EmptyState icon="chart" title="No saved reports yet" description="Choose what it shows and which period it covers. It is worked out anew each time you open it." action={add} /> : (
          <Grid min={300}>
            {reports.map((report) => (
              <Card key={report.id} fill title={<Link href={`/reports/saved/${report.id}`}>{report.name}</Link>} description={REPORT_PERIOD_LABEL[report.period]} footer={<Row><LinkButton size="sm" href={`/reports/saved/${report.id}`}>Open</LinkButton><LinkButton size="sm" href={`/reports/saved/${report.id}/print`}>Print</LinkButton></Row>}>
                <Stack gap={2}>
                  <div>{report.sections.map((section) => REPORT_SECTION_LABEL[section]).join(", ")}</div>
                  <div className="ui-muted">{scheduleText(report.schedule)}{next.has(report.id) ? `. Next: ${when(next.get(report.id)!, state.timezone)}` : ""}</div>
                </Stack>
              </Card>
            ))}
          </Grid>
        )}
        <Section title="Sent" description="Every email of a report, newest first.">
          {sends.length === 0 ? <Card><EmptyState compact icon="mail" title="None sent yet" /></Card> : <SendList sends={sends} timezone={state.timezone} named />}
        </Section>
      </Stack>
    </>
  );
}
