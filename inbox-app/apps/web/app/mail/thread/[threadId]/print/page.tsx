import { formatBytes } from "@app/core";
import { getAccountSettings, getDb, getMailThread, mailReaderFor } from "@app/db";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/mail/PrintButton";
import { decodeId } from "@/components/mail/server";
import { threadHref } from "@/components/mail/types";
import { whenIn } from "@/components/mail/when";
import { LinkButton, Row } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import "@/components/mail/mail.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Print a conversation · Inbox app" };

/** A conversation as a page for paper: everything unfolded, times in the mailbox's own zone, plain text. */
export default async function PrintPage({ params }: { params: Promise<{ threadId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const threadId = decodeId((await params).threadId);
  const db = getDb();
  const [found, { timezone }] = await Promise.all([getMailThread(db, account, threadId, {}, mailReaderFor(db, account)), getAccountSettings(db, account.id)]);
  if (!found) notFound();
  const { thread } = found;
  return (
    <>
      <Row gap={2} className="mail-no-print" style={{ marginBottom: "var(--s-5)" }}><PrintButton /><LinkButton icon="arrow-left" href={threadHref(threadId)}>Back to the conversation</LinkButton></Row>
      <div className="mail-print">
        <h1 style={{ margin: "0 0 var(--s-2)", fontSize: "var(--text-2xl)", overflowWrap: "anywhere" }}>{thread.subject || "(no subject)"}</h1>
        <p className="ui-muted">{thread.messages.length} {thread.messages.length === 1 ? "message" : "messages"} in {account.email} · times are {timezone.replace(/_/g, " ")} time</p>
        {thread.messages.map((message) => (
          <article key={message.id}>
            <header style={{ marginBottom: "var(--s-3)", overflowWrap: "anywhere" }}>
              <strong>{message.from.name ? `${message.from.name} <${message.from.email}>` : message.from.email}</strong>
              <div>{whenIn(message.receivedAt, timezone)}</div>
              <div>To {message.to.join(", ") || "(nobody)"}{message.cc?.length ? `, copy to ${message.cc.join(", ")}` : ""}</div>
              {!message.isOutbound && !message.authPass && <div>The sender’s address could not be verified.</div>}
            </header>
            <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.5 }}>{message.bodyText || "(no text)"}</div>
            {message.attachments && message.attachments.length > 0 && <p style={{ overflowWrap: "anywhere" }}>Files: {message.attachments.map((file) => `${file.name} (${formatBytes(file.size)})`).join(", ")}</p>}
          </article>
        ))}
        {thread.messages.length === 0 && <p>This conversation has no messages, only an unsent draft.</p>}
      </div>
    </>
  );
}
