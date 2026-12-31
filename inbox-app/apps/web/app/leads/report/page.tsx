import { ensureLeadStages, getDb, leadReport } from "@app/db";
import Link from "next/link";
import { LeadsNav } from "@/components/leads/LeadsNav";
import { one, type Params } from "@/components/people/filter";
import { day, moneys, plural, weekLabel } from "@/components/people/format";
import { timezoneOf } from "@/components/people/page-data";
import { Alert, ButtonGroup, Card, EmptyState, Grid, LineChart, LinkButton, PageHeader, Row, SimpleTable, Stack, StatCard } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PERIODS = [["30", "30 days"], ["90", "90 days"], ["365", "A year"], ["all", "All time"]] as const;
/** Fewer closed leads than this and a share says more about chance than about the source. */
const ENOUGH = 5;
const share = (won: number, lost: number) => (won + lost < ENOUGH ? "–" : `${Math.round((won / (won + lost)) * 100)}%`);
const days = (value: number | null) => (value === null ? "–" : value < 1 ? "under a day" : plural(Math.round(value), "day"));

/** Where leads come from and what becomes of them, for the leads that came in during a period. */
export default async function LeadReportPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureLeadStages(db, account.id);
  const wanted = one((await searchParams).days);
  const chosen = PERIODS.find(([value]) => value === wanted) ?? PERIODS[1];
  const [report, tz] = await Promise.all([leadReport(db, account.id, chosen[0] === "all" ? null : Number(chosen[0])), timezoneOf(account)]);
  const closed = report.won + report.lost;
  return (
    <>
      <PageHeader title="Leads report" description="About the leads that came in during the period, wherever they are now." />
      <LeadsNav />
      <Stack gap={5}>
        <Row><ButtonGroup label="Period">{PERIODS.map(([value, label]) => <LinkButton key={value} size="sm" href={`/leads/report?days=${value}`} variant={value === chosen[0] ? "primary" : "secondary"} aria-current={value === chosen[0] ? "true" : undefined}>{label}</LinkButton>)}</ButtonGroup></Row>
        {report.total === 0 ? <EmptyState icon="chart" title="No leads came in during this period" /> : (
          <>
            <Grid min={170}>
              <StatCard label="Came in" value={report.total} hint={`Since ${day(report.firstAt, tz)}`} /><StatCard label="Still open" value={report.open} hint={report.openValue.length ? `Worth ${moneys(report.openValue)}` : undefined} />
              <StatCard label="Won" value={report.won} hint={report.wonValue.length ? moneys(report.wonValue) : undefined} /><StatCard label="Won of those decided" value={share(report.won, report.lost)} hint={`${plural(closed, "lead")} decided`} />
            </Grid>
            {closed < ENOUGH && <Alert tone="info">Only {plural(closed, "lead has", "leads have")} been won or lost in this period. A share is shown from {ENOUGH} on.</Alert>}
            <Card><LineChart title="Leads per week" label="Leads that came in per week, and how many of them were won" height={220} labels={report.weeks.map((week) => weekLabel(week.start))} series={[{ name: "Came in", values: report.weeks.map((week) => week.leads) }, { name: "Won since", values: report.weeks.map((week) => week.won) }]} /></Card>
            <Card flush title="By source">
              <SimpleTable caption="Leads by source" columns={[{ header: "Source" }, { header: "Leads", align: "right" }, { header: "Open", align: "right" }, { header: "Won", align: "right" }, { header: "Lost", align: "right" }, { header: "Won of decided", align: "right" }, { header: "Value won", align: "right" }, { header: "Usual time to win", align: "right" }]}
                rows={report.sources.map((line) => ({ key: line.source, cells: [<Link key="s" href={`/leads/list?source=${encodeURIComponent(line.source)}`}>{line.source}</Link>, line.leads, line.open, line.won, line.lost, share(line.won, line.lost), moneys(line.wonValue), days(line.medianDaysToWin)] }))} />
            </Card>
            <Card flush title="By stage" description="“Got this far” counts every lead that was ever in the stage. The usual time is the middle one of all finished stays.">
              <SimpleTable caption="Leads by stage" columns={[{ header: "Stage" }, { header: "There now", align: "right" }, { header: "Got this far", align: "right" }, { header: "Usual time there", align: "right" }, { header: "Value there now", align: "right" }]}
                rows={report.stages.map((line) => ({ key: line.id, cells: [<Link key="s" href={`/leads/list?stage=${line.id}`}>{line.name}</Link>, line.now, line.reached, line.kind === "open" ? days(line.medianDays) : "–", moneys(line.value)] }))} />
            </Card>
          </>
        )}
      </Stack>
    </>
  );
}
