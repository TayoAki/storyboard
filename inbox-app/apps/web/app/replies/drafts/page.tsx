import { getDb, getDraftCleanup, KEEP_DAYS, listAiDrafts } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { DraftCleanup } from "@/components/replies/DraftCleanup";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function OldDraftsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [settings, drafts] = await Promise.all([getDraftCleanup(db, account.id), listAiDrafts(db, account.id)]);
  return (
    <>
      <AutoRefresh seconds={4} />
      <PageHeader eyebrow="Replies" title="Old AI drafts" description="Clear out replies this app drafted that you never sent. Drafts you wrote or changed are never touched." actions={<HelpLink article="reply-drafts" />} />
      <DraftCleanup settings={settings} drafts={drafts} keepDays={KEEP_DAYS} />
    </>
  );
}
