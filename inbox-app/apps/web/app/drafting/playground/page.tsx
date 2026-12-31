import { profileHasContent } from "@app/core";
import { getDb, getWritingProfile, listFacts, listRules, listSavedReplies } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { DraftingNav } from "@/components/drafting/DraftingNav";
import { Playground, type GuidanceOption } from "@/components/drafting/Playground";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function PlaygroundPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const profile = await getWritingProfile(db, account.id);
  const hasLibrary = (await listSavedReplies(db, account.id)).length + (await listFacts(db, account.id)).length > 0;
  // The guidance a rule gives its reply draft: the same text the real draft would get.
  const guidance: GuidanceOption[] = (await listRules(db, account.id)).flatMap((rule) =>
    rule.actions
      .filter((action) => action.type === "draft_reply" && action.params?.guidance?.trim())
      .map((action, index) => ({ id: `${rule.id}:${index}`, label: `Rule: ${rule.name}`, guidance: action.params!.guidance!.trim() })),
  );

  return (
    <>
      <PageHeader title="Try a draft" description="Paste an email and see the reply the app would draft with your profile, next to the one it would write without it." actions={<HelpLink article="reply-drafts" />} />
      <DraftingNav current="playground" />
      <Playground guidance={guidance} profileOn={profile.enabled} hasProfile={profileHasContent(profile) || hasLibrary} />
    </>
  );
}
