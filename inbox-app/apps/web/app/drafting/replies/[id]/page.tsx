import { getDb, getSavedReply, getWritingProfile, listDraftContexts } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DraftingNav } from "@/components/drafting/DraftingNav";
import { ReplyActions } from "@/components/drafting/ReplyActions";
import { ReplyForm } from "@/components/drafting/ReplyEditor";
import { Alert, Card, DateTime, Grid, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** One saved reply: edit it, and see which drafts were given it. */
export default async function SavedReplyPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const reply = await getSavedReply(db, account.id, (await params).id);
  if (!reply) notFound();
  const profile = await getWritingProfile(db, account.id);
  const uses = await listDraftContexts(db, account.id, { itemId: reply.id, limit: 5 });
  const archived = reply.archivedAt !== null;

  return (
    <>
      <PageHeader title={reply.title} description="A saved reply. Drafts start from it when an email is about the same thing." actions={<ReplyActions reply={{ id: reply.id, title: reply.title, archived }} />} />
      <DraftingNav current="replies" />
      <Stack gap={5}>
        {archived && <Alert tone="warn" title="This reply is archived">Drafts do not use it and it is not offered when you write an email. Bring it back to use it again.</Alert>}
        <Grid min={320} gap={5}>
          <ReplyForm
            key={reply.id}
            me={{ name: profile.yourName, company: profile.company }}
            reply={{ id: reply.id, title: reply.title, body: reply.body, tags: reply.tags, useWhen: reply.useWhen, archived, draftUses: reply.draftUses, manualUses: reply.manualUses, lastUsedAt: reply.lastUsedAt }}
          />
          <div><Card title="Where it was used" description={`Given to ${reply.draftUses} ${reply.draftUses === 1 ? "draft" : "drafts"}${reply.manualUses > 0 ? `, inserted by hand ${reply.manualUses} ${reply.manualUses === 1 ? "time" : "times"}` : ""}.`}>
            {uses.length === 0 ? (
              <p className="ui-muted" style={{ margin: 0 }}>No draft has been given this reply yet.</p>
            ) : (
              <Stack gap={3}>
                <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {uses.map((use) => (
                    <li key={use.id} style={{ overflowWrap: "anywhere" }}>
                      <Link href={`/activity/${use.decisionId}`}>{use.subject || "(no subject)"}</Link>
                      <div className="ui-muted">from {use.fromEmail} · <DateTime value={use.createdAt} /></div>
                    </li>
                  ))}
                </Stack>
                <div><LinkButton size="sm" href={`/drafting/history?item=${reply.id}`}>All drafts that used it</LinkButton></div>
              </Stack>
            )}
          </Card></div>
        </Grid>
      </Stack>
    </>
  );
}
