import { canEncrypt, getConnection, getDb, listDefinitions, listToolCalls } from "@app/db";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { AllowTool } from "@/components/tools/AllowTool";
import { CallsTable } from "@/components/tools/CallsTable";
import { CheckButton, ConnectionName, ConnectionSettings } from "@/components/tools/ConnectionControls";
import { ConnectionBadge, protocolWords, SampleBadge, ToolBadge, Wrap } from "@/components/tools/status";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, Card, DescriptionList, EmptyState, Grid, LinkButton, PageHeader, RelativeTime, Section, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool connection · Inbox app" };

export default async function ConnectionPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const connection = await getConnection(db, account.id, (await params).id);
  if (!connection) notFound();
  if (connection.app) redirect(`/apps/${connection.app}?account=${connection.id}`);
  const [tools, recent] = await Promise.all([listDefinitions(db, account.id, connection.id), listToolCalls(db, account.id, { connectionId: connection.id, limit: 5 })]);
  return (
    <>
      {connection.status === "checking" && <AutoRefresh seconds={2} />}
      <PageHeader eyebrow={<Link href="/tools/connections">Connections</Link>} title={<ConnectionName connection={{ id: connection.id, name: connection.name }} />} description={connection.url} actions={<><SampleBadge sample={connection.sample} /><ConnectionBadge status={connection.status} /><CheckButton connection={connection} /></>} />
      <RoleNote need="mailbox" />
      <Stack gap={5}>
        {connection.status === "checking" && <Alert tone="info" title="Looking at the server">This takes a few seconds. The page shows its tools as soon as it has answered.</Alert>}
        {connection.error && <Alert tone="bad" title="The last check did not work">{connection.error}{connection.tools > 0 && " Its tools are listed as they were."}</Alert>}
        {connection.changed > 0 && <Alert tone="bad" title="The server has changed a tool you allowed">It cannot be used until you have looked at what changed and allowed it again.</Alert>}
        <Section title="Its tools" description="The names and descriptions are the server’s own words. Allow only what you need.">
          <Card flush>
            <SimpleTable
              caption="Tools of this server"
              columns={[{ header: "Tool" }, { header: "What it says it does" }, { header: "State" }, { header: "" }]}
              rows={tools.map((tool) => ({
                key: tool.id,
                cells: [
                  <Wrap key="n"><Link href={`/tools/connections/${connection.id}/tools/${tool.id}`}>{tool.name}</Link></Wrap>,
                  <Wrap key="d" min={220}>{tool.description.slice(0, 160) || <span className="ui-muted">Nothing</span>}{tool.description.length > 160 && "…"}</Wrap>,
                  <ToolBadge key="s" state={tool.state} />,
                  tool.state === "changed" ? <LinkButton key="a" size="sm" href={`/tools/connections/${connection.id}/tools/${tool.id}`}>See what changed</LinkButton> : <AllowTool key="a" tool={tool} connectionName={connection.name} />,
                ],
              }))}
              empty={<EmptyState compact icon="external" title={connection.status === "ready" ? "The server lists no tools" : "No tools known yet"} />}
            />
          </Card>
          {connection.leftOut.length > 0 && <p className="ui-muted">Left out because they cannot be used safely here (their name, size or format): {connection.leftOut.join(", ")}.</p>}
        </Section>
        <Grid min={300} gap={5}>
          <Card title="About the server">
            <DescriptionList items={[
              { term: "Calls itself", detail: connection.serverName ? `${connection.serverName}${connection.serverVersion ? ` ${connection.serverVersion}` : ""}` : "Nothing yet" },
              { term: "Speaks", detail: protocolWords(connection.protocol) },
              { term: "Last checked", detail: connection.lastCheckedAt ? <RelativeTime value={connection.lastCheckedAt} /> : "Never" },
              { term: "Key", detail: connection.hasSecret ? `Ends in ${connection.secretHint}` : "None" },
            ]} />
          </Card>
          <ConnectionSettings connection={connection} canKeepSecrets={canEncrypt()} />
        </Grid>
        <Section title="Latest calls" actions={<LinkButton size="sm" href={`/tools/calls?connection=${connection.id}`}>All {recent.total}</LinkButton>}><Card flush><CallsTable caption="Latest calls to this server" calls={recent.calls} empty="Nothing has been sent here" /></Card></Section>
      </Stack>
    </>
  );
}
