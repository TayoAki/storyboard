import { formatBytes } from "@app/core";
import { getAccountSettings, getDb, isBlockedSender, mailDetailsFor } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentList } from "@/components/mail/AttachmentList";
import { MailPrefsProvider } from "@/components/mail/MailPrefs";
import { MessageView } from "@/components/mail/MessageView";
import { readMessage } from "@/components/mail/readMessage";
import { decodeId, myPreferences } from "@/components/mail/server";
import { COMPOSE, messageHref, threadHref } from "@/components/mail/types";
import { whenIn } from "@/components/mail/when";
import { IfMay } from "@/components/mail/Rights";
import { Badge, Card, DescriptionList, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Message · Inbox app" };

/** One email with room for wide layouts, its details, and what can be done with it. */
export default async function MessagePage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const message = await readMessage(account, decodeId((await params).id));
  if (!message) notFound();
  const [html, preferences, { timezone }, blocked] = await Promise.all([mailDetailsFor(db, account).readHtml(message.id), myPreferences(), getAccountSettings(db, account.id), isBlockedSender(db, account.id, message.from.email)]);
  const href = messageHref(message.id);
  return (
    <MailPrefsProvider value={preferences}>
      <PageHeader eyebrow="Message" title={message.subject || "(no subject)"} actions={<Row gap={2}><IfMay need="act"><LinkButton icon="reply" variant="primary" href={COMPOSE.reply(message.id, href)}>Reply</LinkButton><LinkButton icon="arrow-right" href={COMPOSE.forward(message.id, href)}>Forward</LinkButton></IfMay><LinkButton href={threadHref(message.threadId)}>Whole conversation</LinkButton></Row>} />
      <Stack gap={5}>
        <Card><MessageView messageId={message.id} text={message.bodyText} hasHtml={html !== null} /></Card>
        {message.attachments && message.attachments.length > 0 && <Card title="Files"><AttachmentList messageId={message.id} files={message.attachments.map(({ id, name, type, size }) => ({ id, name, type, size }))} /></Card>}
        <Card title="Details" actions={<Row gap={2}><LinkButton size="sm" href={`${href}/translate`}>Translate</LinkButton>{html !== null && <LinkButton size="sm" icon="shield" href={`${href}/safety`}>Links and what was left out</LinkButton>}</Row>}>
          <DescriptionList items={[
            { term: "From", detail: <span style={{ overflowWrap: "anywhere" }}>{message.from.name ? `${message.from.name} <${message.from.email}>` : message.from.email} {blocked && <Badge tone="bad">Blocked</Badge>}</span> },
            { term: "To", detail: <span style={{ overflowWrap: "anywhere" }}>{message.to.join(", ") || "(nobody)"}</span> },
            ...(message.cc?.length ? [{ term: "Copy to", detail: <span key="c" style={{ overflowWrap: "anywhere" }}>{message.cc.join(", ")}</span> }] : []),
            { term: message.isOutbound ? "Sent" : "Arrived", detail: `${whenIn(message.receivedAt, timezone)}, ${timezone.replace(/_/g, " ")} time` },
            ...(message.isOutbound ? [] : [{ term: "Sender", detail: message.authPass ? <Badge key="v" tone="good" icon="check">Proven to come from {message.from.email.split("@")[1]}</Badge> : <Badge key="v" tone="warn" icon="alert">Not verified. Anybody could have used this address.</Badge> }]),
            { term: "Versions", detail: html === null ? "Plain text only" : `Plain text and formatted (${formatBytes(Buffer.byteLength(html))})` },
            { term: "More from this sender", detail: <Link key="m" href={`/mail/search?from=${encodeURIComponent(message.from.email)}`}>Search their emails</Link> },
          ]} />
        </Card>
      </Stack>
    </MailPrefsProvider>
  );
}
