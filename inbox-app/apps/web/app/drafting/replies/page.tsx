import { getDb, getWritingProfile, listSavedReplies } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { DraftingNav } from "@/components/drafting/DraftingNav";
import { RepliesManager } from "@/components/drafting/RepliesManager";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function SavedRepliesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const replies = await listSavedReplies(db, account.id, { archived: "include" });
  const profile = await getWritingProfile(db, account.id);

  return (
    <>
      <PageHeader title="Saved replies" description="Answers you write often. When an email is about the same thing, the draft starts from your words. The order here breaks ties: the higher reply wins." actions={<HelpLink article="facts-and-saved-replies" />} />
      <DraftingNav current="replies" />
      <RepliesManager
        me={{ name: profile.yourName, company: profile.company }}
        replies={replies.map((reply) => ({
          id: reply.id, title: reply.title, body: reply.body, tags: reply.tags, useWhen: reply.useWhen, archived: reply.archivedAt !== null,
          draftUses: reply.draftUses, manualUses: reply.manualUses, lastUsedAt: reply.lastUsedAt,
        }))}
      />
    </>
  );
}
