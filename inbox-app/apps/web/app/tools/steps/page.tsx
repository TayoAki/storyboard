import { SOURCE_LABEL } from "@app/core";
import { getDb, listSteps, usableTools } from "@app/db";
import Link from "next/link";
import { ToolBadge, Wrap } from "@/components/tools/status";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { RoleNote } from "@/components/tools/RoleNote";
import { Card, EmptyState, LinkButton, PageHeader, SimpleTable } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool steps · Inbox app" };

export default async function StepsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const [steps, tools] = await Promise.all([listSteps(getDb(), account.id), usableTools(getDb(), account.id)]);
  const add = <LinkButton href="/tools/steps/new" variant="primary" icon="plus">Make a step</LinkButton>;
  return (
    <>
      <PageHeader title="Steps" description="A step is one tool with its values filled in: some the same every time, some from the email. A rule uses a step, never a tool on its own." actions={steps.length > 0 && add} />
      <ToolsNav />
      <RoleNote need="rules" />
      {steps.length === 0 ? (
        <EmptyState icon="list" title="No steps yet" description={tools.length ? "Choose a tool you have allowed and say what it should be given." : "First connect a service and allow one of its tools."} action={tools.length ? add : <LinkButton href="/tools/connections" variant="primary">Go to connections</LinkButton>} />
      ) : (
        <Card flush>
          <SimpleTable
            caption="Steps"
            columns={[{ header: "Step" }, { header: "Tool" }, { header: "Values" }, { header: "Used by" }]}
            rows={steps.map((step) => ({
              key: step.id,
              cells: [
                <Wrap key="n"><Link href={`/tools/steps/${step.id}`}>{step.name}</Link></Wrap>,
                <Wrap key="t">{step.toolName}<div className="ui-muted">{step.connectionName}</div>{step.toolState !== "allowed" && <ToolBadge state={step.toolState} />}</Wrap>,
                <Wrap key="v" min={200}>{Object.entries(step.values).map(([name, value]) => <div key={name}><span className="ui-muted">{name}:</span> {value.source === "fixed" ? `“${(value.text ?? "").slice(0, 60)}”` : SOURCE_LABEL[value.source]}</div>)}</Wrap>,
                <Wrap key="r">{step.rules.length ? step.rules.map((rule) => <div key={rule.id}><Link href={`/rules/${rule.id}`}>{rule.name}</Link></div>) : <span className="ui-muted">No rule yet</span>}</Wrap>,
              ],
            }))}
          />
        </Card>
      )}
    </>
  );
}
