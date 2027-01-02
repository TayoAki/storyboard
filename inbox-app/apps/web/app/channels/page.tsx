import { getDb, listChannels, MAX_CHANNELS } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { ChannelStatus, KIND_NAME } from "@/components/channels/status";
import { Card, EmptyState, Grow, LinkButton, PageHeader, RelativeTime, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ChannelsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const channels = await listChannels(getDb(), account.id);
  return (
    <>
      <AutoRefresh seconds={10} />
      <PageHeader
        title="Channels"
        description="Your phone, Slack, Teams and Telegram: where this app can tell you things, and where you can ask it."
        actions={<><HelpLink article="notifications" /><LinkButton href="/phone" icon="phone">On your phone</LinkButton><LinkButton href="/channels/slack" icon="chat">Assistant in Slack</LinkButton><LinkButton href="/channels/teams" icon="chat">Assistant in Teams</LinkButton><LinkButton href="/notifications" icon="bell">What to send</LinkButton>{channels.length > 0 && channels.length < MAX_CHANNELS && <LinkButton href="/channels/new" variant="primary" icon="plus">Add a channel</LinkButton>}</>}
      />
      {channels.length === 0 ? (
        <EmptyState icon="bell" title="No channels yet" description="Turn on your phone, or connect Slack or Telegram, to hear about emails a rule picks out, things waiting for your approval, and conversations that have waited too long." action={<LinkButton href="/channels/new" variant="primary" icon="plus">Add a channel</LinkButton>} />
      ) : (
        <Stack gap={3}>
          {channels.map((channel) => (
            <Card key={channel.id}>
              <Row align="start" gap={3}>
                <Grow style={{ flexBasis: 240 }}>
                  <Row gap={2}><strong>{channel.name}</strong><ChannelStatus channel={channel} /></Row>
                  <div className="ui-muted">
                    {KIND_NAME[channel.kind]}{channel.botName ? ` · @${channel.botName}` : channel.hint ? ` · ends in ${channel.hint}` : ""}{channel.chatLabel ? ` · to ${channel.chatLabel}` : ""}
                    {channel.lastOkAt && <> · last delivery <RelativeTime value={channel.lastOkAt} /></>}
                  </div>
                  {(channel.pausedReason || channel.setupError) && <div>{channel.pausedReason ?? channel.setupError}</div>}
                </Grow>
                <LinkButton size="sm" href={channel.kind === "push" ? "/phone" : `/channels/${channel.id}`} aria-label={`Open ${channel.name}`}>Open</LinkButton>
              </Row>
            </Card>
          ))}
        </Stack>
      )}
    </>
  );
}
