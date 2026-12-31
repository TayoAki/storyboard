import { conversationReport } from "@app/db";
import Link from "next/link";
import { openReport, type Search } from "@/components/reports/context";
import { count, dayOf, oneDecimal, percent, threadHref } from "@/components/reports/format";
import { Basis, Figure, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { subjectsOf } from "@/components/reports/subjects";
import { BarChart, Card, EmptyState, Grid, SimpleTable, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";
const MIN = 5;

export default async function ConversationsPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, range, period } = context;
  const report = await conversationReport(db, range);
  const long = report.longest.filter((item) => item.messages > 2);
  const subjects = await subjectsOf(account, long.map((item) => item.threadId));
  const foot = <Basis range={range} state={state} define="conversations" csv={`conversations?period=${period}`} note={`${count(report.total)} conversations between people had mail in the period.`} />;
  return (
    <>
      <ReportHead title="Conversations" description="How many emails it takes. Counted between people, without newsletters and automatic mail." context={context} path="/reports/conversations" />
      {!range.covered ? <NothingRead /> : report.total === 0 ? <EmptyState icon="mail" title="No conversations in this period" /> : (
        <Stack gap={6}>
          <Grid min={210}>
            <StatCard label="Conversations" value={count(report.total)} />
            <StatCard label="Median length" value={report.total >= MIN ? `${oneDecimal(report.median!)} ${report.median === 1 ? "email" : "emails"}` : "–"} hint={report.total >= MIN ? "half are shorter, half longer" : `Not enough yet: ${report.total} of the ${MIN} conversations needed`} />
            <StatCard label="One side only" value={report.total >= MIN ? percent((report.oneWay / report.total) * 100) : count(report.oneWay)} hint={`${count(report.oneWay)} where only you, or only they, wrote`} />
          </Grid>
          <Figure title="Conversations by length" foot={foot} table={{ head: ["Length", "Conversations", "Share"], rows: report.buckets.map((bucket) => [bucket.label, bucket.value, percent((bucket.value / report.total) * 100)]) }}>
            <BarChart label="Conversations by number of emails" data={report.buckets} />
          </Figure>
          <Card title="The longest" footer={foot}>
            <SimpleTable caption="The longest conversations" empty={<EmptyState compact title="None has more than two emails" />} columns={[{ header: "Conversation" }, { header: "Emails", align: "right" }, { header: "Others in it", align: "right" }, { header: "First", align: "right" }, { header: "Latest", align: "right" }]}
              rows={long.map((item) => ({ key: item.threadId, cells: [<span key="t" style={{ overflowWrap: "anywhere" }}><Link href={threadHref(item.threadId)}>{subjects.get(item.threadId) ?? "Open conversation"}</Link><div className="ui-muted">with {item.name ?? item.person}</div></span>, count(item.messages), count(item.people), dayOf(item.first, state.timezone), dayOf(item.last, state.timezone)] }))} />
          </Card>
        </Stack>
      )}
    </>
  );
}
