import { may, parsePublicUrl, QR_MAX_BYTES, qrSvgPath } from "@app/core";
import { canEncrypt, deviceChannel, getDb, getNotifySettings, listChannels, listDevices, pushPublicKey, rulesForChannel } from "@app/db";
import { headers } from "next/headers";
import { RuleSwitches } from "@/components/channels/RuleSwitches";
import { HelpLink } from "@/components/help/HelpLink";
import { ApprovalSwitch, DeviceCard } from "@/components/phone/DeviceCard";
import { InstallCard } from "@/components/phone/InstallCard";
import { Alert, Card, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount, currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "On your phone · Inbox app" };

export default async function PhonePage() {
  const [session, account] = await Promise.all([currentSession(), currentAccount()]);
  if (!session || !account) return null;
  const db = getDb();
  const channel = await deviceChannel(db, account.id, session.user.id);
  const [devices, settings, channels, rules, host] = await Promise.all([
    channel ? listDevices(db, channel.id, session.id) : [], getNotifySettings(db, account.id), listChannels(db, account.id), channel ? rulesForChannel(db, account.id, channel.id) : [], headers().then((all) => all.get("host")),
  ]);
  const address = `${parsePublicUrl(process.env.APP_URL)?.origin ?? `http://${host ?? "localhost"}`}/phone`;
  const approvals = channels.find((entry) => entry.id === settings.reviewChannelId);
  const mailbox = may(session.mailbox, "mailbox");
  return (
    <>
      <PageHeader title="On your phone" description="Your inbox as an app, and a notification when something needs you." actions={<><HelpLink article="on-your-phone" /><LinkButton href="/notifications" icon="bell">Quiet hours and history</LinkButton></>} />
      <Stack gap={5}>
        <InstallCard address={address} qr={Buffer.byteLength(address) <= QR_MAX_BYTES ? qrSvgPath(address) : null} />
        {channel?.status === "paused" && <Alert tone="warn" title="Nothing is being sent">The channel of your devices is paused. Turn notifications off and on again to go on.</Alert>}
        <DeviceCard publicKey={canEncrypt() ? pushPublicKey() : null} channelId={channel?.id ?? null} mayAdd={may(session.mailbox, "act")} devices={devices.map(({ id, label, current, lastOkAt }) => ({ id, label, current, lastOkAt: lastOkAt?.toISOString() ?? null }))} />
        {channel && devices.length > 0 && (
          <>
            <Card title="What to tell you"><ApprovalSwitch on={approvals?.id === channel.id} elsewhere={approvals && approvals.id !== channel.id ? approvals.name : null} disabled={!mailbox} /></Card>
            <RuleSwitches channelId={channel.id} url="/api/phone/rules" title="New emails, by rule" rules={rules} />
          </>
        )}
      </Stack>
    </>
  );
}
