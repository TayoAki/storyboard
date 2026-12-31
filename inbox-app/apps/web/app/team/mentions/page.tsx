import { getDb, listMentions } from "@app/db";
import Link from "next/link";
import { SeenAllButton } from "@/components/team/SeenButton";
import { TeamHeader } from "@/components/team/TeamHeader";
import { teamThreadHref } from "@/components/team/text";
import { Badge, Card, EmptyState, RelativeTime, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mentions · Team · Inbox app" };

export default async function MentionsPage() {
  const page = await teamPage();
  if (!page) return null;
  const mentions = await listMentions(getDb(), page.account.id, page.user.id);
  return (
    <>
      <TeamHeader eyebrow="Team" title="Mentions" description="Comments in which a colleague named you. Opening the conversation marks them as read." actions={mentions.some((mention) => !mention.seen) && <SeenAllButton />} />
      {mentions.length === 0 ? <EmptyState icon="edit" title="Nobody has mentioned you yet" /> : (
        <Stack gap={3}>
          {mentions.map((mention) => (
            <Card key={mention.commentId} title={<><Link href={`${teamThreadHref(mention.threadId)}#${mention.commentId}`}>{mention.subject || "Conversation"}</Link>{!mention.seen && <> <Badge tone="info">New</Badge></>}</>} description={<>{mention.authorName}, <RelativeTime value={mention.at} /></>}>
              <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{mention.body}</p>
            </Card>
          ))}
        </Stack>
      )}
    </>
  );
}
