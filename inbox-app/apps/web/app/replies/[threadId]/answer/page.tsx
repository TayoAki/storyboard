import { findReplyThread, getDb, getMailThread } from "@app/db";
import { notFound, redirect } from "next/navigation";
import { decodeId } from "@/components/mail/server";
import { COMPOSE, threadHref } from "@/components/mail/types";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Straight to writing the answer: the draft that is waiting in the conversation, or a new reply to the other person's last email. */
export default async function AnswerPage({ params }: { params: Promise<{ threadId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const tracked = await findReplyThread(db, account.id, decodeId((await params).threadId));
  if (!tracked) notFound();
  const conversation = await getMailThread(db, account, tracked.thread_id).catch((cause) => void console.error("[replies] could not read the conversation", cause));
  const draft = conversation?.thread.drafts.toSorted((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))[0];
  const last = conversation?.thread.messages.findLast((message) => !message.isOutbound);
  redirect(draft ? COMPOSE.draft(draft.draftId, "/replies") : last ? COMPOSE.reply(last.id, "/replies") : threadHref(tracked.thread_id));
}
