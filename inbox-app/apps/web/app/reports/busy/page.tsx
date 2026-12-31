import { MIN_BUSY_DAYS, MIN_BUSY_EMAILS } from "@app/core";
import { busyTimes, hourText } from "@app/db";
import { openReport, type Search } from "@/components/reports/context";
import { oneDecimal, plural, WEEKDAYS } from "@/components/reports/format";
import { Basis, Figure, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Heatmap } from "@/components/reports/Heatmap";
import { Alert, BarChart, Grid, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function BusyPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, state, finished, period } = context;
  const busy = await busyTimes(db, finished);
  const foot = <Basis range={finished} count={busy.total} state={state} define="busy" csv={`busy?period=${period}`} note={`Hours are in ${state.timezone.replace(/_/g, " ")} time. Today is left out.`} />;
  const heatTable = (values: number[][]) => ({ head: ["Hour", ...WEEKDAYS.map((day) => day.slice(0, 3))], rows: Array.from({ length: 24 }, (_, hour) => [hourText(hour), ...values.map((day) => oneDecimal(day[hour]!))]) });

  return (
    <>
      <ReportHead title="Busiest times" description="When mail arrives and when you write, by weekday and hour." context={context} path="/reports/busy" />
      {!finished.covered ? <NothingRead /> : (
        <Stack gap={6}>
          {busy.enough ? (
            <Grid min={240}>
              <StatCard label="Busiest day" value={busy.busiestDay === null ? "None stands out" : WEEKDAYS[busy.busiestDay]} hint={busy.busiestDay === null ? "Two days are level" : `${oneDecimal(busy.byDay[busy.busiestDay]!.receivedPerDay)} emails received on such a day`} />
              <StatCard label="Busiest hour" value={busy.busiestHour === null ? "None stands out" : hourText(busy.busiestHour)} hint={busy.busiestHour === null ? "Two hours are level" : `${plural(busy.byHour[busy.busiestHour]!.received, "email")} received in all`} />
            </Grid>
          ) : (
            <Alert tone="info" title="Not enough yet to name a busiest day or hour">
              This period has {plural(busy.total.received, "email")} over {plural(finished.days.length, "finished day")}. It takes {MIN_BUSY_EMAILS} emails over {MIN_BUSY_DAYS} days. The charts below show what there is.
            </Alert>
          )}
          <Figure title="Received, by weekday and hour" description="Emails per hour on such a day." table={heatTable(busy.received)} foot={foot}><Heatmap values={busy.received} label="Emails received by weekday and hour" unit="emails" /></Figure>
          <Figure title="Sent, by weekday and hour" description="Emails per hour on such a day." table={heatTable(busy.sent)} foot={foot}><Heatmap values={busy.sent} label="Emails sent by weekday and hour" unit="emails" /></Figure>
          <Figure title="Received per weekday" description="Emails on such a day." table={{ head: ["Weekday", "Days covered", "Received", "Per day", "Sent", "Per day"], rows: busy.byDay.map((day) => [WEEKDAYS[day.weekday]!, day.days, day.received, oneDecimal(day.receivedPerDay), day.sent, oneDecimal(day.sentPerDay)]) }} foot={foot}>
            <BarChart label="Emails received per weekday" data={busy.byDay.map((day) => ({ label: WEEKDAYS[day.weekday]!.slice(0, 3), value: Math.round(day.receivedPerDay * 10) / 10 }))} />
          </Figure>
        </Stack>
      )}
    </>
  );
}
