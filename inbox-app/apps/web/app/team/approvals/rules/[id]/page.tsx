import { getApprovalRule, getDb, listRules } from "@app/db";
import { notFound } from "next/navigation";
import { ApprovalRuleForm } from "@/components/team/Approvals";
import { TeamHeader } from "@/components/team/TeamHeader";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Approval rule · Team · Inbox app" };

export default async function EditApprovalRulePage({ params }: { params: Promise<{ id: string }> }) {
  const page = await teamPage();
  if (!page) return null;
  const db = getDb();
  const rule = page.can("team") ? await getApprovalRule(db, page.account.id, (await params).id) : null;
  if (!rule) notFound();
  const rules = await listRules(db, page.account.id);
  // Someone who can no longer approve is not offered again: the form then starts from the role that decides instead.
  const existing = rule.approverActive ? rule : { ...rule, approverId: null };
  return (
    <>
      <TeamHeader eyebrow="Team · Approvals" title="Edit approval rule" description="A change counts for what is already waiting too." />
      <ApprovalRuleForm existing={existing} rules={rules.map(({ id, name }) => ({ id, name }))} colleagues={page.workers} />
    </>
  );
}
