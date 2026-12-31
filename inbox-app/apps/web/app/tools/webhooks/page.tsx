import { eventLabel } from "@app/core";
import { getDb, listWebhooks, MAX_WEBHOOKS } from "@app/db";
import Link from "next/link";
import { SampleBadge, WebhookBadge } from "@/components/tools/status";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { RoleNote } from "@/components/tools/RoleNote";
import { Card, EmptyState, Grow, LinkButton, PageHeader, RelativeTime, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Webhooks · Inbox app" };

export default async function WebhooksPage() {
  const account = await currentAccount();
  if (!account) return null;
  const webhooks = await listWebhooks(getDb(), account.id);
  const add = <LinkButton href="/tools/webhooks/new" variant="primary" icon="plus">Make a webhook</LinkButton>;
  return (
    <>
      <PageHeader title="Webhooks" description="A short, signed message to your own program when something happens here. It never holds anything written in an email." actions={webhooks.length > 0 && webhooks.length < MAX_WEBHOOKS && add} />
      <ToolsNav />
      <RoleNote need="mailbox" />
      {webhooks.length === 0 ? <EmptyState icon="send" title="No webhooks yet" description="Use one to count matches, switch on a lamp when something waits for you, or raise an alarm when an action fails." action={add} /> : (
        <Stack gap={3}>
          {webhooks.map((webhook) => (
            <Card key={webhook.id}>
              <Row align="start" gap={3}>
                <Grow style={{ flexBasis: 240 }}>
                  <Row gap={2}><strong><Link href={`/tools/webhooks/${webhook.id}`}>{webhook.name}</Link></strong><WebhookBadge webhook={webhook} /><SampleBadge sample={webhook.sample} /></Row>
                  <div className="ui-muted">{webhook.host} · {webhook.events.map(eventLabel).join(", ")}</div>
                  <div className="ui-muted">Last 7 days: {webhook.delivered} delivered, {webhook.failed} given up{webhook.waiting > 0 && `, ${webhook.waiting} waiting`}{webhook.lastOkAt && <> · last delivered <RelativeTime value={webhook.lastOkAt} /></>}</div>
                  {webhook.pausedReason && <div>{webhook.pausedReason}</div>}
                </Grow>
                <LinkButton size="sm" href={`/tools/webhooks/${webhook.id}`} aria-label={`Open ${webhook.name}`}>Open</LinkButton>
              </Row>
            </Card>
          ))}
        </Stack>
      )}
    </>
  );
}
