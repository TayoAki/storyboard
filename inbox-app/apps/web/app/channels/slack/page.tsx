import { getDb, mySlack, slackApp } from "@app/db";
import { SlackConnect } from "@/components/channels/SlackConnect";
import { HelpLink } from "@/components/help/HelpLink";
import { Alert, Card, PageHeader, Stack } from "@/components/ui";
import { currentAccount, currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
const RESULT: Record<string, { tone: "good" | "warn" | "bad"; title: string; text: string }> = {
  done: { tone: "good", title: "Slack is connected", text: "Open the app under “Apps” in Slack and ask it something." },
  declined: { tone: "warn", title: "Nothing was connected", text: "Slack says it was cancelled. You can start again." },
  expired: { tone: "warn", title: "That took too long", text: "The way back from Slack works once, for 15 minutes. Start again." },
  failed: { tone: "bad", title: "Slack did not accept it", text: "Start again. If it goes on, whoever runs this installation should check the Slack settings." },
  unavailable: { tone: "bad", title: "Slack is not set up here", text: "Whoever runs this installation has to do that first." },
};

export default async function SlackPage({ searchParams }: { searchParams: Promise<{ slack?: string }> }) {
  const account = await currentAccount();
  const session = await currentSession();
  if (!account || !session) return null;
  const links = await mySlack(getDb(), session.user.id);
  const result = RESULT[(await searchParams).slack ?? ""];
  return (
    <>
      <PageHeader eyebrow="Channels" title="Assistant in Slack" description="Ask about your mail, and have things done, without leaving Slack. It is the same assistant as on the Chat screen." actions={<HelpLink article="assistant-in-slack" />} />
      <Stack gap={5}>
        {result && <Alert tone={result.tone} title={result.title}>{result.text}</Alert>}
        {slackApp()
          ? <SlackConnect mailbox={{ id: account.id, email: account.email }} links={links.map(({ teamId, name, mailboxId, mailbox }) => ({ teamId, name, mailboxId, mailbox }))} />
          : <Alert tone="info" title="Slack is not set up on this server yet">Whoever runs it has to register a Slack app once and add its three keys to the settings. After that everybody connects with one press.</Alert>}
        <Card title="What it can do there">
          <ul style={{ margin: 0, paddingLeft: "var(--s-5)" }}>
            <li>Say what is new, what needs an answer, and why the app did something.</li>
            <li>Archive, label, add tasks, write drafts, and use your connected apps. You press a button each time.</li>
            <li>Mentioned in a channel, it answers so that only you can see it.</li>
          </ul>
        </Card>
      </Stack>
    </>
  );
}
