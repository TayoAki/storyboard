import { callbackOrigin, deviceChannel, getChannel, getDb, listDeliveries, listNotifications, rulesForChannel } from "@app/db";
import { notFound, redirect } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { ChannelSettings, TestButton } from "@/components/channels/ChannelSettings";
import { LinkSteps } from "@/components/channels/LinkSteps";
import { RuleSwitches } from "@/components/channels/RuleSwitches";
import { ChannelStatus, DeliveryBadge, KIND_NAME } from "@/components/channels/status";
import { NotificationList } from "@/components/notifications/NotificationList";
import { HelpLink } from "@/components/help/HelpLink";
import { Alert, Card, DateTime, EmptyState, Grid, PageHeader, Section, SimpleTable, Stack } from "@/components/ui";
import { currentAccount, currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ChannelPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const channel = await getChannel(db, account.id, (await params).id);
  if (!channel) notFound();
  const mine = channel.kind === "push" && (await deviceChannel(db, account.id, (await currentSession())?.user.id ?? ""))?.id === channel.id;
  if (mine) redirect("/phone");
  const [rules, deliveries, waiting] = await Promise.all([
    rulesForChannel(db, account.id, channel.id), listDeliveries(db, account.id, channel.id), listNotifications(db, account.id, { channelId: channel.id, status: "queued", limit: 50 }),
  ]);
  const telegram = channel.kind === "telegram";

  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader
        eyebrow={KIND_NAME[channel.kind]} title={channel.name}
        description={telegram ? `${channel.botName ? `Bot @${channel.botName}` : "Your bot"}${channel.chatLabel ? `, writing to ${channel.chatLabel}` : ""}.` : channel.kind === "push" ? "The phones and computers this person switched on." : `Posts to the webhook that ends in ${channel.hint}.`}
        actions={<><ChannelStatus channel={channel} /><TestButton channelId={channel.id} disabled={!channel.linked} /></>}
      />
      <Stack gap={5}>
        {channel.status === "paused" && (
          <Alert tone={channel.pausedBy === "failures" ? "bad" : "info"} title="Nothing is being sent">
            {channel.pausedReason} What arrives in the meantime waits here. When you resume, the last day of it is sent as one message.
          </Alert>
        )}
        {channel.setupError && <Alert tone="warn" title="Not ready yet">{channel.setupError}</Alert>}
        {telegram && (
          <Card title={channel.linked ? "Linked chat" : "Link your chat"} description={channel.linked ? `Only ${channel.chatLabel ?? "this chat"} gets messages from this channel${channel.receivesClicks ? " and can press its buttons" : ""}.` : "The bot writes only to the chat that sends it your code."}>
            <LinkSteps channelId={channel.id} botName={channel.botName} code={null} canCallBack={callbackOrigin() !== null} linked={channel.linked} />
          </Card>
        )}
        {telegram && channel.linked && channel.receivesClicks && (
          <Card title="Ask the assistant" description="Write or send a voice message to your bot, as you would on the Chat screen." actions={<HelpLink article="assistant-in-telegram" />}>
            <p style={{ margin: 0 }}>Try “What needs an answer today?” When something should change, a button appears, and nothing happens until you press it. Send <strong>/new</strong> to start a new conversation.</p>
          </Card>
        )}
        {telegram && channel.linked && !channel.receivesClicks && <Alert tone="info" title="No assistant, and no Approve and Reject buttons">Telegram cannot reach this app, because it has no public https address (APP_URL). Approve on the review page instead.</Alert>}
        {channel.kind === "slack" && <Alert tone="info">Slack messages only link to the review page. This kind of Slack connection cannot take a click, so approving happens in the app.</Alert>}

        <Grid min={320} gap={5}>
          <RuleSwitches channelId={channel.id} rules={rules} />
          <ChannelSettings channel={{ id: channel.id, kind: channel.kind, name: channel.name, status: channel.status, hint: channel.hint, hourlyCap: channel.hourlyCap, linked: channel.linked }} />
        </Grid>

        {waiting.total > 0 && (
          <Section title={`Waiting (${waiting.total})`} description="Held for quiet hours, the hourly limit, a pause, or to arrive together.">
            <NotificationList items={waiting.items} showChannel={false} />
          </Section>
        )}
        <Section title="Delivery log" description="Every message this app tried to send here, newest first. A message whose fate is unclear is never sent again.">
          <Card flush>
            <SimpleTable
              caption="Delivery log"
              columns={[{ header: "When" }, { header: "Result" }, { header: "About" }]}
              rows={deliveries.map((item) => ({
                key: item.id,
                cells: [
                  <DateTime key="t" value={item.createdAt} />, <DeliveryBadge key="s" status={item.status} />,
                  <div key="a" style={{ minWidth: 180, overflowWrap: "anywhere" }}>
                    {item.kind === "test" ? "Test message" : item.subjects.join(", ")}{item.items > item.subjects.length ? ` and ${item.items - item.subjects.length} more` : ""}
                    {item.error && <div className="ui-muted">{item.error}</div>}
                  </div>,
                ],
              }))}
              empty={<EmptyState compact icon="send" title="Nothing sent yet" description="Send a test to see that it works." />}
            />
          </Card>
        </Section>
      </Stack>
    </>
  );
}
