import { contactReport } from "@app/db";
import { notFound } from "next/navigation";
import { ContactView } from "@/components/reports/ContactView";
import { openReport, type Search } from "@/components/reports/context";
import { companyHref, fromPath } from "@/components/reports/format";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { LinkButton } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function CompanyPage({ params, searchParams }: { params: Promise<{ domain: string }>; searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const report = await contactReport(context.db, context.range, context.state, "domain", fromPath((await params).domain));
  if (!report) notFound();
  return (
    <>
      <ReportHead title={report.value} description="Everyone who writes from this domain, together. Its newsletters are included in what you received." context={context} path={companyHref(report.value)} actions={<LinkButton href={`/reports/companies?period=${context.period}`} icon="arrow-left">All companies</LinkButton>} />
      <ContactView context={context} report={report} />
    </>
  );
}
