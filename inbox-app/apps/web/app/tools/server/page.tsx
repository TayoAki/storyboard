import { parsePublicUrl } from "@app/core";
import { getDb, listServerKeys, PROPOSALS_WAITING } from "@app/db";
import Link from "next/link";
import { headers } from "next/headers";
import { SERVER_TOOLS } from "@/app/api/mcp/_server/tools";
import { ProposeSwitch } from "@/components/tools/ServerKeys";
import { Wrap } from "@/components/tools/status";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { Badge, Card, CodeBlock, CopyButton, EmptyState, LinkButton, PageHeader, RelativeTime, Section, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Use from other AI tools · Inbox app" };

export default async function ToolServerPage() {
  const account = await currentAccount();
  if (!account) return null;
  const keys = await listServerKeys(getDb(), account.id);
  const host = (await headers()).get("host") ?? "localhost";
  const address = `${parsePublicUrl(process.env.APP_URL)?.origin ?? `http://${host}`}/api/mcp`;
  const settings = JSON.stringify({ mcpServers: { "inbox-app": { type: "http", url: address, headers: { Authorization: "Bearer YOUR_KEY" } } } }, null, 2);
  return (
    <>
      <PageHeader title="Use from other AI tools" description="Let an AI tool you already use read what your rules did, and propose changes. It can never send anything or approve anything." actions={<LinkButton href="/tools/server/activity" icon="list">What they asked for</LinkButton>} />
      <ToolsNav />
      <Stack gap={5}>
        <Card title="Set it up" description="Works with any AI tool that can use a tool server over http with a key.">
          <ol style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-3)" }}>
            <li>Make a key that can only read, on the <Link href="/developers">API screen</Link>. Use one key for each tool, so you can stop one without the others.</li>
            <li>Give the other tool this address and your key. Many accept settings like these:<div style={{ marginTop: "var(--s-2)" }}><CodeBlock actions={<CopyButton text={settings} />}>{settings}</CodeBlock></div></li>
            <li>If it should be able to suggest things, switch on “May propose” below.</li>
          </ol>
        </Card>
        <Section title="Your keys" description={`Proposals wait in the review queue, at most ${PROPOSALS_WAITING} at a time. A key that can approve may not propose.`}>
          <Card flush>
            <SimpleTable
              caption="Keys and what they may do here"
              columns={[{ header: "Key" }, { header: "Reads" }, { header: "Proposes" }, { header: "Last used" }]}
              rows={keys.map(({ key, mayPropose, whyNot }) => ({
                key: key.id,
                cells: [
                  <Wrap key="n"><Link href={`/developers/keys/${key.id}`}>{key.name}</Link><div className="ui-muted">{key.prefix}…</div></Wrap>,
                  key.scopes.includes("read") ? <Badge key="r" tone="good">Yes</Badge> : <Badge key="r">No</Badge>,
                  <Wrap key="p" min={200}><ProposeSwitch keyId={key.id} keyName={key.name} on={mayPropose} whyNot={whyNot} /></Wrap>,
                  key.lastUsedAt ? <RelativeTime key="u" value={key.lastUsedAt} /> : <span key="u" className="ui-muted">Never</span>,
                ],
              }))}
              empty={<EmptyState compact icon="key" title="No keys yet" description="Without a key nothing can connect." action={<LinkButton size="sm" href="/developers">Make a key</LinkButton>} />}
            />
          </Card>
        </Section>
        <Section title="What it offers">
          <Card flush>
            <SimpleTable caption="Tools this app offers" columns={[{ header: "Tool" }, { header: "What it does" }, { header: "Needs" }]}
              rows={SERVER_TOOLS.map((tool) => ({ key: tool.name, cells: [<code key="n">{tool.name}</code>, <Wrap key="d" min={220}>{tool.description}</Wrap>, tool.readOnly ? "A key that reads" : "“May propose”"] }))} />
          </Card>
        </Section>
      </Stack>
    </>
  );
}
