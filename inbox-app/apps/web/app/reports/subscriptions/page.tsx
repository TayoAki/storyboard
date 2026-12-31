import { countRange, subscriptionReport } from "@app/db";
import Link from "next/link";
import { openReport, type Search } from "@/components/reports/context";
import { count, dayOf, percent, personHref } from "@/components/reports/format";
import { Bar, Basis, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Badge, Card, EmptyState, Grid, LinkButton, Row, SimpleTable, Sparkline, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SubscriptionsPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, state, range, period } = context;
  const [report, counted] = await Promise.all([subscriptionReport(db, range, state.completeAll ? new Date(0) : state.completeSince), countRange(db, range)]);
  const max = Math.max(1, ...report.list.map((row) => row.emails));
  const trend = report.weeks.length >= 4;
  return (
    <>
      <ReportHead title="Newsletters and lists" description="Everything that arrives as a mailing, busiest sender first." context={context} path="/reports/subscriptions" actions={<LinkButton href="/senders" iconEnd="arrow-right">Unsubscribe on Senders</LinkButton>} />
      {!range.covered ? <NothingRead /> : (
        <Stack gap={6}>
          <Grid min={210}>
            <StatCard label="Senders" value={count(report.senders)} />
            <StatCard label="Emails" value={count(report.emails)} hint={report.received > 0 ? `${percent((report.emails / report.received) * 100)} of what you received` : undefined} />
          </Grid>
          <Card title={report.list.length < report.senders ? `The ${report.list.length} busiest` : "By sender"} footer={<Basis range={range} count={counted} state={state} define="mail" csv={`subscriptions?period=${period}`} />}>
            <SimpleTable caption="Newsletters and lists by sender" empty={<EmptyState compact icon="mail" title="No newsletters or list mail in this period" />} columns={[{ header: "Sender" }, { header: "Emails", align: "right" }, ...(trend ? [{ header: "Per week" }] : []), { header: "Latest", align: "right" as const }]}
              rows={report.list.map((row) => ({ key: row.email, cells: [
                <span key="s" style={{ overflowWrap: "anywhere" }}><Row gap={2}><Link href={`${personHref(row.email)}?period=${period}`}>{row.name ?? row.email}</Link>{row.isNew && <Badge tone="info">New</Badge>}{row.stopped && <Badge>Unsubscribed</Badge>}</Row>{row.name && <div className="ui-muted">{row.email}</div>}</span>,
                <Bar key="b" value={row.emails} max={max} />, ...(trend ? [<Sparkline key="t" values={row.weekly} label={`Emails per week from ${row.name ?? row.email}`} height={24} />] : []), <span key="l" style={{ whiteSpace: "nowrap" }}>{dayOf(row.last, state.timezone)}</span>] }))} />
          </Card>
        </Stack>
      )}
    </>
  );
}
