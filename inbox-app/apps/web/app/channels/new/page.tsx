import { callbackOrigin, canEncrypt } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { NewChannelForm } from "@/components/channels/NewChannelForm";
import { Alert, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function NewChannelPage() {
  if (!(await currentAccount())) return null;
  const ready = canEncrypt();
  return (
    <>
      <PageHeader eyebrow="Channels" title="Add a channel" description="Use an address or a bot you made yourself. This app writes to it and to nothing else." actions={<HelpLink article="notifications" />} />
      <Stack gap={5}>
        {!ready && <Alert tone="bad" title="Channels cannot be saved on this server yet">The address you paste must be stored encrypted, and the server has no key for that. Whoever runs it needs to set APP_ENCRYPTION_KEY for the web app and the worker.</Alert>}
        <NewChannelForm canCallBack={callbackOrigin() !== null} ready={ready} />
      </Stack>
    </>
  );
}
