import { extraPorts } from "@app/core";
import { canEncrypt } from "@app/db";
import { ConnectionForm } from "@/components/tools/ConnectionForm";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect a tool · Inbox app" };

export default async function NewConnectionPage() {
  if (!(await currentAccount())) return null;
  return (
    <>
      <PageHeader eyebrow="Connections" title="Connect a tool" description="The app asks the server which tools it has. Nothing else happens until you allow a tool, use it, and approve what is sent." />
      <RoleNote need="mailbox" />
      <Stack gap={5}>
        <ConnectionForm canKeepSecrets={canEncrypt()} ports={extraPorts(process.env.OUTBOUND_PORTS)} />
        <Alert tone="info" title="Connect only what you trust">Whoever runs the server sees every value you approve. The app checks where it sends things, not what happens to them afterwards.</Alert>
      </Stack>
    </>
  );
}
