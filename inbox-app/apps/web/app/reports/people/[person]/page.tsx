import { contactReport } from "@app/db";
import { notFound } from "next/navigation";
import { ContactView } from "@/components/reports/ContactView";
import { openReport, type Search } from "@/components/reports/context";
import { fromPath, personHref } from "@/components/reports/format";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { LinkButton } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function PersonPage({ params, searchParams }: { params: Promise<{ person: string }>; searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const report = await contactReport(context.db, context.range, context.state, "person", fromPath((await params).person));
  if (!report) notFound();
  return (
    <>
      <ReportHead title={report.name ?? report.value} description={report.name ? report.value : undefined} context={context} path={personHref(report.value)} actions={<LinkButton href={`/reports/people?period=${context.period}`} icon="arrow-left">All people</LinkButton>} />
      <ContactView context={context} report={report} />
    </>
  );
}
