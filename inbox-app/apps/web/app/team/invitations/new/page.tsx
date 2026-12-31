import { INVITE_DAYS } from "@app/db";
import { InviteForm } from "@/components/team/Invite";
import { TeamHeader } from "@/components/team/TeamHeader";
import { EmptyState } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invite someone · Team · Inbox app" };

export default async function NewInvitationPage() {
  const page = await teamPage();
  if (!page) return null;
  return (
    <>
      <TeamHeader eyebrow="Team" title="Invite someone" description={<>They will be able to see all mail in <strong>{page.account.email}</strong>, whatever their role.</>} />
      {page.can("team") ? <InviteForm days={INVITE_DAYS} /> : <EmptyState icon="lock" title="Only the owner and admins invite people" />}
    </>
  );
}
