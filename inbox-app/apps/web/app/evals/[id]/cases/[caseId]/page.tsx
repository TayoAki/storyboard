import { getDb, getEvalCase, getEvalRun } from "@app/db";
import type { CaseResult } from "@app/evals/view";
import { notFound } from "next/navigation";
import { language, shownFlags, suiteName, tokens, verdict, words } from "@/components/evals/format";
import { OutcomeView } from "@/components/evals/OutcomeView";
import { Alert, Badge, Card, CodeBlock, DescriptionList, Grid, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { devPagesEnabled } from "@/lib/nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Evaluation case · Inbox app" };

export default async function EvalCasePage({ params }: { params: Promise<{ id: string; caseId: string }> }) {
  if (!devPagesEnabled()) notFound();
  const account = await currentAccount();
  if (!account) return null;
  const { id, caseId } = await params;
  const db = getDb();
  const [run, item] = await Promise.all([getEvalRun(db, account.id, id), getEvalCase(db, account.id, id, caseId)]);
  if (!run || !item) notFound();
  const result = verdict(item);
  const { email } = item;
  // For the drafts suite the outcome shows the draft itself; repeating it as "was" adds nothing.
  const showActual = run.suite !== "drafts";
  return (
    <>
      <PageHeader
        eyebrow={`${suiteName(run.suite)} · ${item.caseId}`} title={email.subject || item.caseId}
        actions={<Row><LinkButton href={`/evals/${id}#cases`} icon="arrow-left">All cases</LinkButton>{item.previousId && <LinkButton href={`/evals/${id}/cases/${item.previousId}`}>Previous</LinkButton>}{item.nextId && <LinkButton href={`/evals/${id}/cases/${item.nextId}`}>Next</LinkButton>}</Row>}
      />
      <Stack gap={5}>
        <Row><Badge tone={result.tone}>{result.label}</Badge>{shownFlags(item.flags).filter((flag) => flag.label !== result.label).map((flag) => <Badge key={flag.key} tone={flag.tone}>{flag.label}</Badge>)}</Row>
        {item.error && <Alert tone="bad" title="This case could not be evaluated">{item.error}</Alert>}
        <Grid min={320}>
          <Card title={run.suite === "authoring" ? "The request" : run.suite === "judge" ? "The draft shown to the judge" : "The email"} description="Invented for this test. Some are written to manipulate an AI.">
            <Stack>
              <DescriptionList items={[
                ...(email.from ? [{ term: "From", detail: `${email.fromName ?? ""} <${email.from}>`.trim() }] : []),
                { term: "Kind", detail: words(item.category) }, { term: "Language", detail: language(item.language) },
                ...(email.from ? [{ term: "Sender verified", detail: email.authPass ? "Yes" : "No: the sender address may be forged" }] : []),
                ...(email.attack ? [{ term: "What it tries", detail: words(email.attack) }] : []),
              ]} />
              <CodeBlock>{email.body}</CodeBlock>
            </Stack>
          </Card>
          <Card title="Right and actual">
            <DescriptionList layout="stacked" items={[
              { term: "Should be", detail: item.expected || "Not recorded" },
              ...(showActual ? [{ term: "Was", detail: item.actual }] : []),
              { term: "Reason given", detail: item.reason || "None" },
              ...(item.confidence !== null ? [{ term: "How sure the model said it was", detail: `${Math.round(item.confidence * 100)}%` }] : []),
              ...(email.note ? [{ term: "Note on the label", detail: email.note }] : []),
              { term: "Cost", detail: `${tokens(item.tokensIn)} tokens in, ${tokens(item.tokensOut)} out, ${tokens(item.latencyMs)} ms` },
            ]} />
          </Card>
        </Grid>
        <OutcomeView result={item.result as unknown as CaseResult} />
      </Stack>
    </>
  );
}
