import { getDb, getDefinition, getStep, listToolCalls } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CallsTable } from "@/components/tools/CallsTable";
import { RemoveButton } from "@/components/tools/StepControls";
import { StepForm } from "@/components/tools/StepForm";
import { ToolBadge } from "@/components/tools/status";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, Card, LinkButton, PageHeader, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool step · Inbox app" };

export default async function StepPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const step = await getStep(db, account.id, (await params).id);
  if (!step) notFound();
  const [found, recent] = await Promise.all([getDefinition(db, account.id, step.toolId), listToolCalls(db, account.id, { stepId: step.id, limit: 10 })]);
  if (!found) notFound();
  const { tool, connection } = found;
  return (
    <>
      <PageHeader eyebrow={<Link href="/tools/steps">Steps</Link>} title={step.name} description={`Uses ${tool.name} on ${connection.name}.`} actions={<><ToolBadge state={tool.state} /><RemoveButton url={`/api/tools/steps/${step.id}`} name={step.name} message="Past calls stay in the log." back="/tools/steps" /></>} />
      <RoleNote need="rules" />
      <Stack gap={5}>
        {tool.state !== "allowed" && <Alert tone="bad" title="This step cannot send anything now" actions={<LinkButton size="sm" href={`/tools/connections/${connection.id}/tools/${tool.id}`}>Look at the tool</LinkButton>}>{tool.state === "changed" ? "The server has changed what it says about the tool." : tool.state === "gone" ? "The server no longer has the tool." : "You no longer allow the tool."}</Alert>}
        <Card title="Rules that use it">
          {step.rules.length ? <ul style={{ margin: 0, paddingLeft: "var(--s-5)" }}>{step.rules.map((rule) => <li key={rule.id}><Link href={`/rules/${rule.id}`}>{rule.name}</Link></li>)}</ul>
            : <span className="ui-muted">None yet. Open a rule, choose “Use a connected tool” and pick this step. <Link href="/rules">Go to your rules</Link></span>}
        </Card>
        <StepForm key={step.updatedAt.getTime()} tools={[{ id: tool.id, name: tool.name, title: tool.title, connectionName: connection.name, inputSchema: tool.inputSchema }]} step={{ id: step.id, name: step.name, toolId: tool.id, values: step.values }} />
        <Section title="Calls made with it"><Card flush><CallsTable caption="Calls made with this step" calls={recent.calls} empty="No email has used it yet" /></Card></Section>
      </Stack>
    </>
  );
}
