import { getDb, listMentions, listRoutedItems, listTeamConversations } from "@app/db";
import Link from "next/link";
import { ConversationList } from "@/components/team/ConversationList";
import { TeamHeader } from "@/components/team/TeamHeader";
import { plural, teamThreadHref } from "@/components/team/text";
import { Card, EmptyState, Grid, LinkButton, RelativeTime, Section, Stack, StatCard } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "For you · Team · Inbox app" };

/** What the team wants from the person looking: their conversations, what was said to them, what only they can approve. */
export default async function MinePage() {
  const page = await teamPage();
  if (!page) return null;
  const db = getDb();
  const [mine, mentions, waiting] = await Promise.all([
    listTeamConversations(db, page.account.id, { assignee: page.user.id, status: "active", limit: 50 }),
    listMentions(db, page.account.id, page.user.id, { unseenOnly: true, limit: 10 }),
    listRoutedItems(db, page.account.id, page.actor),
  ]);
  const yours = waiting.filter((entry) => entry.yours);
  return (
    <>
      <TeamHeader eyebrow="Team" title="For you" description={`What waits for you in ${page.account.email}.`} />
      <Stack gap={6}>
        <Grid min={180}>
          <StatCard label="Assigned to you" value={mine.total} hint={`${mine.items.filter((item) => item.status === "open").length} open, the rest waiting on them`} />
          <StatCard label="New mentions" value={mentions.length} hint={<Link href="/team/mentions">All mentions</Link>} />
          <StatCard label="You can approve" value={yours.length} hint={<Link href="/team/approvals">Approvals</Link>} />
        </Grid>
        {mentions.length > 0 && (
          <Section title="Said to you" actions={<LinkButton size="sm" href="/team/mentions">All mentions</LinkButton>}>
            <Stack gap={3}>{mentions.map((mention) => <Card key={mention.commentId} title={<Link href={`${teamThreadHref(mention.threadId)}#${mention.commentId}`}>{mention.subject || "Conversation"}</Link>} description={<>{mention.authorName}, <RelativeTime value={mention.at} /></>}><p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{mention.body}</p></Card>)}</Stack>
          </Section>
        )}
        <Section title={plural(mine.total, "conversation")}>
          {mine.total === 0 ? <EmptyState icon="check-circle" title="Nothing is assigned to you" action={<LinkButton href="/team/conversations?who=none">See what nobody has</LinkButton>} /> : <ConversationList items={mine.items} colleagues={page.workers} canAct={page.can("act")} showAssignee={false} />}
        </Section>
      </Stack>
    </>
  );
}
