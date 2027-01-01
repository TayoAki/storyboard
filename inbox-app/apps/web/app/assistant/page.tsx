import { getDb, getThread, listMessages, listThreads } from "@app/db";
import { redirect } from "next/navigation";
import { ChatHome } from "@/components/assistant/ChatHome";
import { ChatPlace } from "@/components/companion/chat-slot";
import { currentAccount, currentSession } from "@/lib/account";
import { companionReady } from "@/lib/companion/ready";
import { firstName } from "@/lib/first-name";

export const dynamic = "force-dynamic";
export const metadata = { title: "Chat · Inbox app" };

export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ thread?: string; draft?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  // A rule asked for in the panel beside the screens continues where rules are made.
  if (query.draft) redirect(`/rules/new?draft=${encodeURIComponent(query.draft)}`);
  const session = await currentSession();
  // The assistant itself is laid over this place (CompanionLauncher), so a conversation goes on when it opens another screen.
  if (!query.thread && companionReady() && session?.mailbox?.role !== "viewer") return <ChatPlace />;
  // A conversation from before there were chats, or a server without the assistant.
  const db = getDb();
  const [threads, thread] = await Promise.all([listThreads(db, account.id), query.thread ? getThread(db, account.id, query.thread) : null]);
  return <ChatHome key={thread?.id ?? "new"} name={firstName(session?.user)} threads={threads} initialThreadId={thread?.id ?? null} initialMessages={thread ? await listMessages(db, thread.id) : []} />;
}
