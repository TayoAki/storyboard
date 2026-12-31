import { formatDuration } from "@app/core";
import { waitingReport, WAITING_DAYS, type WaitingReport } from "@app/db";
import Link from "next/link";
import { openReport } from "@/components/reports/context";
import { count, personHref, plural, threadHref, when } from "@/components/reports/format";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { subjectsOf } from "@/components/reports/subjects";
import { Card, DownloadButton, EmptyState, Row, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const SHOWN = 25;

export default async function WaitingPage() {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, now } = context;
  const [you, them] = await Promise.all([waitingReport(db, account.id, "you", now, { limit: SHOWN }), waitingReport(db, account.id, "them", now, { limit: SHOWN })]);
  const missing = (report: WaitingReport) => report.list.filter((item) => !item.subject).map((item) => item.threadId);
  const [mine, theirs] = await Promise.all([subjectsOf(account, missing(you)), subjectsOf(account, missing(them))]);

  const list = (title: string, description: string, report: WaitingReport, subjects: Map<string, string>, empty: string) => (
    <Card title={`${title} (${count(report.total)})`} description={description}
      footer={<div className="ui-muted">{report.total > report.list.length ? `The ${report.list.length} longest are shown. ` : ""}{report.older > 0 ? `${plural(report.older, "older one")}, from more than ${WAITING_DAYS} days ago, ${report.older === 1 ? "is" : "are"} not listed. ` : ""}As of {when(now, state.timezone)}.{state.completeAll ? "" : " Mail that has not been read yet is not included."}</div>}>
      {report.list.length === 0 ? <EmptyState compact icon="check-circle" title={empty} /> : (
        <SimpleTable caption={title} columns={[{ header: "Conversation" }, { header: "For", align: "right" }, { header: "With" }, { header: "Since", align: "right" }]}
          rows={report.list.map((item) => ({ key: item.threadId, cells: [
            <Link key="t" href={threadHref(item.threadId)} style={{ overflowWrap: "anywhere" }}>{item.subject ?? subjects.get(item.threadId) ?? "Open conversation"}</Link>, <strong key="f" style={{ whiteSpace: "nowrap" }}>{formatDuration((now.getTime() - item.since.getTime()) / 1000)}</strong>, <Link key="p" href={personHref(item.person)}>{item.name ?? item.person}</Link>,
            <span key="s" style={{ whiteSpace: "nowrap" }}>{when(item.since, state.timezone)}</span>] }))} />
      )}
    </Card>
  );

  return (
    <>
      <ReportHead title="Longest waiting" description="Conversations where somebody’s answer is still missing, longest first." context={context} period={false} />
      <Stack gap={6}>
        {list("Waiting for you", "They wrote last. Some may not need an answer: mark those as done on the Replies screen and they leave this list.", you, mine, "Nobody is waiting for you")}
        {list("Waiting for others", "You wrote last.", them, theirs, "You are not waiting for anybody")}
        <Row gap={3} className="rep-screen"><Link href="/reports/definitions#waiting">How this is measured</Link><Link href="/replies">Open Replies</Link><DownloadButton size="sm" filename="waiting.csv" href="/api/reports/export/waiting">CSV</DownloadButton></Row>
      </Stack>
    </>
  );
}
