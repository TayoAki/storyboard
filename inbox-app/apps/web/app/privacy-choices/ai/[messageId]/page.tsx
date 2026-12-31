import { AI_USES, aiSeenForMessage, getDb } from "@app/db";
import { notFound } from "next/navigation";
import { PrivacyHeader } from "@/components/security/Headers";
import { plural } from "@/components/security/words";
import { Card, DateTime, DescriptionList, LinkButton, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "One email · What the AI has seen · Inbox app" };

/** Every time one email was sent to a model. */
export default async function AiEmailPage({ params }: { params: Promise<{ messageId: string }> }) {
  const member = await currentMember();
  if (!member) notFound();
  const seen = await aiSeenForMessage(getDb(), member.account.id, decodeURIComponent((await params).messageId));
  const first = seen.find((entry) => entry.from) ?? seen[0]; // a translation does not record the sender
  if (!first) notFound();
  return (
    <>
      <PrivacyHeader eyebrow="What the AI has seen" title={<span style={{ overflowWrap: "anywhere" }}>{first.subject || "(no subject)"}</span>} description={<span style={{ overflowWrap: "anywhere" }}>{first.from ? `${first.from} · ` : ""}sent to a model {plural(seen.length, "time")}</span>} actions={<LinkButton href="/privacy-choices/ai" icon="arrow-left">All emails</LinkButton>} />
      <Stack gap={3}>
        {seen.map((entry) => (
          <Card key={`${entry.use}-${entry.ref}`} title={AI_USES[entry.use].title} actions={entry.use === "rules" ? <LinkButton size="sm" href={`/activity/${encodeURIComponent(entry.ref)}`}>What came of it</LinkButton> : undefined}>
            <DescriptionList items={[
              { term: "When", detail: <DateTime value={entry.at} /> },
              { term: "Model", detail: <code style={{ overflowWrap: "anywhere" }}>{entry.model}</code> },
              { term: "What was sent", detail: AI_USES[entry.use].sent },
              { term: "Amount", detail: entry.tokensIn === null ? "Not recorded" : `${plural(entry.tokensIn, "token")} read, ${plural(entry.tokensOut ?? 0, "token")} written` },
            ]} />
          </Card>
        ))}
      </Stack>
    </>
  );
}
