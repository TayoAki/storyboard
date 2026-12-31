import { changeOf, formatDuration, localDay, MIN_REPLIES_ONE, notEnough, spanText, type Spread } from "@app/core";
import { compareSpans, lastTwo } from "@app/db";
import { openReport, type Search } from "@/components/reports/context";
import { count, middle, monthName, oneDecimal, percent, shortDay } from "@/components/reports/format";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { Badge, Card, DownloadButton, EmptyState, Grid, LineChart, LinkButton, Row, SimpleTable, Stack, StatCard } from "@/components/ui";
import Link from "next/link";

export const dynamic = "force-dynamic";
const signed = (value: number, text: string) => `${value > 0 ? "+" : value < 0 ? "−" : "±"}${text}`;

export default async function ComparePage({ searchParams }: { searchParams: Search }) {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, now } = context;
  const by = (await searchParams).by === "month" ? "month" : "week";
  const spans = await compareSpans(db, account.id, state, by, 13, now);
  const known = spans.filter((span) => span.days > 0);
  const two = lastTwo(spans);
  const label = (span: { from: string }) => (by === "month" ? monthName(span.from) : `Week of ${shortDay(span.from)}`);
  const working = state.useWorkingHours;

  const counts = (title: string, field: "received" | "sent") => {
    const { diff, percent: share } = changeOf(two!.now[field], two!.before[field]);
    const perDay = field === "received" ? "receivedPerDay" : "sentPerDay";
    return <StatCard label={title} value={count(two!.now[field])} delta={share === null ? signed(diff, count(Math.abs(diff))) : signed(share, percent(Math.abs(share)))} trend="flat"
      hint={by === "month" ? `${oneDecimal(two!.now[perDay])} a day, before ${oneDecimal(two!.before[perDay])}` : `before: ${count(two!.before[field])}`} />;
  };
  const times = (title: string, now: Spread, before: Spread, inHours: boolean) =>
    now.enough && before.enough ? <StatCard label={title} value={formatDuration(now.median!, inHours)} hint={`before: ${formatDuration(before.median!, inHours)}. Middle half now ${formatDuration(now.low!, inHours)} to ${formatDuration(now.high!, inHours)}`} />
    : <StatCard label={title} value={now.enough ? formatDuration(now.median!, inHours) : "–"} hint={now.enough ? `nothing to compare with. Before: ${before.n} answers` : notEnough(now.n, MIN_REPLIES_ONE)} />;

  return (
    <>
      <ReportHead title="Compare" description={by === "week" ? "Whole weeks, Monday to Sunday, side by side." : "Whole months side by side. Months differ in length, so look at the figures per day."} context={context} period={false}
        actions={<Row gap={1}>{(["week", "month"] as const).map((value) => <LinkButton key={value} size="sm" href={`/reports/compare?by=${value}`} variant={value === by ? "secondary" : "ghost"} aria-current={value === by ? "true" : undefined}>{value === "week" ? "By week" : "By month"}</LinkButton>)}</Row>} />
      {known.length === 0 ? <EmptyState icon="clock" title="Nothing has been read yet" action={<LinkButton href="/reports/coverage">See what is covered</LinkButton>} /> : (
        <Stack gap={6}>
          {two ? (
            <Card title={`${label(two.now)} compared with ${by === "month" ? monthName(two.before.from) : `the week of ${shortDay(two.before.from)}`}`} description={`The last two finished ${by}s: ${spanText(two.now)}, and ${spanText(two.before)}.`}>
              <Grid min={210}>
                {counts("Received", "received")}
                {counts("Sent", "sent")}
                {times(working ? "You answered in, working time" : "You answered in", two.now.yours, two.before.yours, working)}
                {times("They answered in", two.now.theirs, two.before.theirs, false)}
              </Grid>
            </Card>
          ) : (
            <Card><EmptyState compact icon="chart" title="Not enough yet to compare" description={`It takes two finished ${by}s whose mail has all been read.`} action={<LinkButton size="sm" href="/reports/coverage">Read further back</LinkButton>} /></Card>
          )}
          {known.filter((span) => span.finished && span.complete).length > 1 && <Card title={by === "week" ? "Received and sent per week" : "Received and sent per day, by month"}>
            <LineChart label={by === "week" ? "Emails per week" : "Emails per day, by month"} labels={known.map((span) => (by === "month" ? monthName(span.from).slice(0, 3) : shortDay(span.from)))}
              series={[{ name: "Received", values: known.map((span) => (span.finished && span.complete ? (by === "week" ? span.received : Math.round(span.receivedPerDay * 10) / 10) : null)) }, { name: "Sent", values: known.map((span) => (span.finished && span.complete ? (by === "week" ? span.sent : Math.round(span.sentPerDay * 10) / 10) : null)) }]} />
            <p className="ui-muted">Only finished {by}s that have been read in full are drawn.</p>
          </Card>}
          <Card title={by === "week" ? "Every week" : "Every month"} description={`Newest first. A median needs ${MIN_REPLIES_ONE} answers.`}
            footer={<div className="rep-figure-foot ui-muted"><div>Covers {spanText({ from: known[0]!.from, to: localDay(now, state.timezone) })}, as far as it has been read. Unfinished {by}s, and ones with days before your first email or not read yet, are marked.</div><Row gap={3} className="rep-screen"><Link href="/reports/definitions#coverage">How this is measured</Link><DownloadButton size="sm" filename={`${by}s.csv`} href={`/api/reports/export/${by}s`}>CSV</DownloadButton></Row></div>}>
            <SimpleTable caption={`Figures by ${by}`} columns={[{ header: by === "week" ? "Week of" : "Month" }, { header: "Received", align: "right" }, { header: "From people", align: "right" }, { header: "Sent", align: "right" }, { header: "Received a day", align: "right" }, { header: "You answered in", align: "right" }, { header: "They answered in", align: "right" }]}
              rows={[...known].reverse().map((span) => ({ key: span.from, cells: [
                <Row key="f" gap={2} nowrap style={{ whiteSpace: "nowrap" }}><span style={{ whiteSpace: "nowrap" }}>{by === "month" ? monthName(span.from) : shortDay(span.from)}</span>{!span.finished ? <Badge tone="info">So far</Badge> : !span.complete ? <Badge tone="warn">{span.days === 1 ? "1 day" : `${span.days} days`} only</Badge> : null}</Row>,
                count(span.received), count(span.people), count(span.sent), oneDecimal(span.receivedPerDay), middle(span.yours, working), middle(span.theirs, false)] }))} />
          </Card>
        </Stack>
      )}
    </>
  );
}
