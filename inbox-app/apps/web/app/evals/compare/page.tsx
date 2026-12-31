import { compareEvalRuns, getDb, listEvalRuns } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CompareForm } from "@/components/evals/CompareForm";
import { evidence, language, metricsOf, pct, suiteName, words } from "@/components/evals/format";
import { Alert, Badge, Card, EmptyState, Grid, PageHeader, Section, SimpleTable, Stack, StatCard, type Tone } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { devPagesEnabled } from "@/lib/nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Compare evaluations · Inbox app" };

const CHANGE: Record<"fixed" | "broke" | "changed", { label: string; tone: Tone }> = { fixed: { label: "Fixed", tone: "good" }, broke: { label: "Broke", tone: "bad" }, changed: { label: "Different answer", tone: "neutral" } };
const ORDER = ["broke", "fixed", "changed"];
const when = (date: Date) => date.toISOString().slice(0, 16).replace("T", " ");

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ a?: string; b?: string }> }) {
  if (!devPagesEnabled()) notFound();
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const { a = "", b = "" } = await searchParams;
  const [runs, result] = await Promise.all([listEvalRuns(db, account.id, 200), a && b ? compareEvalRuns(db, account.id, a, b) : null]);
  const choices = runs.filter((run) => run.processed > 0).map((run) => ({ id: run.id, suite: run.suite, label: `${when(run.createdAt)} UTC, ${suiteName(run.suite)}, ${run.processed} cases, ${run.model}` }));
  const both = result && !("error" in result) ? result : null;
  const beforeStats = both && metricsOf(both.a)?.headline;
  const afterStats = both && metricsOf(both.b)?.headline;
  return (
    <>
      <PageHeader title="Compare two runs" description="See case by case what changed after a new prompt, a new model or a new engine." />
      <Stack gap={6}>
        {choices.length < 2 ? <Card><EmptyState icon="chart" title="Nothing to compare yet" description="You need two runs that measured the same thing." /></Card> : <CompareForm key={`${a}:${b}`} runs={choices} a={a} b={b} />}
        {a && b && !result && <Alert tone="bad" title="One of these runs no longer exists">Choose two others.</Alert>}
        {result && "error" in result && <Alert tone="warn">{result.error}</Alert>}
        {both && (
          <>
            {both.a.datasetVersion !== both.b.datasetVersion && <Alert tone="warn" title="The dataset changed between these runs">Cases may have different labels. Differences below may come from the dataset, not the app.</Alert>}
            <Section title="Case by case" description={`${both.shared} cases are in both runs.${both.onlyA + both.onlyB ? ` ${both.onlyA + both.onlyB} are in only one and are left out.` : ""}`}>
              <Grid min={180}>
                <StatCard label="Broke" value={both.broke} hint="Right before, wrong after" />
                <StatCard label="Fixed" value={both.fixed} hint="Wrong before, right after" />
                <StatCard label="Different answer" value={both.changed} hint="Same verdict" />
                <StatCard label="No change" value={both.same} />
              </Grid>
            </Section>
            {both.broke + both.fixed > 0 && both.broke + both.fixed < 10 && <Alert tone="info">Only {both.broke + both.fixed} cases changed between right and wrong. That is too few to call one run better: the same prompt run twice can differ by as much.</Alert>}
            {beforeStats && afterStats && (
              <Section title="Main figures" description={both.onlyA + both.onlyB ? "Over all cases of each run, including those only one of them has, so these are not a like-for-like comparison." : undefined}>
                <Card flush>
                  <SimpleTable caption="Main figures of both runs" columns={[{ header: "Measure" }, { header: "Before", align: "right" }, { header: "After", align: "right" }]}
                    rows={beforeStats.filter((stat) => stat.rate).map((stat) => {
                      const after = afterStats.find((other) => other.key === stat.key)?.rate;
                      return { key: stat.key, cells: [stat.label, <span key="a"><strong>{pct(stat.rate!)}</strong><div className="ui-muted">{evidence(stat.rate!)}</div></span>, after ? <span key="b"><strong>{pct(after)}</strong><div className="ui-muted">{evidence(after)}</div></span> : "n/a"] };
                    })} />
                </Card>
              </Section>
            )}
            <Section title="What changed">
              <Card flush>
                <SimpleTable caption="Cases that changed" columns={[{ header: "Case" }, { header: "Change" }, { header: "Should be" }, { header: "Before" }, { header: "After" }]} empty={<EmptyState compact title="Every case gave the same answer" />}
                  rows={[...both.flips].sort((x, y) => ORDER.indexOf(x.change) - ORDER.indexOf(y.change)).map((flip) => ({ key: flip.caseId, cells: [
                    <span key="c" style={{ overflowWrap: "anywhere" }}><Link href={`/evals/${both.b.id}/cases/${flip.caseId}`}><strong>{flip.email.subject || flip.caseId}</strong></Link><div className="ui-muted">{flip.caseId} · {words(flip.category)} · {language(flip.language)}</div></span>,
                    <Badge key="b" tone={CHANGE[flip.change].tone}>{CHANGE[flip.change].label}</Badge>, flip.expected, flip.a.actual, flip.b.actual,
                  ] }))} />
              </Card>
            </Section>
          </>
        )}
      </Stack>
    </>
  );
}
