import { may } from "@app/core";
import { appsFromEnv, getApp, getDb, listTeams } from "@app/db";
import { ConnectApp } from "@/components/apps/AppControls";
import { TeamsConnect } from "@/components/channels/TeamsConnect";
import { FeatureNote } from "@/components/company/FeatureNote";
import { HelpLink } from "@/components/help/HelpLink";
import { Alert, Card, PageHeader, Stack } from "@/components/ui";
import { currentMember, currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Assistant in Teams · Inbox app" };

export default async function TeamsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  const session = await currentSession();
  if (!member || !session) return null;
  const { account, actor } = member;
  const db = getDb();
  const [links, app, query] = await Promise.all([listTeams(db, { userId: session.user.id, mailboxId: account.id }), getApp(db, "microsoft_teams"), searchParams]);
  const problem = typeof query.problem === "string" ? query.problem.slice(0, 200) : null;
  const ready = app?.ready && appsFromEnv() !== null;
  return (
    <>
      <PageHeader eyebrow="Channels" title="Assistant in Teams" description="Ask about your mail, and have things done, without leaving Microsoft Teams. It is the same assistant as on the Chat screen." actions={<HelpLink article="assistant-in-teams" />} />
      <FeatureNote feature="chat" />
      <Stack gap={5}>
        {problem && <Alert tone="bad" title="Teams was not connected">{problem}</Alert>}
        {links.map((link) => <TeamsConnect key={link.connectionId} link={link} mailbox={account.email} />)}
        {!links.some((link) => link.mine) && (ready
          ? <Card title="Connect Teams" description="Sign in with the account of your work or school. Personal accounts do not have this chat.">{may(actor, "mailbox") ? <ConnectApp slug="microsoft_teams" name="Microsoft Teams" way={app.way} back="/channels/teams">Connect Microsoft Teams</ConnectApp> : <p className="ui-muted" style={{ margin: 0 }}>Only the owner and admins of this mailbox can connect apps to it.</p>}</Card>
          : <Alert tone="info" title="Teams cannot be connected on this server yet">Whoever runs it has to set up apps first.</Alert>)}
        <Card title="What it can do there">
          <ul style={{ margin: 0, paddingLeft: "var(--s-5)" }}>
            <li>Say what is new, what needs an answer, and why the app did something.</li>
            <li>Archive, label, add tasks, write drafts, and use your connected apps. It shows you what it would do, and you answer yes or no.</li>
            <li>It writes only in the chat you have with yourself. Nobody else sees it.</li>
          </ul>
        </Card>
      </Stack>
    </>
  );
}
