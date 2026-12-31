import { getDb, listTeamConversations, memberName } from "@app/db";
import { notFound } from "next/navigation";
import { ConversationList } from "@/components/team/ConversationList";
import { HandoverForm } from "@/components/team/MemberActions";
import { TeamHeader } from "@/components/team/TeamHeader";
import { Card, Section, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Hand over work · Team · Inbox app" };

/** Move everything one person has open to someone else, for a holiday or before they go. */
export default async function HandoverPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await teamPage();
  if (!page) return null;
  const id = decodeURIComponent((await params).id);
  const person = page.members.find((member) => member.id === id);
  if (!person || !page.can("team")) notFound();
  const open = await listTeamConversations(getDb(), page.account.id, { assignee: id, status: "active", limit: 50 });
  return (
    <>
      <TeamHeader eyebrow="Team" title={`Hand over ${memberName(person)}’s work`} description="Their role and access stay as they are. To move only some, choose them on the Conversations screen." />
      <Stack gap={6}>
        <Card><HandoverForm userId={id} name={memberName(person)} count={open.total} colleagues={page.workers.filter((worker) => worker.id !== id)} /></Card>
        <Section title="What moves"><ConversationList items={open.items} colleagues={[]} canAct={false} showAssignee={false} /></Section>
      </Stack>
    </>
  );
}
