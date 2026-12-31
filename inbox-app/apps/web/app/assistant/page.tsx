import { getDb, getThread, listMessages, listThreads } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AssistantTabs } from "@/components/assistant/AssistantTabs";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ tab?: string; thread?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  const db = getDb();
  const threads = await listThreads(db, account.id);
  const thread = query.thread ? await getThread(db, account.id, query.thread) : null;
  const messages = thread ? await listMessages(db, thread.id) : [];

  return (
    <>
      <PageHeader
        title="Assistant"
        description="Describe a rule in plain English, or ask what happened to an email. The assistant only suggests: nothing changes until you confirm it."
        actions={<><HelpLink article="describe-a-rule" /><LinkButton href="/rules" icon="filter">Rules</LinkButton></>}
      />
      <AssistantTabs initialTab={query.tab === "chat" || thread ? "chat" : "describe"} threads={threads} initialThreadId={thread?.id ?? null} initialMessages={messages} />
    </>
  );
}
