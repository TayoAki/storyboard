import { CALL_STATUSES, getDb, listConnections, listToolCalls } from "@app/db";
import { CallsTable } from "@/components/tools/CallsTable";
import { FilterLinks, oneOf, pageHref, pageOf, text } from "@/components/tools/FilterLinks";
import { CALL_WORDS } from "@/components/tools/status";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { Card, PageHeader, Pagination, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool calls · Inbox app" };
const SIZE = 25;
const SHOWN = CALL_STATUSES.filter((status) => !["approved", "sending"].includes(status));

export default async function CallsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  const connections = await listConnections(getDb(), account.id);
  const status = oneOf(query.status, CALL_STATUSES);
  const connection = connections.find((entry) => entry.id === query.connection)?.id;
  const tool = text(query.tool);
  const page = pageOf(query.page);
  const { calls, total } = await listToolCalls(getDb(), account.id, { status, connectionId: connection, toolId: tool, limit: SIZE, offset: (page - 1) * SIZE });
  const keep = { status, connection, tool };
  return (
    <>
      <PageHeader title="Calls" description="Everything that was sent to a connected tool, or was held back, with what came of it." />
      <ToolsNav />
      <Stack gap={4}>
        <FilterLinks label="By state" base="/tools/calls" name="status" value={status} keep={keep} options={SHOWN.map((value) => ({ value, label: CALL_WORDS[value][1] }))} />
        {connections.length > 1 && <FilterLinks label="By connection" base="/tools/calls" name="connection" value={connection} keep={keep} options={connections.map((entry) => ({ value: entry.id, label: entry.name }))} />}
        <Card flush footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / SIZE))} hrefFor={pageHref("/tools/calls", keep)} summary={`${total} ${total === 1 ? "call" : "calls"}`} />}>
          <CallsTable caption="Tool calls" calls={calls} empty={status || connection || tool ? "No calls like that" : "No tool has been used yet"} />
        </Card>
      </Stack>
    </>
  );
}
