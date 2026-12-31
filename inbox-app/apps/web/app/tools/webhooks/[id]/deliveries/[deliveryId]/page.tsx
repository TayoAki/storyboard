import { eventLabel } from "@app/core";
import { getDb, getWebhook, getWebhookDelivery } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { DeliveryBadge, SampleBadge, TheirWords, took } from "@/components/tools/status";
import { ResendButton } from "@/components/tools/WebhookControls";
import { Card, CodeView, DateTime, DescriptionList, PageHeader, Stack, Timeline, TimelineItem } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Webhook delivery · Inbox app" };

export default async function DeliveryPage({ params }: { params: Promise<{ id: string; deliveryId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const { id, deliveryId } = await params;
  const db = getDb();
  const [webhook, found] = await Promise.all([getWebhook(db, account.id, id), getWebhookDelivery(db, account.id, deliveryId)]);
  if (!webhook || !found || found.delivery.webhookId !== webhook.id) notFound();
  const { delivery, attempts } = found;
  const open = delivery.status === "queued" || delivery.status === "sending";
  return (
    <>
      {open && <AutoRefresh seconds={3} />}
      <PageHeader eyebrow={<Link href={`/tools/webhooks/${webhook.id}`}>{webhook.name}</Link>} title={eventLabel(delivery.event)} actions={<><SampleBadge sample={webhook.sample} /><DeliveryBadge status={delivery.status} /><ResendButton deliveryId={delivery.id} disabled={open || webhook.sample} /></>} />
      <Stack gap={5}>
        <Card>
          <DescriptionList items={[
            { term: "Id", detail: <code style={{ overflowWrap: "anywhere" }}>{delivery.id}</code> },
            { term: "Event", detail: <code>{delivery.event}</code> },
            { term: "Happened", detail: <DateTime value={delivery.createdAt} /> },
            ...(delivery.nextTryAt ? [{ term: "Next try", detail: <DateTime value={delivery.nextTryAt} /> }] : []),
          ]} />
        </Card>
        <CodeView title="What is sent" value={delivery.payload} language="json" />
        <Card title="Tries">
          {attempts.length === 0 ? <span className="ui-muted">{webhook.status === "paused" ? "It waits until the webhook is resumed." : "Not tried yet."}</span> : (
            <Timeline>
              {attempts.map((attempt) => (
                <TimelineItem key={attempt.id} tone={attempt.error ? "bad" : "good"} icon={attempt.error ? "x-circle" : "check"} time={<DateTime value={attempt.createdAt} />} title={`Try ${attempt.number}: ${attempt.error ?? "accepted"}`}>
                  <span className="ui-muted">{attempt.httpStatus ? `Status ${attempt.httpStatus} · ` : ""}took {took(attempt.durationMs)}</span>
                  {attempt.answer && <TheirWords>{attempt.answer}</TheirWords>}
                </TimelineItem>
              ))}
            </Timeline>
          )}
        </Card>
      </Stack>
    </>
  );
}
