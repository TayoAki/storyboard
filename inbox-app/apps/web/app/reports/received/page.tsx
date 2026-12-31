import { openReport, type Search } from "@/components/reports/context";
import { NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { ReplyView } from "@/components/reports/ReplyView";
import { LinkButton } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function ReceivedPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  return (
    <>
      <ReportHead title="Others’ response time" description="How long you wait for other people’s answers. Always by the clock, because the app does not know when they work." context={context} path="/reports/received" actions={<LinkButton href={`/reports/replies?period=${context.period}`} iconEnd="arrow-right">Your response time</LinkButton>} />
      {context.range.covered ? <ReplyView context={context} side="them" /> : <NothingRead />}
    </>
  );
}
