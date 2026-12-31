import { formatBytes } from "@app/core";
import { attachmentReport, countRange } from "@app/db";
import Link from "next/link";
import { openReport, type Search } from "@/components/reports/context";
import { count, personHref, plural } from "@/components/reports/format";
import { Bar, Basis, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Card, EmptyState, Grid, SimpleTable, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";
const KIND: Record<string, string> = { pdf: "PDF", document: "Documents", spreadsheet: "Spreadsheets", presentation: "Presentations", image: "Images", archive: "Archives", calendar: "Calendar files", audio: "Audio", video: "Video", other: "Other files" };

export default async function AttachmentsPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, state, range, period } = context;
  const [report, counted] = await Promise.all([attachmentReport(db, range), countRange(db, range)]);
  const mostFiles = Math.max(1, ...report.kinds.map((kind) => kind.files));
  const mostBytes = Math.max(1, ...report.senders.map((sender) => sender.bytes));
  const foot = <Basis range={range} count={counted} state={state} define="coverage" csv={`attachments?period=${period}`} note={report.unknown > 0 ? `For ${plural(report.unknown, "email")} the mail service did not say whether there were files; they are not included.` : "Sizes are as the mail service gives them."} />;
  return (
    <>
      <ReportHead title="Attachments" description="Files in the mail you received and sent. Their names and contents are not kept." context={context} path="/reports/attachments" />
      {!range.covered ? <NothingRead /> : (
        <Stack gap={6}>
          <Grid min={210}>
            <StatCard label="Files received" value={count(report.received.files)} hint={`in ${plural(report.received.emails, "email")}, ${formatBytes(report.received.bytes)}`} />
            <StatCard label="Files sent" value={count(report.sent.files)} hint={`in ${plural(report.sent.emails, "email")}, ${formatBytes(report.sent.bytes)}`} />
          </Grid>
          <Card title="By kind" description="Received and sent together." footer={foot}>
            <SimpleTable caption="Files by kind" empty={<EmptyState compact icon="upload" title="No files in this period" />} columns={[{ header: "Kind" }, { header: "Files", align: "right" }, { header: "Size", align: "right" }]} rows={report.kinds.map((kind) => ({ key: kind.kind, cells: [KIND[kind.kind] ?? kind.kind, <Bar key="b" value={kind.files} max={mostFiles} />, formatBytes(kind.bytes)] }))} />
          </Card>
          <Card title="Who sends the most, by size" footer={foot}>
            <SimpleTable caption="Senders by size of files" empty={<EmptyState compact icon="users" title="Nobody sent files in this period" />} columns={[{ header: "Sender" }, { header: "Files", align: "right" }, { header: "Size", align: "right" }]} rows={report.senders.map((sender) => ({ key: sender.email, cells: [<Link key="s" href={`${personHref(sender.email)}?period=${period}`} style={{ overflowWrap: "anywhere" }}>{sender.name ?? sender.email}</Link>, count(sender.files), <Bar key="b" value={sender.bytes} max={mostBytes}>{formatBytes(sender.bytes)}</Bar>] }))} />
          </Card>
        </Stack>
      )}
    </>
  );
}
