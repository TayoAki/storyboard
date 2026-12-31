import { getDb, getEvalRun, listEvalCases, type EvalCaseFilter } from "@app/db";
import { SUITE_INFO } from "@app/evals/view";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { CASE_FILTERS, CasesTable } from "@/components/evals/CasesTable";
import { active, metricsOf, STATUS, suiteName, tokens } from "@/components/evals/format";
import { MetricsView } from "@/components/evals/MetricsView";
import { RunActions } from "@/components/evals/RunActions";
import { Alert, Badge, Card, DateTime, KeyValue, PageHeader, ProgressBar, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { devPagesEnabled } from "@/lib/nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Evaluation run · Inbox app" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ show?: string; page?: string }> };

export default async function EvalRunPage({ params, searchParams }: Props) {
  if (!devPagesEnabled()) notFound();
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const run = await getEvalRun(db, account.id, id);
  if (!run) notFound();
  const filter: EvalCaseFilter = CASE_FILTERS.find((item) => item.value === query.show)?.value ?? (run.status === "done" ? "failing" : "all");
  const cases = run.processed > 0 ? await listEvalCases(db, run.id, filter) : [];
  const metrics = metricsOf(run);
  const unfinished = run.processed < run.total;

  return (
    <>
      <PageHeader
        eyebrow="Evaluation" title={suiteName(run.suite)} description={SUITE_INFO[run.suite].description}
        actions={<RunActions id={run.id} status={run.status} hasResults={run.processed > 0} canContinue={run.total > 0 && (run.status === "paused" || ((run.status === "cancelled" || run.status === "failed") && (unfinished || run.errors > 0)) || (run.status === "done" && run.errors > 0))} />}
      />
      {active(run.status) && <AutoRefresh seconds={2} />}
      <Stack gap={6}>
        <Card>
          <Stack>
            <Row gap={4}>
              <Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>
              <KeyValue label="Model">{run.model}</KeyValue>
              <KeyValue label="Cases">{run.sampleLimit ? `sample of ${run.total}` : `all ${run.total}`}</KeyValue>
              <KeyValue label="Threshold">{run.threshold.toFixed(2)}</KeyValue>
              <KeyValue label="Tokens">{tokens(run.tokensIn + run.tokensOut)}</KeyValue>
              <KeyValue label="Started"><DateTime value={run.startedAt ?? run.createdAt} /></KeyValue>
            </Row>
            {run.total > 0 && run.status !== "done" && <ProgressBar label="Cases finished" value={run.processed} max={run.total} />}
            {run.status === "ready" && run.estimate && <p>About {tokens(run.estimate.calls)} model calls and {tokens(run.estimate.tokensIn + run.estimate.tokensOut)} tokens. No model has been called yet.</p>}
            {run.error && <Alert tone={run.status === "paused" ? "warn" : "bad"} title={run.status === "paused" ? "This run is waiting" : "This run stopped early"}>{run.error}</Alert>}
            {run.status === "done" && run.errors > 0 && <Alert tone="warn" title={`${run.errors} ${run.errors === 1 ? "case" : "cases"} could not be evaluated`}>They are left out of every figure below.</Alert>}
            {metrics && unfinished && <Alert tone="warn" title="Only part of the cases ran">The figures below cover {run.processed} of {run.total}.</Alert>}
            <p className="ui-muted">Dataset {run.datasetVersion ?? "not known yet"} · prompts {run.promptFingerprint ?? "not known yet"}. Runs are comparable only when the dataset is the same; the prompt mark changes when a prompt does.</p>
          </Stack>
        </Card>
        {metrics && <MetricsView metrics={metrics} />}
        {run.processed > 0 && <Section id="cases" title="Cases" description="Open one to see the email, the label and what the app would have done."><CasesTable runId={run.id} rows={cases} filter={filter} page={Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1)} /></Section>}
      </Stack>
    </>
  );
}
