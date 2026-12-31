import { getDb, getTeamConversation, listComments, listTeamEvents, mailReaderFor } from "@app/db";
import type { ThreadDetail } from "@app/mail";
import { notFound } from "next/navigation";
import { MessageBody } from "@/components/mail/MessageBody";
import { COMPOSE, threadHref } from "@/components/mail/types";
import { Comments } from "@/components/team/Comments";
import { ConversationPanel } from "@/components/team/ConversationPanel";
import { EventList } from "@/components/team/EventList";
import { ReplyingWarning } from "@/components/team/Presence";
import { TeamHeader } from "@/components/team/TeamHeader";
import { teamThreadHref } from "@/components/team/text";
import { Alert, Card, Collapsible, DateTime, Grid, LinkButton, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Conversation · Team · Inbox app" };

/** The team's side of one conversation: the mail to read, who has it, and what was said about it internally. */
export default async function TeamConversationPage({ params }: { params: Promise<{ threadId: string }> }) {
  const page = await teamPage();
  if (!page) return null;
  const raw = (await params).threadId;
  let threadId = raw;
  try { threadId = decodeURIComponent(raw); } catch { /* a malformed one is simply not found */ }
  const db = getDb();
  const [conversation, comments, log] = await Promise.all([getTeamConversation(db, page.account.id, threadId), listComments(db, page.account.id, threadId), listTeamEvents(db, page.account.id, { threadId, limit: 30 })]);
  let thread: ThreadDetail | null = null;
  try { thread = await mailReaderFor(db, page.account).getThread(threadId); } catch { /* gone from the mailbox, or not readable now */ }
  if (!thread && !conversation) notFound();
  const last = thread?.messages.filter((message) => !message.isOutbound).at(-1);
  return (
    <>
      <TeamHeader eyebrow="Team conversation" title={thread?.subject || conversation?.subject || "(no subject)"} actions={thread && <><LinkButton href={threadHref(threadId)} icon="mail">Open in mail</LinkButton>{last && page.can("act") && <LinkButton href={COMPOSE.reply(last.id, teamThreadHref(threadId))} variant="primary" icon="reply">Reply</LinkButton>}</>} />
      <Stack gap={4}>
        {thread && page.members.length > 1 && page.can("act") && <ReplyingWarning threadId={threadId} doing="reading" />}
        <Grid min={320} style={{ alignItems: "start" }}>
          <Stack gap={4}>
            {!thread && <Alert tone="warn" title="The mail cannot be shown">It is no longer in the mailbox, or the mailbox cannot be read right now.</Alert>}
            {thread?.messages.map((message, index) => (
              <Card key={message.id}>
                <Collapsible defaultOpen={index === thread.messages.length - 1} title={<span style={{ overflowWrap: "anywhere" }}>{message.isOutbound ? `${page.account.email} (sent)` : message.from.name ?? message.from.email}</span>} meta={<DateTime value={message.receivedAt} />}>
                  <MessageBody body={message.bodyText} />
                </Collapsible>
              </Card>
            ))}
          </Stack>
          <Stack gap={4}>
            <ConversationPanel threadId={threadId} conversation={conversation} colleagues={page.workers} meId={page.user.id} canAct={page.can("act") && thread !== null} />
            <Comments threadId={threadId} comments={comments} colleagues={page.members.map((person) => ({ id: person.id, name: person.name ?? person.email }))} me={{ id: page.user.id, canAct: page.can("act") && thread !== null, admin: page.can("team") }} />
            {log.events.length > 0 && <Card title="History"><EventList events={log.events} linkThreads={false} /></Card>}
          </Stack>
        </Grid>
      </Stack>
    </>
  );
}
