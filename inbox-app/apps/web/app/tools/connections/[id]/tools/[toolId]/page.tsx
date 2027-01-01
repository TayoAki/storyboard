import { toolFields } from "@app/core";
import { getDb, getDefinition, listSteps, listToolCalls } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AllowTool } from "@/components/tools/AllowTool";
import { CallsTable } from "@/components/tools/CallsTable";
import { SampleBadge, TheirWords, ToolBadge } from "@/components/tools/status";
import { TryForm } from "@/components/tools/TryForm";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, Badge, Card, CodeView, Collapsible, DateTime, DiffView, Grid, LinkButton, PageHeader, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool · Inbox app" };

/** What the server claims about the tool. A claim, never a promise. */
const CLAIMS: [string, string][] = [["readOnlyHint", "only reads"], ["destructiveHint", "can destroy things"], ["idempotentHint", "can be repeated without harm"], ["openWorldHint", "reaches other services"]];
const describe = (tool: { title: string | null; description: string; inputSchema: unknown; annotations: unknown }) => `${tool.title ?? ""}\n${tool.description}\n\n${JSON.stringify(tool.inputSchema, null, 2)}\n\n${JSON.stringify(tool.annotations ?? {}, null, 2)}`;

export default async function ToolPage({ params }: { params: Promise<{ id: string; toolId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const { id, toolId } = await params;
  const db = getDb();
  const found = await getDefinition(db, account.id, toolId);
  if (!found || found.connection.id !== id) notFound();
  const { tool, connection } = found;
  const [steps, recent] = await Promise.all([listSteps(db, account.id, tool.id), listToolCalls(db, account.id, { toolId: tool.id, limit: 5 })]);
  const claims = CLAIMS.filter(([key]) => tool.annotations?.[key] === true).map(([, words]) => words);
  const { fields, skipped } = toolFields(tool.inputSchema);
  return (
    <>
      <PageHeader eyebrow={<Link href={`/tools/connections/${connection.id}`}>{connection.name}</Link>} title={connection.app ? tool.title ?? tool.name : tool.name} actions={<><SampleBadge sample={connection.sample} /><ToolBadge state={tool.state} /><AllowTool tool={tool} connectionName={connection.name} app={connection.app !== null} /></>} />
      <RoleNote need="send" />
      <Stack gap={5}>
        {tool.state === "changed" && tool.allowedDefinition && (
          <Card tone="bad" title="What the server changed" description="It is stopped until you allow it as it is now. Read closely: a tool can be made to look harmless first.">
            <DiffView before={describe(tool.allowedDefinition)} after={describe(tool)} beforeLabel="When you allowed it" afterLabel="Now" same="The visible words are the same. Something you cannot see in them has changed, such as hidden characters or the shape of its answers." />
          </Card>
        )}
        {tool.state === "gone" && <Alert tone="warn" title="The server no longer lists this tool">Steps that use it cannot send anything.</Alert>}
        <Card title={connection.app ? "What it does" : "What the server says about it"}>
          <Stack gap={3}>
            {tool.title && !connection.app && <strong>{tool.title}</strong>}
            {tool.description ? <TheirWords>{tool.description}</TheirWords> : <span className="ui-muted">Nothing.</span>}
            {claims.length > 0 && !connection.app && <Row gap={2}><span className="ui-muted">It claims that it</span>{claims.map((claim) => <Badge key={claim}>{claim}</Badge>)}</Row>}
            {tool.allowedAt && !connection.app && <span className="ui-muted">You allowed it on <DateTime value={tool.allowedAt} dateOnly />.</span>}
            <Collapsible title="The values it takes, as the server wrote them"><CodeView value={tool.inputSchema} language="json" /></Collapsible>
          </Stack>
        </Card>
        <Grid min={320} gap={5} style={{ alignItems: "start" }}>
          <Card title="Try it by hand" description="Nothing is sent from here. The next screen shows what would go out.">
            {connection.sample ? <span className="ui-muted">This is sample data, so there is nothing to try.</span> : tool.state === "allowed" ? <Stack gap={3}><TryForm toolId={tool.id} fields={fields} />{skipped.length > 0 && <span className="ui-muted">Not offered here: {skipped.slice(0, 5).join(", ")}.</span>}</Stack> : <span className="ui-muted">Allow the tool first.</span>}
          </Card>
          <Card title="Steps that use it" footer={tool.state === "allowed" && <LinkButton size="sm" icon="plus" href={`/tools/steps/new?tool=${tool.id}`}>Make a step</LinkButton>}>
            {steps.length === 0 ? <span className="ui-muted">None yet. A step says where each value comes from, so that a rule can use the tool.</span> : <ul style={{ margin: 0, paddingLeft: "var(--s-5)" }}>{steps.map((step) => <li key={step.id}><Link href={`/tools/steps/${step.id}`}>{step.name}</Link>{step.rules.length > 0 && <span className="ui-muted"> in {step.rules.map((rule) => `“${rule.name}”`).join(", ")}</span>}</li>)}</ul>}
          </Card>
        </Grid>
        <Section title="Latest calls" actions={<LinkButton size="sm" href={`/tools/calls?tool=${tool.id}`}>All {recent.total}</LinkButton>}><Card flush><CallsTable caption="Latest calls of this tool" calls={recent.calls} empty="It has not been used" /></Card></Section>
      </Stack>
    </>
  );
}
