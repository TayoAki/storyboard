import { getSavedReport } from "@app/db";
import { notFound } from "next/navigation";
import { openReport } from "@/components/reports/context";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { SavedReportForm } from "@/components/reports/SavedReportForm";

export const dynamic = "force-dynamic";

export default async function EditReportPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const saved = await getSavedReport(context.db, context.account.id, (await params).id);
  if (!saved) notFound();
  return (
    <>
      <ReportHead title={`Edit “${saved.name}”`} context={context} period={false} />
      <SavedReportForm report={saved} id={saved.id} address={context.account.email} timezone={context.state.timezone} />
    </>
  );
}
