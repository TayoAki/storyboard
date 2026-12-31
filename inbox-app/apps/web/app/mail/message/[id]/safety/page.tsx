import { cleanEmailHtml, type RemovedKind } from "@app/core";
import { getDb, mailDetailsFor } from "@app/db";
import { notFound } from "next/navigation";
import { LinkList } from "@/components/mail/FormattedBody";
import { readMessage } from "@/components/mail/readMessage";
import { decodeId } from "@/components/mail/server";
import { messageHref } from "@/components/mail/types";
import { Badge, Card, EmptyState, LinkButton, PageHeader, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "What was left out of a message · Inbox app" };
const KINDS: Record<RemovedKind, [name: string, why: string]> = {
  script: ["Program code", "Could act in your name if it ran."],
  handler: ["Hidden reactions", "Code tied to a click, a key or a picture loading."],
  form: ["Forms and buttons", "Could ask for a password and send it somewhere."],
  frame: ["Other pages inside the email", "Could show anything, and change later."],
  redirect: ["Automatic jumps to another page", "Would take you somewhere without asking."],
  base: ["A changed starting point for addresses", "Would make short links lead somewhere else."],
  stylesheet: ["Style sheets", "Could move text over other text, or load things from outside."],
  drawing: ["Drawings", "This kind of picture can hold code."],
  media: ["Sound, video and plug-ins", "Would load from outside."],
  hidden: ["Hidden text", "Written so that you do not see it, often to fool a filter or an AI."],
  address: ["Links that do not lead to a web page", "Such addresses can start a program or carry code."],
  tracker: ["Invisible pictures", "Tell the sender that, when and where you opened the email."],
};

/** What the formatted view of an email left out and why, where its links go, and who its pictures come from. */
export default async function SafetyPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const message = await readMessage(account, decodeId((await params).id));
  if (!message) notFound();
  const html = await mailDetailsFor(getDb(), account).readHtml(message.id);
  const clean = html === null ? null : cleanEmailHtml(html);
  const removed = clean ? (Object.entries(clean.removed) as [RemovedKind, number][]).sort((a, b) => b[1] - a[1]) : [];
  const hosts = new Map<string, number>();
  for (const url of clean?.remotePictures ?? []) {
    const host = URL.canParse(url) ? new URL(url).hostname : "(not a web address)";
    hosts.set(host, (hosts.get(host) ?? 0) + 1);
  }
  return (
    <>
      <PageHeader eyebrow="Safety" title={message.subject || "(no subject)"} description="What this email contains besides its text, and what the formatted view does about it." actions={<LinkButton icon="arrow-left" href={messageHref(message.id)}>Back to the message</LinkButton>} />
      {!clean ? <EmptyState icon="shield" title="Plain text only" description="This email has no formatted version, so there was nothing to take out." /> : (
        <Stack gap={5}>
          <Card flush title="Left out">
            {removed.length === 0 ? <EmptyState compact icon="check-circle" title="Nothing had to be taken out" /> : (
              <SimpleTable caption="What was left out" columns={[{ header: "What" }, { header: "Why" }, { header: "How many", align: "right" }]} rows={removed.map(([kind, count]) => ({ key: kind, cells: [KINDS[kind][0], KINDS[kind][1], count] }))} />
            )}
          </Card>
          <Card title={clean.links.length === 1 ? "1 link" : `${clean.links.length} links`} description="Where each one really goes. Links do not work inside the email itself.">
            {clean.links.length === 0 ? <p className="ui-muted" style={{ margin: 0 }}>This email has no links.</p> : <LinkList links={clean.links} />}
          </Card>
          <Card title="Outside pictures" description="Loaded only if you ask, by this app’s server and not by your browser.">
            {hosts.size === 0 ? <p className="ui-muted" style={{ margin: 0 }}>None.</p> : <Stack gap={2}>{[...hosts].map(([host, count]) => <span key={host} style={{ overflowWrap: "anywhere" }}>{host} <Badge>{count}</Badge></span>)}</Stack>}
          </Card>
        </Stack>
      )}
    </>
  );
}
