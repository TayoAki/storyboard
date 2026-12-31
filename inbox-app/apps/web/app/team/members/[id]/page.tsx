import { grantableRoles, mayManage, ROLE_WORDS } from "@app/core";
import { getDb, leavingWork, listTeamConversations, listTeamEvents, memberName } from "@app/db";
import { notFound } from "next/navigation";
import { ConversationList } from "@/components/team/ConversationList";
import { EventList } from "@/components/team/EventList";
import { RemoveMember, RoleForm } from "@/components/team/MemberActions";
import { TeamHeader } from "@/components/team/TeamHeader";
import { ROLE_TONE } from "@/components/team/text";
import { Badge, Card, DateTime, DescriptionList, LinkButton, Section, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Person · Team · Inbox app" };

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await teamPage();
  if (!page) return null;
  const id = decodeURIComponent((await params).id);
  const person = page.members.find((member) => member.id === id);
  if (!person) notFound();
  const db = getDb();
  const [open, log, work] = await Promise.all([
    listTeamConversations(db, page.account.id, { assignee: id, status: "active", limit: 20 }),
    listTeamEvents(db, page.account.id, { personId: id, limit: 15 }),
    leavingWork(db, page.account.id, id),
  ]);
  const name = memberName(person);
  const others = page.workers.filter((worker) => worker.id !== id);
  const manage = mayManage(page.actor, person.role) && grantableRoles(page.actor.role).length > 0;
  const self = id === page.user.id;
  return (
    <>
      <TeamHeader eyebrow="Team" title={name} description={<Badge tone={ROLE_TONE[person.role]}>{ROLE_WORDS[person.role].label}</Badge>}
        actions={page.can("team") && open.total > 0 && others.length > 0 && <LinkButton href={`/team/members/${encodeURIComponent(id)}/handover`} icon="arrow-right">Hand over their work</LinkButton>} />
      <Stack gap={6}>
        <Card><DescriptionList items={[
          { term: "Address", detail: <span style={{ overflowWrap: "anywhere" }}>{person.email}</span> },
          { term: "In the team since", detail: <DateTime value={person.joinedAt} dateOnly /> },
          { term: "Last here", detail: person.lastSeenAt ? <DateTime value={person.lastSeenAt} /> : "Not lately" },
          { term: "May", detail: ROLE_WORDS[person.role].about },
        ]} /></Card>
        <Section title={self ? "Your open conversations" : "Their open conversations"}><ConversationList items={open.items} colleagues={page.workers} canAct={page.can("act")} showAssignee={false} /></Section>
        {manage && !self && <Card title="Role" description="A change counts from their next click, in every place: the app, their API keys and Telegram."><RoleForm key={person.role} userId={id} name={name} role={person.role} /></Card>}
        {log.events.length > 0 && <Section title="Lately"><Card><EventList events={log.events} /></Card></Section>}
        {manage && !self && <Card title="Remove" tone="bad"><RemoveMember userId={id} name={name} work={work} colleagues={others} /></Card>}
      </Stack>
    </>
  );
}
