import { getDb, getThread, listMessages, listThreads } from "@app/db";
import { redirect } from "next/navigation";
import { ChatHome } from "@/components/assistant/ChatHome";
import { currentAccount, currentSession } from "@/lib/account";
import { firstName } from "@/lib/first-name";

export const dynamic = "force-dynamic";
export const metadata = { title: "Chat · Inbox app" };

export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ thread?: string; draft?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  // A rule asked for in the panel beside the screens continues where rules are made.
  if (query.draft) redirect(`/rules/new?draft=${encodeURIComponent(query.draft)}`);
  const db = getDb();
  const [threads, thread, session] = await Promise.all([listThreads(db, account.id), query.thread ? getThread(db, account.id, query.thread) : null, currentSession()]);
  return <ChatHome key={thread?.id ?? "new"} name={firstName(session?.user)} threads={threads} initialThreadId={thread?.id ?? null} initialMessages={thread ? await listMessages(db, thread.id) : []} />;
}
