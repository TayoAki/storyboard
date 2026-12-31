import { getApiKey, getDb, listApiRequests } from "@app/db";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { STATE_BADGE } from "@/components/developers/shared";
import { Badge, Card, DateTime, DescriptionList, EmptyState, LinkButton, PageHeader, RelativeTime, Row, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { SCOPE_TEXT } from "@/lib/api-v1/spec/facts";

export const dynamic = "force-dynamic";

const statusTone = (status: number) => (status < 300 ? "good" : status < 500 ? "warn" : "bad");

export default async function KeyRequestsPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const key = await getApiKey(db, account.id, (await params).id);
  if (!key) notFound();
  const requests = await listApiRequests(db, account.id, key.id, 200);
  const state = STATE_BADGE[key.state];

  return (
    <>
      <AutoRefresh seconds={10} />
      <PageHeader
        eyebrow="API key"
        title={key.name}
        description="What this key asked for lately. Bodies are never recorded."
        actions={<LinkButton href="/developers" icon="arrow-left">All keys</LinkButton>}
      />
      <Stack gap={6}>
        <Card title="Key">
          <DescriptionList
            items={[
              { term: "Starts with", detail: <code>{key.prefix}…</code> },
              { term: "Status", detail: <Badge tone={state.tone}>{state.label}</Badge> },
              { term: "May", detail: <Row gap={1}>{key.scopes.map((scope) => <Badge key={scope}>{SCOPE_TEXT[scope].label}</Badge>)}</Row> },
              { term: "Made", detail: <DateTime value={key.createdAt} /> },
              { term: "Expires", detail: key.expiresAt ? <DateTime value={key.expiresAt} /> : "Never" },
              { term: "Last used", detail: key.lastUsedAt ? <RelativeTime value={key.lastUsedAt} /> : "Never" },
              { term: "Requests so far", detail: key.useCount.toLocaleString("en") },
              { term: "Limit", detail: `${key.rateLimit} requests a minute` },
              ...(key.revokedAt ? [{ term: "Revoked", detail: <DateTime value={key.revokedAt} /> }] : []),
            ]}
          />
        </Card>
        <Card flush title="Recent requests" description={requests.length ? `The latest ${requests.length}, newest first. Kept for 30 days.` : undefined}>
          <SimpleTable
            caption="Recent requests"
            dense
            columns={[{ header: "When" }, { header: "Method" }, { header: "Path" }, { header: "Status" }, { header: "Took", align: "right" }, { header: "Changed" }]}
            empty={<EmptyState compact icon="activity" title="No requests yet" description="Requests made with this key show up here within seconds." />}
            rows={requests.map((request) => ({
              key: request.id,
              cells: [
                <span key="when" style={{ whiteSpace: "nowrap" }}><DateTime value={request.createdAt} /></span>,
                <code key="method">{request.method}</code>,
                <code key="path" style={{ overflowWrap: "anywhere" }}>{request.path}</code>,
                <Row key="status" gap={1} nowrap><Badge tone={statusTone(request.status)}>{request.status}</Badge>{request.errorCode && <span className="ui-muted">{request.errorCode}</span>}</Row>,
                `${request.durationMs} ms`,
                request.resource ? <code key="resource" style={{ overflowWrap: "anywhere" }}>{request.resource}</code> : <span key="none" className="ui-muted">Nothing</span>,
              ],
            }))}
          />
        </Card>
      </Stack>
    </>
  );
}
