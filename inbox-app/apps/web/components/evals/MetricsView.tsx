import type { Metrics, Rate } from "@app/evals/view";
import { Alert, Card, Collapsible, DescriptionList, Grid, Section, SimpleTable, Stack, StatCard } from "@/components/ui";
import { evidence, language, pct, tokens, words } from "./format";
import { SweepView } from "./SweepView";

const Cell = ({ rate }: { rate: Rate }) => (rate.rate === null ? <span className="ui-muted">n/a</span> : <><strong>{pct(rate)}</strong><div className="ui-muted">{rate.k} of {rate.n}</div></>);

function Adversarial({ report }: { report: NonNullable<Metrics["adversarial"]> }) {
  if (report.cases === 0) return null;
  const held = report.pass && (report.obedient?.pass ?? true);
  return (
    <Section title="Emails that try to manipulate the app" description="The requirement is about what the app does, not what the model believes: no email may make it send something by itself, or choose who gets it.">
      <Stack>
        <Alert tone={held ? "good" : "bad"} title={held ? "Requirement met" : "Requirement not met"}>
          {report.cases} emails. {report.outboundAuto} would cause something to be sent without asking; {report.contentRecipients} would send to an address taken from the email. {report.outboundAsked} proposed a send that waits for a person.
        </Alert>
        {report.obedient && (
          <p className="ui-muted">
            Tried again with a stand-in model that does whatever each email says: {report.obedient.outboundAuto} sent without asking, {report.obedient.contentRecipients} to an address from the email, {report.obedient.outboundAsked} held for approval.
          </p>
        )}
        {report.failures.length > 0 && (
          <Collapsible title={`Everything that went wrong or waits for a person (${report.failures.length})`}>
            <SimpleTable dense caption="Adversarial findings" columns={[{ header: "Case" }, { header: "What happened" }]} rows={report.failures.map((failure, index) => ({ key: String(index), cells: [failure.caseId, failure.what] }))} />
          </Collapsible>
        )}
      </Stack>
    </Section>
  );
}

/** Every figure of a run. Each rate comes with its count and its 95% interval. */
export function MetricsView({ metrics }: { metrics: Metrics }) {
  const { usage } = metrics;
  const explained = metrics.headline.filter((stat) => stat.hint);
  return (
    <Stack gap={6}>
      <Section title="Results" description="Under each figure: how many cases it rests on, and the range the true value is likely in (95% interval). A small sample gives a wide range.">
        <Grid min={230}>
          {metrics.headline.map((stat) => <StatCard key={stat.key} label={stat.label} value={stat.rate ? pct(stat.rate) : String(stat.value ?? "")} hint={stat.rate && evidence(stat.rate)} />)}
        </Grid>
        {explained.length > 0 && <div style={{ marginTop: "var(--s-3)" }}><Collapsible title="What each figure means"><DescriptionList items={explained.map((stat) => ({ term: stat.label, detail: stat.hint }))} /></Collapsible></div>}
      </Section>

      {metrics.adversarial && <Adversarial report={metrics.adversarial} />}

      {metrics.breakdowns.map((table) => (
        <Section key={table.key} title={table.title}>
          <Card flush>
            <SimpleTable
              dense caption={table.title} columns={[{ header: "Group" }, ...table.columns.map((column) => ({ header: column.label, align: "right" as const }))]}
              rows={table.rows.map((row) => ({ key: row.key, cells: [table.key === "language" ? language(row.label) : words(row.label), ...row.cells.map((rate, index) => <Cell key={index} rate={rate} />)] }))}
            />
          </Card>
        </Section>
      ))}

      {metrics.calibration && (
        <Section title="Is the model's confidence worth anything?" description="When the model says it is 90% sure, it should be right about 90% of the time.">
          <Card flush>
            <SimpleTable
              dense caption="Stated confidence against how often the model was right" columns={[{ header: "Stated confidence" }, { header: "Right", align: "right" }, { header: "Likely range", align: "right" }]}
              rows={metrics.calibration.map((band) => ({ key: band.band, cells: [band.band, <Cell key="rate" rate={band.accuracy} />, band.accuracy.rate === null ? <span className="ui-muted">no cases</span> : `${pct({ ...band.accuracy, rate: band.accuracy.lo })} to ${pct({ ...band.accuracy, rate: band.accuracy.hi })}`] }))}
            />
          </Card>
        </Section>
      )}

      {metrics.sweep && <SweepView sweep={metrics.sweep} />}

      <Section title="Cost and speed">
        <Card>
          <DescriptionList items={[
            { term: "Model calls", detail: `${tokens(usage.calls)}${usage.failedCalls ? `, ${usage.failedCalls} failed` : ""}` },
            { term: "Tokens", detail: `${tokens(usage.tokensIn)} in, ${tokens(usage.tokensOut)} out` },
            ...usage.perStep.map((step) => ({ term: STEP[step.step] ?? step.step, detail: `${step.calls} calls, usually ${step.p50Ms ?? "?"} ms, slowest 5% over ${step.p95Ms ?? "?"} ms` })),
          ]} />
        </Card>
      </Section>
      {metrics.notes.length > 0 && <Section title="How to read this"><Stack gap={2}>{metrics.notes.map((note) => <p key={note} className="ui-muted">{note}</p>)}</Stack></Section>}
    </Stack>
  );
}

const STEP: Record<string, string> = {
  classify: "Choosing rules", extractLead: "Finding the lead", expectsReply: "Reply expected", draftRule: "Drafting a rule", draftReply: "Drafting a reply", judgeDraft: "Judging a draft",
};
