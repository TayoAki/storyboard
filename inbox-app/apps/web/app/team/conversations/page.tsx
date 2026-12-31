import { CONVERSATION_STATUSES, getDb, listTeamConversations, memberName, type ConversationFilter } from "@app/db";
import { ConversationList } from "@/components/team/ConversationList";
import { TeamHeader } from "@/components/team/TeamHeader";
import { plural, STATUS_OPTIONS } from "@/components/team/text";
import { Button, FilterBar, LinkButton, Pagination, Select, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Conversations · Team · Inbox app" };
const PAGE = 50;

export default async function TeamConversationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await teamPage();
  if (!page) return null;
  const query = await searchParams;
  const one = (name: string) => (typeof query[name] === "string" ? (query[name] as string) : "");
  const status = ([...CONVERSATION_STATUSES, "active", "all"] as string[]).includes(one("status")) ? one("status") : "active";
  const who = one("who");
  const number = Math.max(1, Number.parseInt(one("page"), 10) || 1);
  const filter: ConversationFilter = { status: status === "all" ? undefined : (status as ConversationFilter["status"]), assignee: who || undefined, limit: PAGE, offset: (number - 1) * PAGE };
  const { items, total } = await listTeamConversations(getDb(), page.account.id, filter);
  return (
    <>
      <TeamHeader eyebrow="Team" title="Conversations" description="Everything the team is working on. Assigning, commenting and statuses stay inside the app; the mailbox does not change." actions={<LinkButton href="/mail" icon="mail">Open mail</LinkButton>} />
      <Stack gap={4}>
        <form>
          <FilterBar>
            <div style={{ width: 210, maxWidth: "100%" }}><Select name="status" aria-label="Status" defaultValue={status} options={[{ value: "active", label: "Not done" }, ...STATUS_OPTIONS, { value: "all", label: "Any status" }]} /></div>
            <div style={{ width: 210, maxWidth: "100%" }}><Select name="who" aria-label="Assigned to" defaultValue={who} options={[{ value: "", label: "Assigned to anyone" }, { value: "none", label: "Assigned to nobody" }, ...page.members.map((person) => ({ value: person.id, label: person.id === page.user.id ? `${memberName(person)} (you)` : memberName(person) }))]} /></div>
            <Button type="submit">Show</Button>
          </FilterBar>
        </form>
        <ConversationList items={items} colleagues={page.workers} canAct={page.can("act")} />
        {total > PAGE && <Pagination page={number} pageCount={Math.ceil(total / PAGE)} hrefFor={(to) => `/team/conversations?${new URLSearchParams({ status, who, page: String(to) })}`} summary={plural(total, "conversation")} />}
      </Stack>
    </>
  );
}
