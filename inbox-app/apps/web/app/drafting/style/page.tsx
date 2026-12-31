import { getDb, getOpenStyleRun, getWritingProfile } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { DraftingNav } from "@/components/drafting/DraftingNav";
import { StyleLearner } from "@/components/drafting/StyleLearner";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function LearnStylePage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const profile = await getWritingProfile(db, account.id);
  const run = await getOpenStyleRun(db, account.id);

  return (
    <>
      <PageHeader title="Learn my style" description="Let the app read a few emails you sent and describe how you write. You see and edit the description before any draft uses it." actions={<HelpLink article="learn-my-style" />} />
      <DraftingNav current="style" />
      <StyleLearner
        mailbox={account.email}
        current={profile.learnedStyle}
        openRun={run ? { id: run.id, status: run.status, description: run.description, emailsRead: run.emailsRead, charsSent: run.charsSent, error: run.error } : null}
      />
    </>
  );
}
