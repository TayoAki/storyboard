import { PaidNote } from "@/components/billing/PaidNote";
import { TransferForm } from "@/components/team/Forms";
import { TeamHeader } from "@/components/team/TeamHeader";
import { Alert, Card, EmptyState, LinkButton, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Hand over ownership · Team · Inbox app" };

export default async function TransferPage() {
  const page = await teamPage();
  if (!page) return null;
  const people = page.workers.filter((person) => person.id !== page.user.id);
  return (
    <>
      <TeamHeader eyebrow="Team" title="Hand over ownership" description="A mailbox has exactly one owner." />
      {!page.can("owner") ? <EmptyState icon="lock" title="Only the owner can do this" /> : people.length === 0 ? (
        <EmptyState icon="users" title="Nobody to hand it to" description="The new owner has to be in the team already, as an admin or a member." action={<LinkButton href="/team/invitations/new">Invite someone</LinkButton>} />
      ) : (
        <Stack gap={5}>
          <Alert tone="warn" title="You cannot take this back yourself">The new owner can remove you, delete the mailbox’s data and remove the mailbox from the app. You stay in the team as an admin.</Alert>
          <PaidNote userId={page.user.id} mailboxId={page.account.id} when="hand_over" />
          <Card><TransferForm mailbox={page.account.email} people={people} /></Card>
        </Stack>
      )}
    </>
  );
}
