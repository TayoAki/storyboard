import { formatDay } from "@app/core";
import { getReportSend } from "@app/db";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { openReport } from "@/components/reports/context";
import { when } from "@/components/reports/format";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { SendBadge } from "@/components/reports/sends";
import { Alert, Card, CodeBlock, DescriptionList, EmptyState, LinkButton, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SentReportPage({ params }: { params: Promise<{ sendId: string }> }) {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const send = await getReportSend(context.db, context.account.id, (await params).sendId);
  if (!send) notFound();
  return (
    <>
      {(send.status === "queued" || send.status === "sending") && <AutoRefresh />}
      <ReportHead title={`${send.reportName}, ${formatDay(send.day)}`} context={context} period={false} actions={<LinkButton href={send.reportId ? `/reports/saved/${send.reportId}` : "/reports/saved"} icon="arrow-left">{send.reportId ? "The report" : "Saved reports"}</LinkButton>} />
      <Stack gap={5}>
        {(send.status === "failed" || send.status === "unknown") && <Alert tone={send.status === "failed" ? "bad" : "warn"} title={send.status === "failed" ? "This report could not be sent" : "This report may not have been sent"}>{send.note} It is not sent again by itself. You can send it from the report’s page.</Alert>}
        <Card title="Details" actions={<SendBadge status={send.status} />}>
          <DescriptionList items={[{ term: "To", detail: send.recipient }, { term: "Why", detail: send.kind === "manual" ? "You asked for it" : "Scheduled" }, { term: send.sentAt ? "Sent" : "Made", detail: when(send.sentAt ?? send.createdAt, context.state.timezone) }, ...(send.subject ? [{ term: "Subject", detail: send.subject }] : []), ...(send.note && send.status === "skipped" ? [{ term: "Why no email", detail: send.note }] : [])]} />
        </Card>
        {send.body ? <Card title="The email"><CodeBlock>{send.body}</CodeBlock></Card> : <EmptyState compact icon="clock" title={send.status === "queued" ? "Not made yet" : "No email was made"} description={send.status === "queued" ? "The app makes and sends it within moments." : undefined} />}
      </Stack>
    </>
  );
}
