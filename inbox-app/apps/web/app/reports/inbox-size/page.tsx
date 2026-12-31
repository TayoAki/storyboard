import { formatDay } from "@app/core";
import { inboxDays, INBOX_COUNT_CAP, withGaps } from "@app/db";
import { openReport, type Search } from "@/components/reports/context";
import { count, plural, shortDay } from "@/components/reports/format";
import { Figure, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Alert, DownloadButton, EmptyState, Grid, LineChart, Row, Stack, StatCard } from "@/components/ui";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function InboxSizePage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, range, period } = context;
  const days = await inboxDays(db, account.id, range.asked);
  const first = days[0];
  const last = days.at(-1);
  // Start the line where counting began, but keep the gaps after that.
  const line = first && last ? withGaps({ from: first.day, to: last.day }, days) : [];
  const smallest = [...days].sort((a, b) => a.conversations - b.conversations)[0];
  const diff = first && last ? last.conversations - first.conversations : 0;
  const change = first && last && first !== last && !first.capped && !last.capped ? (diff === 0 ? `the same as on ${shortDay(first.day)}` : `${plural(Math.abs(diff), "conversation")} ${diff > 0 ? "more" : "fewer"} than on ${shortDay(first.day)}`) : undefined;
  const shown = (value: { conversations: number; capped: boolean }) => `${count(value.conversations)}${value.capped ? "+" : ""}`;
  return (
    <>
      <ReportHead title="Inbox size" description="How many conversations are in your inbox, counted once a day." context={context} path="/reports/inbox-size" />
      {!first || !last ? <EmptyState icon="inbox" title="Not counted in this period" description="The app counts your inbox once a day from the day you turned reports on. Earlier days cannot be worked out afterwards." /> : (
        <Stack gap={6}>
          {days.some((day) => day.sample) && <Alert tone="info" title="Includes sample data">The counts for days before today were made up by “Fill with sample data”.</Alert>}
          <Grid min={210}>
            <StatCard label={`On ${formatDay(last.day)}`} value={shown(last)} hint={change} />
            <StatCard label="Unread then" value={count(last.unread)} />
            <StatCard label="Smallest in the period" value={shown(smallest!)} hint={`on ${formatDay(smallest!.day)}`} />
          </Grid>
          <Figure title="Conversations in the inbox" table={{ head: ["Day", "Conversations", "Unread"], rows: line.map(({ day, value }) => [shortDay(day), value ? shown(value) : "not counted", value ? count(value.unread) : ""]) }}
            foot={<div className="rep-figure-foot ui-muted"><div>Counted on {plural(days.length, "day")} between {formatDay(first.day)} and {formatDay(last.day)}. Days that were not counted are gaps in the line.{days.some((day) => day.capped) ? ` Counting stops at ${count(INBOX_COUNT_CAP)}.` : ""}</div><Row gap={3} className="rep-screen"><Link href="/reports/definitions#inbox">How this is measured</Link><DownloadButton size="sm" filename={`inbox-size-${first.day}-to-${last.day}.csv`} href={`/api/reports/export/inbox?period=${period}`}>CSV</DownloadButton></Row></div>}>
            {days.length < 2 ? <EmptyState compact icon="chart" title="Not enough yet" description="A line needs two counted days. Come back tomorrow." /> : <LineChart label="Conversations in the inbox per day" labels={line.map(({ day }) => shortDay(day))} series={[{ name: "All", values: line.map(({ value }) => value?.conversations ?? null) }, { name: "Unread", values: line.map(({ value }) => value?.unread ?? null) }]} />}
          </Figure>
        </Stack>
      )}
    </>
  );
}
