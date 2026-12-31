import { getDb, listSharedRules } from "@app/db";
import Link from "next/link";
import { RuleLocks } from "@/components/team/RuleLocks";
import { TeamHeader } from "@/components/team/TeamHeader";
import { Alert, EmptyState, LinkButton, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shared rules · Team · Inbox app" };

export default async function SharedRulesPage() {
  const page = await teamPage();
  if (!page) return null;
  const rules = await listSharedRules(getDb(), page.account.id);
  const { policy } = page.actor;
  const manage = page.can("team");
  const who = (value: "member" | "admin") => (value === "member" ? "members and admins" : "only admins");
  return (
    <>
      <TeamHeader eyebrow="Team" title="Shared rules" description="Rules work on the mailbox, so they are everyone’s. Lock the ones that must keep running." actions={<LinkButton href="/rules">All rules</LinkButton>} />
      <Stack gap={5}>
        <Alert title={`Rules can be changed by ${who(policy.rules)}`} actions={manage && <LinkButton size="sm" href="/team/settings">Change</LinkButton>}>
          <Link href="/drafting/replies">Saved replies</Link> and <Link href="/drafting/facts">facts</Link> can be changed by {who(policy.replies)}. A locked rule can only be changed by the owner and admins, and while there is one, only they can reorder rules.
        </Alert>
        {rules.length === 0 ? <EmptyState icon="filter" title="No rules yet" action={<LinkButton href="/rules/new">Make a rule</LinkButton>} /> : <RuleLocks rules={rules} canLock={manage} />}
      </Stack>
    </>
  );
}
