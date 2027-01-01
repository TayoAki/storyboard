import { countToolProblems, getDb, hasToolSamples, listConnections, listSteps, listToolCalls, listUnpreparedCalls, listWaitingCalls, listWebhooks } from "@app/db";
import Link from "next/link";
import { CallsTable } from "@/components/tools/CallsTable";
import { SampleButton } from "@/components/tools/SampleButtons";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { Alert, Card, EmptyState, Grid, LinkButton, PageHeader, Row, Section, Stack, StatCard } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connected tools · Inbox app" };

export default async function ToolsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [connections, steps, waiting, missed, webhooks, recent, problems, samples] = await Promise.all([
    listConnections(db, account.id), listSteps(db, account.id), listWaitingCalls(db, account.id), listUnpreparedCalls(db, account.id), listWebhooks(db, account.id), listToolCalls(db, account.id, { limit: 5 }), countToolProblems(db, account.id), hasToolSamples(db, account.id),
  ]);
  const count = waiting.length + missed.length;
  const changed = connections.flatMap((connection) => (connection.changed ? [connection] : []));
  const failing = connections.filter((connection) => connection.status === "failed");
  const stopped = webhooks.filter((webhook) => webhook.status === "paused" && webhook.pausedBy === "failures");
  const empty = connections.length === 0 && webhooks.length === 0;
  return (
    <>
      <PageHeader title="Connected tools" description="The steps your rules use, what was sent, and links to your own programs and other AI tools." actions={account.provider === "sandbox" && <SampleButton filled={samples} />} />
      <ToolsNav waiting={count} />
      <Stack gap={5}>
        {problems > 0 && (
          <Alert tone="bad" title={problems === 1 ? "Something needs a look" : `${problems} things need a look`}>
            <ul style={{ margin: 0, paddingLeft: "var(--s-5)" }}>
              {failing.map((entry) => <li key={entry.id}><Link href={`/tools/connections/${entry.id}`}>{entry.name}</Link>: {entry.error}</li>)}
              {changed.map((entry) => <li key={`c${entry.id}`}><Link href={`/tools/connections/${entry.id}`}>{entry.name}</Link> has changed what it says about {entry.changed === 1 ? "a tool" : `${entry.changed} tools`} you allowed.</li>)}
              {stopped.map((entry) => <li key={entry.id}><Link href={`/tools/webhooks/${entry.id}`}>{entry.name}</Link> stopped: {entry.pausedReason}</li>)}
            </ul>
          </Alert>
        )}
        {empty ? (
          <EmptyState icon="external" title="Nothing is connected yet" description="Connect a tool that offers a tool server (MCP), or have your own program told what happens. A recipe is a good place to start."
            action={<Row gap={2} justify="center"><LinkButton variant="primary" icon="plus" href="/tools/connections/new">Connect a tool</LinkButton><LinkButton href="/tools/webhooks/new">Make a webhook</LinkButton><LinkButton href="/tools/recipes">See recipes</LinkButton></Row>} />
        ) : (
          <>
            <Grid min={180}>
              <StatCard label="Waiting for you" value={count} hint={<Link href="/tools/approvals">Look at them</Link>} />
              <StatCard label="Connections" value={connections.length} hint={`${connections.reduce((sum, entry) => sum + entry.allowed, 0)} tools allowed`} />
              <StatCard label="Steps for your rules" value={steps.length} hint={`${steps.filter((step) => step.rules.length).length} used by a rule`} />
              <StatCard label="Webhooks" value={webhooks.length} hint={`${webhooks.reduce((sum, entry) => sum + entry.delivered, 0)} delivered in 7 days`} />
            </Grid>
            <Section title="Latest calls" actions={<LinkButton size="sm" href="/tools/calls">All calls</LinkButton>}><Card flush><CallsTable caption="Latest calls" calls={recent.calls} empty="No tool has been used yet" /></Card></Section>
          </>
        )}
        <Card title="What keeps this safe" footer={<LinkButton size="sm" href="/tools/safety">How it works, and what it cannot do</LinkButton>}>
          <ul style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
            <li>Nothing is changed anywhere without you: you see the service, the tool and every value first, and that is what is sent. Looking things up in an app runs by itself only where you let the assistant do so.</li>
            <li>Only public https addresses are called. Redirects are not followed.</li>
            <li>What a tool says about itself, and what it answers, is shown to you as text. It decides nothing.</li>
          </ul>
        </Card>
      </Stack>
    </>
  );
}
