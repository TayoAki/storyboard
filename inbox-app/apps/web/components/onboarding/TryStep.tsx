"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, EmptyState, LinkButton, ProgressBar, Row, Stack, useApi } from "@/components/ui";
import { inProgress, outcomeOf, plural, rulesOf, stuckInQueue, WORKER_HINT } from "@/components/lab/types";
import { useRun } from "@/components/lab/useRun";

const SHOWN = 8;

/** What the rules would do with the mail that is there now, and one press to do it. */
export function TryStep({ runId, sandbox, onRun, onFinish }: { runId: string | null; sandbox: boolean; onRun: (runId: string) => void; onFinish: () => void }) {
  const api = useApi();
  const { detail, gone, refresh } = useRun(runId);
  const [applied, setApplied] = useState(false);
  const again = async () => {
    const result = await api.run<{ id: string }>("/api/lab/runs", { body: { kind: "recent", limit: 50 }, refresh: false });
    if (result.ok) onRun(result.data.id);
  };
  const fill = async () => {
    if ((await api.run("/api/lab/sandbox-mail", { refresh: false })).ok) await again();
  };
  const working = Boolean(detail && detail.backfill.requested > detail.backfill.done + detail.backfill.failed);
  // Ready to leave as soon as the mail has been handled.
  useEffect(() => {
    if (applied && detail && detail.backfill.requested > 0 && !working) onFinish();
  }, [applied, detail, working, onFinish]);

  const error = api.error && <Alert tone="bad" title="That did not work">{api.error}</Alert>;
  const finish = (label: string, primary = false) => <Button variant={primary ? "primary" : "secondary"} iconEnd="arrow-right" onClick={onFinish}>{label}</Button>;
  if (!runId || gone) return <Stack gap={4}><span>Try your rules on the mail you already have. Nothing changes until you say so.</span>{error}<Row><Button variant="primary" icon="eye" loading={api.busy} onClick={again}>Try them</Button>{finish("Only new mail from now on")}</Row></Stack>;
  if (!detail || inProgress(detail.run)) {
    const run = detail?.run;
    return (
      <Stack gap={4}>
        <ProgressBar label={run && run.status === "running" && run.total ? `Checked ${run.totals.checked} of ${plural(run.total, "email")}` : "Reading your newest emails"} value={run?.total ? run.totals.checked : undefined} max={run?.total || 1} />
        {run && stuckInQueue(run) && <Alert tone="warn" title="Still waiting to start">{WORKER_HINT}</Alert>}
        <Row>{finish("Skip this")}</Row>
      </Stack>
    );
  }

  const { run, results, ruleTotals, backfill } = detail;
  if (run.status === "failed") return <Stack gap={4}><Alert tone="bad" title="Your mail could not be checked">{run.error}</Alert>{error}<Row><Button icon="refresh" loading={api.busy} onClick={again}>Try again</Button>{finish("Finish", true)}</Row></Stack>;
  if (run.total === 0) {
    return (
      <Stack gap={3}>
        <EmptyState compact icon="inbox" title="There is no mail here yet" description={sandbox ? "This is a practice mailbox. Put some example emails in it to see your rules work." : "Your rules will handle new mail as it arrives."} action={sandbox && <Button variant="primary" icon="plus" loading={api.busy} onClick={fill}>Add example mail</Button>} />
        {error}
        <Row>{finish("Finish", !sandbox)}</Row>
      </Stack>
    );
  }
  const matched = results.filter((result) => result.matched);
  async function apply() {
    const result = await api.run(`/api/lab/runs/${run.id}/backfill`, { refresh: false });
    if (result.ok) setApplied(true);
    refresh();
  }
  return (
    <Stack gap={4}>
      <p style={{ margin: 0 }} role="status"><strong>{matched.length} of your {plural(run.total, "newest email")}</strong> would be handled. The rest stay in your inbox as they are.</p>
      <Row gap={2}>{ruleTotals.map((rule) => <Badge key={rule.ruleId ?? rule.ruleName} tone="accent">{rule.ruleName}: {rule.matched}</Badge>)}</Row>
      {matched.length > 0 && (
        <ul className="setup-examples" aria-label="Examples">
          {matched.slice(0, SHOWN).map((result) => (
            <li key={result.id}>
              <span>{result.fromEmail}</span>
              <span className="ui-muted">{result.subject || "(no subject)"}</span>
              <Badge tone={outcomeOf(result) === "ask" ? "warn" : "neutral"}>{rulesOf(result).join(", ")}{outcomeOf(result) === "ask" ? ", asks first" : ""}</Badge>
            </li>
          ))}
        </ul>
      )}
      {matched.length > SHOWN && <span><LinkButton size="sm" variant="ghost" href={`/lab/runs/${run.id}`}>See all {matched.length}</LinkButton></span>}
      {working && <ProgressBar label="Handling them" value={backfill.done + backfill.failed} max={backfill.requested} />}
      {backfill.eligibleSendingAlone > 0 && <Alert tone="warn" title={`${plural(backfill.eligibleSendingAlone, "email")} would be answered without asking you`}>A rule of yours sends by itself. Use the Test screen to apply your rules to older mail.</Alert>}
      {error}
      <Row gap={3}>
        {backfill.eligible > 0 && !backfill.blocked && backfill.eligibleSendingAlone === 0 && <Button variant="primary" size="lg" icon="zap" loading={api.busy || working} onClick={apply}>Handle {backfill.eligible === 1 ? "this email" : `these ${backfill.eligible}`} now</Button>}
        {finish(backfill.eligible > 0 ? "Only new mail from now on" : "Finish", backfill.eligible === 0)}
      </Row>
      {backfill.eligible > 0 && <span className="ui-muted">You can undo each one from Activity.</span>}
    </Stack>
  );
}
