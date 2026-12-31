import { getDb, getWritingProfile, listFacts, listSavedReplies } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { DraftingNav } from "@/components/drafting/DraftingNav";
import { ProfileForm } from "@/components/drafting/ProfileForm";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function DraftingPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const { updatedAt: _updatedAt, learnedStyle: _learnedStyle, ...profile } = await getWritingProfile(db, account.id);
  const replies = await listSavedReplies(db, account.id);
  const facts = await listFacts(db, account.id);

  return (
    <>
      <PageHeader
        title="Drafting"
        description="Make reply drafts sound like you and know your facts. Drafts stay drafts: the app never sends one for you."
        actions={<><HelpLink article="reply-drafts" /><LinkButton href="/drafting/playground" icon="zap">Try a draft</LinkButton></>}
      />
      <DraftingNav current="profile" counts={{ replies: replies.length, facts: facts.length }} />
      <ProfileForm initial={profile} />
    </>
  );
}
