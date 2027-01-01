import { extraPorts, WEBHOOK_PAUSE_AFTER, WEBHOOK_TRIES } from "@app/core";
import { CALLS_PER_DAY, getDb, listConnections, listWebhooks, OUTBOUND_LIMITS } from "@app/db";
import Link from "next/link";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { Card, DescriptionList, EmptyState, PageHeader, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "How connected tools are kept safe · Inbox app" };

const list = { margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" } as const;

export default async function ToolSafetyPage() {
  const account = await currentAccount();
  if (!account) return null;
  const [connections, webhooks] = await Promise.all([listConnections(getDb(), account.id), listWebhooks(getDb(), account.id)]);
  const ports = extraPorts(process.env.OUTBOUND_PORTS);
  const places = [
    ...connections.map((entry) => ({ key: entry.id, host: entry.host, what: <Link href={`/tools/connections/${entry.id}`}>{entry.name}</Link>, gets: "The values you approve, one call at a time", key2: entry.app ? "Your sign-in, kept by Composio" : entry.hasSecret ? "Your key for it" : "No key", on: entry.status !== "paused" })),
    ...webhooks.map((entry) => ({ key: entry.id, host: entry.host, what: <Link href={`/tools/webhooks/${entry.id}`}>{entry.name}</Link>, gets: "Ids, states and names of your rules", key2: "A signature", on: entry.status === "active" })),
  ];
  return (
    <>
      <PageHeader eyebrow={<Link href="/tools">Connected tools</Link>} title="What goes out, and where to" description="Every address this mailbox may call, what each one gets, and the limits that hold for all of them." />
      <ToolsNav />
      <Stack gap={5}>
        <Card flush title="Addresses for this mailbox">
          <SimpleTable caption="Addresses that are called" columns={[{ header: "Address" }, { header: "For" }, { header: "It gets" }, { header: "Along with" }, { header: "Now" }]}
            rows={places.map((place) => ({ key: place.key, cells: [<div key="h" style={{ minWidth: 160, overflowWrap: "anywhere" }}><code>{place.host}</code></div>, place.what, <div key="g" style={{ minWidth: 160 }}>{place.gets}</div>, place.key2, place.on ? "In use" : "Paused"] }))}
            empty={<EmptyState compact icon="lock" title="None" description="Nothing in this area can leave the app until you connect something." />} />
        </Card>
        <Card title="Limits">
          <DescriptionList items={[
            { term: "Addresses", detail: `https with a valid certificate, on port 443${ports.length ? ` or ${ports.join(", ")}` : ""}. The name is looked up once for each call; if any answer is a private, local or reserved address, nothing is sent.` },
            { term: "Redirects", detail: "Never followed." },
            { term: "Time", detail: `${OUTBOUND_LIMITS.timeoutMs / 1000} seconds for a tool, 5 for a webhook, from start to finish.` },
            { term: "Size", detail: `At most ${OUTBOUND_LIMITS.maxBytes / 1024 / 1024} MB is read from an answer, and 20,000 characters of it are kept.` },
            { term: "Tool calls", detail: `At most ${CALLS_PER_DAY} a day. Each needs your approval and is sent once. Only looking things up in an app runs without a press, and only where you let the assistant do so.` },
            { term: "Webhooks", detail: `Up to ${WEBHOOK_TRIES} tries for one message. After ${WEBHOOK_PAUSE_AFTER} failed tries in a row the webhook stops until you resume it.` },
          ]} />
        </Card>
        <Card title="What it cannot do for you">
          <ul style={list}>
            <li>It cannot tell what the other service does with what you approve, or whether a tool does what it says.</li>
            <li>It notices when a server changes the description of a tool, not when it quietly changes what the tool does.</li>
            <li>When a connection breaks in the middle, nobody here can know whether the tool ran. Such a call is marked “Unclear” and is not repeated.</li>
          </ul>
        </Card>
      </Stack>
    </>
  );
}
