import { getDb, listConnections, MAX_CONNECTIONS } from "@app/db";
import Link from "next/link";
import { AutoRefresh } from "@/components/Buttons";
import { ConnectionBadge, SampleBadge } from "@/components/tools/status";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { RoleNote } from "@/components/tools/RoleNote";
import { Card, EmptyState, Grow, LinkButton, PageHeader, RelativeTime, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool connections · Inbox app" };

export default async function ConnectionsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const connections = (await listConnections(getDb(), account.id)).filter((entry) => !entry.app);
  const add = <LinkButton href="/tools/connections/new" variant="primary" icon="plus">Connect a tool</LinkButton>;
  return (
    <>
      {connections.some((entry) => entry.status === "checking") && <AutoRefresh seconds={3} />}
      <PageHeader title="Connections" description="Tool servers that you add by their address (MCP). Most services are easier to connect under Apps." actions={connections.length > 0 && connections.length < MAX_CONNECTIONS && add} />
      <ToolsNav />
      <RoleNote need="mailbox" />
      {connections.length === 0 ? (
        <EmptyState icon="link" title="No connections yet" description="Many services publish an address for a tool server. Paste it here, choose which of its tools may be used, and make steps for your rules." action={add} />
      ) : (
        <Stack gap={3}>
          {connections.map((entry) => (
            <Card key={entry.id}>
              <Row align="start" gap={3}>
                <Grow style={{ flexBasis: 240 }}>
                  <Row gap={2}><strong><Link href={`/tools/connections/${entry.id}`}>{entry.name}</Link></strong><ConnectionBadge status={entry.status} /><SampleBadge sample={entry.sample} /></Row>
                  <div className="ui-muted">{entry.host} · {entry.allowed} of {entry.tools} tools allowed{entry.lastOkAt && <> · last seen working <RelativeTime value={entry.lastOkAt} /></>}</div>
                  {entry.error && <div>{entry.error}</div>}
                  {entry.changed > 0 && <div style={{ color: "var(--bad)" }}>{entry.changed === 1 ? "One allowed tool has" : `${entry.changed} allowed tools have`} changed and cannot be used until you look again.</div>}
                </Grow>
                <LinkButton size="sm" href={`/tools/connections/${entry.id}`} aria-label={`Open ${entry.name}`}>Open</LinkButton>
              </Row>
            </Card>
          ))}
        </Stack>
      )}
    </>
  );
}
