import { PROFILE_LIMITS } from "@app/core";
import { getDb, getWritingProfile } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AssistantSettings } from "@/components/rules/AssistantSettings";
import { RulesNav } from "@/components/rules/RulesNav";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Assistant settings · Inbox app" };

/** How the assistant writes, what it knows and how far it may go, in one place. */
export default async function AssistantSettingsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const { enabled, about, signature } = await getWritingProfile(getDb(), account.id);
  return (
    <>
      <PageHeader title="Assistant settings" actions={<><HelpLink article="reply-drafts" /><LinkButton href="/assistant" icon="chat">Chat</LinkButton></>} />
      <RulesNav current="/rules/settings" />
      <AssistantSettings initial={{ enabled, about, signature }} limits={{ about: PROFILE_LIMITS.about, signature: PROFILE_LIMITS.signature }} />
    </>
  );
}
