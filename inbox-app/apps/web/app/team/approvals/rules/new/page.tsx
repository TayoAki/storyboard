import { getDb, listRules } from "@app/db";
import { ApprovalRuleForm } from "@/components/team/Approvals";
import { TeamHeader } from "@/components/team/TeamHeader";
import { EmptyState } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "New approval rule · Team · Inbox app" };

export default async function NewApprovalRulePage() {
  const page = await teamPage();
  if (!page) return null;
  const rules = await listRules(getDb(), page.account.id);
  return (
    <>
      <TeamHeader eyebrow="Team · Approvals" title="New approval rule" description="It also counts for what is already waiting, and for approvals from Telegram and the API." />
      {page.can("team") ? <ApprovalRuleForm rules={rules.map(({ id, name }) => ({ id, name }))} colleagues={page.workers} /> : <EmptyState icon="lock" title="Only the owner and admins decide this" />}
    </>
  );
}
