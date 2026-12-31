import Link from "next/link";
import { openReport, type Search } from "@/components/reports/context";
import { NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { ReplyView } from "@/components/reports/ReplyView";
import { LinkButton } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function RepliesPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  return (
    <>
      <ReportHead title="Your response time" description={<>How long people wait for your answer, {context.state.useWorkingHours ? "in your working hours" : "by the clock"}. <Link href="/reports/settings">Change</Link></>} context={context} path="/reports/replies" actions={<LinkButton href={`/reports/received?period=${context.period}`} iconEnd="arrow-right">Others’ response time</LinkButton>} />
      {context.range.covered ? <ReplyView context={context} side="you" /> : <NothingRead />}
    </>
  );
}
