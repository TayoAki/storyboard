import type { ReportSchedule } from "@app/core";
import type { ReportSend } from "@app/db";
import Link from "next/link";
import { Badge, SimpleTable } from "@/components/ui";
import { when } from "./format";

const STATUS = {
  queued: ["Waiting", "info"], sending: ["Sending", "info"], sent: ["Sent", "good"], skipped: ["Not sent", "neutral"], failed: ["Failed", "bad"], unknown: ["Not confirmed", "warn"],
} as const;
export const SendBadge = ({ status }: { status: ReportSend["status"] }) => <Badge tone={STATUS[status][1]}>{STATUS[status][0]}</Badge>;
export const isPending = (sends: ReportSend[]) => sends.some((send) => send.status === "queued" || send.status === "sending");

const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
export const scheduleText = (schedule: ReportSchedule) =>
  schedule.every === "off" ? "Only when you ask" : schedule.every === "week" ? `${WEEKDAYS[schedule.weekday]} at ${schedule.time}` : `Day ${schedule.monthDay} of every month at ${schedule.time}`;

export function SendList({ sends, timezone, named }: { sends: ReportSend[]; timezone: string; named?: boolean }) {
  return (
    <SimpleTable caption="Reports sent" columns={[{ header: "When" }, ...(named ? [{ header: "Report" }] : []), { header: "Why" }, { header: "Result" }]}
      rows={sends.map((send) => ({ key: send.id, cells: [<Link key="w" href={`/reports/saved/sent/${send.id}`}>{when(send.sentAt ?? send.createdAt, timezone)}</Link>, ...(named ? [send.reportName] : []), send.kind === "manual" ? "You asked" : "Scheduled", <SendBadge key="s" status={send.status} />] }))} />
  );
}
