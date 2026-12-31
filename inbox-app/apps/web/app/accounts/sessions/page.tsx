import { getDb, listSessions } from "@app/db";
import { redirect } from "next/navigation";
import { HelpLink } from "@/components/help/HelpLink";
import { SessionList } from "@/components/accounts/SessionList";
import { DescriptionList, LinkButton, PageHeader, Section, Stack } from "@/components/ui";
import { currentSession } from "@/lib/account";
import { describeUserAgent } from "@/lib/auth/policy";

export const metadata = { title: "Signed-in devices · Inbox app" };
export const dynamic = "force-dynamic";

export default async function SessionsPage() {
  const session = await currentSession();
  if (!session) redirect("/login?next=%2Faccounts%2Fsessions");
  const sessions = await listSessions(getDb(), session.user.id);
  return (
    <>
      <PageHeader
        title="Signed-in devices"
        description="Everywhere you are signed in. Sign a device out if you no longer use it or do not recognise it."
        actions={<><HelpLink article="sign-in-and-devices" /><LinkButton href="/accounts" icon="inbox">Mailboxes</LinkButton></>}
      />
      <Stack gap={6}>
        <SessionList
          sessions={sessions.map((entry) => ({
            id: entry.id, device: describeUserAgent(entry.userAgent), method: entry.method, current: entry.id === session.id,
            createdAt: entry.createdAt.toISOString(), lastUsedAt: entry.lastUsedAt.toISOString(),
          }))}
        />
        <Section title="Your sign-in">
          <DescriptionList
            items={[
              { term: "Signed in as", detail: session.user.email },
              ...(session.user.name ? [{ term: "Name", detail: session.user.name }] : []),
              { term: "How long a sign-in lasts", detail: "30 days after it was last used, and never more than 90 days. Then you sign in again." },
            ]}
          />
        </Section>
      </Stack>
    </>
  );
}
