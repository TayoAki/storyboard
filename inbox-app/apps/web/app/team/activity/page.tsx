import { getDb, listTeamEvents, memberName, TEAM_EVENT_GROUPS, type TeamEventGroup } from "@app/db";
import { EventList } from "@/components/team/EventList";
import { TeamHeader } from "@/components/team/TeamHeader";
import { Button, Card, EmptyState, FilterBar, LinkButton, Row, Select, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team activity · Inbox app" };
const GROUP: Record<TeamEventGroup, string> = { people: "People and roles", conversations: "Conversations", approvals: "Approvals", settings: "Settings and rules" };

export default async function TeamActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await teamPage();
  if (!page) return null;
  const query = await searchParams;
  const one = (name: string) => (typeof query[name] === "string" ? (query[name] as string) : "");
  const group = one("about") in TEAM_EVENT_GROUPS ? (one("about") as TeamEventGroup) : undefined;
  const { events, next } = await listTeamEvents(getDb(), page.account.id, { group, personId: one("who") || undefined, before: one("before") || null });
  return (
    <>
      <TeamHeader eyebrow="Team" title="Activity" description="Who did what. It never repeats what a comment or an email says." />
      <Stack gap={4}>
        <form>
          <FilterBar>
            <div style={{ width: 210, maxWidth: "100%" }}><Select name="about" aria-label="About" defaultValue={group ?? ""} options={[{ value: "", label: "Everything" }, ...Object.entries(GROUP).map(([value, label]) => ({ value, label }))]} /></div>
            <div style={{ width: 210, maxWidth: "100%" }}><Select name="who" aria-label="Person" defaultValue={one("who")} options={[{ value: "", label: "Everyone" }, ...page.members.map((person) => ({ value: person.id, label: memberName(person) }))]} /></div>
            <Button type="submit">Show</Button>
          </FilterBar>
        </form>
        {events.length === 0 ? <EmptyState icon="activity" title="Nothing to show" /> : <Card><EventList events={events} /></Card>}
        <Row>{next && <LinkButton href={`/team/activity?${new URLSearchParams({ about: group ?? "", who: one("who"), before: next })}`}>Earlier</LinkButton>}</Row>
      </Stack>
    </>
  );
}
