import { binVolume, countRange, volumePerDay } from "@app/db";
import { openReport, type Search } from "@/components/reports/context";
import { count, percent, shortDay } from "@/components/reports/format";
import { Basis, Figure, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Grid, LineChart, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function VolumePage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, state, range, period } = context;
  const [total, days] = await Promise.all([countRange(db, range), volumePerDay(db, range)]);
  const { by, bins } = binVolume(days);
  const labels = bins.map((bin) => shortDay(bin.from));
  const share = (part: number) => (total.received > 0 ? `${percent((part / total.received) * 100)} of what you received` : "");
  const foot = <Basis range={range} count={total} state={state} define="mail" csv={`volume?period=${period}`} note={by === "week" ? "The first and last week can be shorter than seven days." : undefined} />;
  const head = by === "week" ? "Week from" : "Day";

  return (
    <>
      <ReportHead title="Volume" description="Emails received and sent, and what kind of mail it was." context={context} path="/reports/volume" />
      {!range.covered ? <NothingRead /> : (
        <Stack gap={6}>
          <Grid min={200}>
            <StatCard label="From people" value={count(total.people)} hint={share(total.people)} />
            <StatCard label="Newsletters and lists" value={count(total.lists)} hint={share(total.lists)} />
            <StatCard label="Automatic" value={count(total.automatic)} hint={share(total.automatic)} />
            <StatCard label="Sent by you" value={count(total.sent)} />
          </Grid>
          <Figure title={`Received and sent per ${by}`} table={{ head: [head, "Received", "Sent"], rows: bins.map((bin, index) => [labels[index]!, bin.received, bin.sent]) }} foot={foot}>
            <LineChart label={`Received and sent per ${by}`} labels={labels} series={[{ name: "Received", values: bins.map((bin) => bin.received) }, { name: "Sent", values: bins.map((bin) => bin.sent) }]} />
          </Figure>
          <Figure title="Received, by kind of mail" table={{ head: [head, "From people", "Newsletters and lists", "Automatic"], rows: bins.map((bin, index) => [labels[index]!, bin.people, bin.lists, bin.automatic]) }} foot={foot}>
            <LineChart label={`Received per ${by}, by kind of mail`} labels={labels} series={[{ name: "From people", values: bins.map((bin) => bin.people) }, { name: "Newsletters and lists", values: bins.map((bin) => bin.lists) }, { name: "Automatic", values: bins.map((bin) => bin.automatic) }]} />
          </Figure>
        </Stack>
      )}
    </>
  );
}
