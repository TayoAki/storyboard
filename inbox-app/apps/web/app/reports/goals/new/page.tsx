import { openReport } from "@/components/reports/context";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { GoalForm } from "@/components/reports/GoalForm";
import { Card } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function NewGoalPage() {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  return (
    <>
      <ReportHead title="New goal" description="Past weeks are judged as well, so you see at once how you have been doing." context={context} period={false} />
      <Card><GoalForm /></Card>
    </>
  );
}
