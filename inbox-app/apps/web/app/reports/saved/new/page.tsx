import { openReport } from "@/components/reports/context";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { SavedReportForm } from "@/components/reports/SavedReportForm";

export const dynamic = "force-dynamic";

export default async function NewReportPage() {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  return (
    <>
      <ReportHead title="New report" context={context} period={false} />
      <SavedReportForm address={context.account.email} timezone={context.state.timezone} />
    </>
  );
}
