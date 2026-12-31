import { factsTotal, hasReportSample } from "@app/db";
import Link from "next/link";
import { openReport } from "@/components/reports/context";
import { HoursForm, TurnOff } from "@/components/reports/controls";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { SampleButton } from "@/components/reports/StartReports";
import { Card, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function ReportSettingsPage() {
  const context = await openReport();
  if (!context) return null;
  const sandbox = context.account.provider === "sandbox";
  if ("off" in context) return <ReportsOff sandbox={sandbox} />;
  const { db, account, state } = context;
  const [total, sample] = await Promise.all([factsTotal(db, account.id), sandbox ? hasReportSample(db, account.id) : false]);
  return (
    <>
      <ReportHead title="Report settings" context={context} period={false} />
      <Stack gap={5}>
        <Card title="Working hours" description={<>Without them, an email that arrives on Friday evening and is answered on Monday morning took more than two days. <Link href="/reports/definitions#hours">How they count</Link></>}>
          <HoursForm hours={{ useWorkingHours: state.useWorkingHours, days: state.hours.days, start: state.hours.start, end: state.hours.end }} timezone={state.timezone} />
        </Card>
        {sandbox && <Card title="Sample data" description={sample ? "This sandbox mailbox holds sample mail for the reports." : "Adds about seven months of made-up mail to this sandbox mailbox."}><SampleButton present={sample} /></Card>}
        <Card tone="bad" title="Turn reports off" description="Deletes everything kept for the reports. You can turn them on again later and read your mail anew."><TurnOff messages={total.messages} /></Card>
      </Stack>
    </>
  );
}
