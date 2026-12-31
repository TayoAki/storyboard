import { getDb, listEvalRuns } from "@app/db";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { active } from "@/components/evals/format";
import { RunsTable } from "@/components/evals/RunsTable";
import { Card, EmptyState, LinkButton, PageHeader, Row } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { devPagesEnabled } from "@/lib/nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Evaluations · Inbox app" };

export default async function EvalsPage() {
  if (!devPagesEnabled()) notFound();
  const account = await currentAccount();
  if (!account) return null;
  const runs = await listEvalRuns(getDb(), account.id);
  return (
    <>
      <PageHeader
        title="Evaluations"
        description="Measure the AI and the rule engine on a fixed set of invented, labelled emails. Your own mail is never used and nothing is sent."
        actions={<Row><LinkButton href="/evals/dataset">Dataset</LinkButton>{runs.length > 1 && <LinkButton href="/evals/compare">Compare</LinkButton>}<LinkButton href="/evals/new" variant="primary" icon="plus">New run</LinkButton></Row>}
      />
      {runs.some((run) => active(run.status)) && <AutoRefresh seconds={2} />}
      {runs.length === 0
        ? <Card><EmptyState icon="chart" title="No runs yet" description="Start with a small sample: you see what it would cost before any model is called." action={<LinkButton href="/evals/new" variant="primary">New run</LinkButton>} /></Card>
        : <Card flush><RunsTable runs={runs} /></Card>}
    </>
  );
}
