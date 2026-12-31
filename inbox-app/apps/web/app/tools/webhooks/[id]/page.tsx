import { eventLabel, extraPorts } from "@app/core";
import { DELIVERY_STATUSES, getDb, getWebhook, listWebhookDeliveries } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { FilterLinks, oneOf, pageHref, pageOf } from "@/components/tools/FilterLinks";
import { DELIVERY_WORDS, DeliveryBadge, SampleBadge, WebhookBadge, When, Wrap } from "@/components/tools/status";
import { PauseWebhook, TestWebhook, WebhookKey } from "@/components/tools/WebhookControls";
import { WebhookForm } from "@/components/tools/WebhookForm";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, Card, DateTime, EmptyState, Grid, PageHeader, Pagination, Section, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Webhook · Inbox app" };
const SIZE = 15;

export default async function WebhookPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const webhook = await getWebhook(db, account.id, (await params).id);
  if (!webhook) notFound();
  const query = await searchParams;
  const status = oneOf(query.status, DELIVERY_STATUSES);
  const page = pageOf(query.page);
  const { deliveries, total } = await listWebhookDeliveries(db, account.id, webhook.id, { status, limit: SIZE, offset: (page - 1) * SIZE });
  const base = `/tools/webhooks/${webhook.id}`;
  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader eyebrow={<Link href="/tools/webhooks">Webhooks</Link>} title={webhook.name} description={webhook.url} actions={<><SampleBadge sample={webhook.sample} /><WebhookBadge webhook={webhook} /><PauseWebhook webhook={webhook} /><TestWebhook webhook={webhook} /></>} />
      <RoleNote need="mailbox" />
      <Stack gap={5}>
        {webhook.status === "paused" && <Alert tone={webhook.pausedBy === "failures" ? "bad" : "info"} title="Nothing is being sent">{webhook.pausedReason} What happens in the meantime is kept. When you resume, the last day of it is sent.</Alert>}
        <Section title="Delivery log" description="Newest first, kept for 30 days. A message is tried up to six times over about ten hours.">
          <Stack gap={3}>
            <FilterLinks label="By state" base={base} name="status" value={status} options={DELIVERY_STATUSES.filter((value) => value !== "sending").map((value) => ({ value, label: DELIVERY_WORDS[value][1] }))} />
            <Card flush footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / SIZE))} hrefFor={pageHref(base, { status })} summary={`${total} ${total === 1 ? "message" : "messages"}`} />}>
              <SimpleTable
                caption="Delivery log"
                columns={[{ header: "What" }, { header: "State" }, { header: "When" }, { header: "Tries", align: "right" }]}
                rows={deliveries.map((entry) => ({
                  key: entry.id,
                  cells: [
                    <Wrap key="w"><Link href={`${base}/deliveries/${entry.id}`}>{eventLabel(entry.event)}</Link>{entry.lastError && entry.status !== "delivered" && <div className="ui-muted">{entry.lastError}</div>}</Wrap>,
                    <span key="s"><DeliveryBadge status={entry.status} />{entry.nextTryAt && <div className="ui-muted">Again <DateTime value={entry.nextTryAt} /></div>}</span>,
                    <When key="t" at={entry.createdAt} />, entry.attempts,
                  ],
                }))}
                empty={<EmptyState compact icon="send" title={status ? "Nothing like that" : "Nothing sent yet"} description={status ? undefined : "Send a test to see that your program answers."} />}
              />
            </Card>
          </Stack>
        </Section>
        <Grid min={320} gap={5}>
          <WebhookForm key={`${webhook.name}|${webhook.url}|${webhook.events.join()}`} ports={extraPorts(process.env.OUTBOUND_PORTS)} webhook={{ id: webhook.id, name: webhook.name, url: webhook.url, events: webhook.events }} />
          <Stack gap={5}>
            <WebhookKey webhook={webhook} bothUntil={webhook.oldSecretUntil && <span className="ui-muted">Messages are also signed with the earlier key until <DateTime value={webhook.oldSecretUntil} />.</span>} />
            <Card title="Checking the signature">
              <Stack gap={2}>
                <span>Every message carries three headers, in the form of the public Standard Webhooks specification: <code>webhook-id</code>, <code>webhook-timestamp</code> and <code>webhook-signature</code>.</span>
                <span>Join the id, the timestamp and the body as it arrived with full stops, sign that with HMAC-SHA256 and the key (the part after “whsec_”, read as base64), and compare it with the text after “v1,”. Refuse a timestamp more than five minutes old, and ignore an id you have already seen.</span>
              </Stack>
            </Card>
          </Stack>
        </Grid>
      </Stack>
    </>
  );
}
