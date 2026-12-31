import { getDb, leavingWork } from "@app/db";
import { PaidNote } from "@/components/billing/PaidNote";
import { LeaveButton } from "@/components/team/Forms";
import { LeavingList } from "@/components/team/MemberActions";
import { TeamHeader } from "@/components/team/TeamHeader";
import { plural } from "@/components/team/text";
import { Card, EmptyState, LinkButton, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave · Team · Inbox app" };

export default async function LeavePage() {
  const page = await teamPage();
  if (!page) return null;
  if (page.actor.role === "owner") {
    return <><TeamHeader eyebrow="Team" title="Leave this team" /><EmptyState icon="key" title="You own this mailbox" description="Hand it over first. To take the mailbox out of the app instead, use the Mailboxes screen." action={<LinkButton href="/team/transfer">Hand over ownership</LinkButton>} /></>;
  }
  const work = await leavingWork(getDb(), page.account.id, page.user.id);
  return (
    <>
      <TeamHeader eyebrow="Team" title="Leave this team" description={<>You will no longer see <strong>{page.account.email}</strong>. Your account and other mailboxes stay.</>} />
      <Card title="What happens to what you have in progress">
        <Stack gap={4}>
          <LeavingList work={work} />
          {work.conversations > 0 && <p style={{ margin: 0 }}>Your {plural(work.conversations, "open conversation")} will be assigned to nobody. Your comments stay.</p>}
          <PaidNote userId={page.user.id} mailboxId={page.account.id} when="leave" />
          <LeaveButton mailbox={page.account.email} />
        </Stack>
      </Card>
    </>
  );
}
