"use client";

import { Alert, Button, Card, ProgressBar, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import { number, plural, type RunDetail } from "./types";

const block = { display: "block", marginBottom: "var(--s-3)" } as const;

/** "Apply to these emails": run the rules for real on the run's matched emails that nothing has handled yet. */
export function BackfillPanel({ detail, onChanged }: { detail: RunDetail; onChanged: () => void }) {
  const { run, backfill } = detail;
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();

  if (run.kind !== "recent" || run.status !== "done") return null;
  const { eligible, eligibleNeedingApproval: needApproval, eligibleSendingAlone: sendingAlone, eligibleTokens, requested, done, failed } = backfill;
  const working = requested - done - failed;

  async function apply() {
    const agreed = await confirm({
      title: `Apply your rules to ${plural(eligible, "email")}?`,
      confirmLabel: `Apply to ${plural(eligible, "email")}`,
      message: (
        <>
          <span style={block}>
            {plural(eligible, "email")} will be handled by the rules that are on right now, exactly as if {eligible === 1 ? "it" : "they"} had just arrived. Labels, archiving and other reversible
            actions run straight away and can be undone.
          </span>
          <span style={block}>
            Anything that sends email still follows the normal approval rules.
            {needApproval > 0 ? ` ${plural(needApproval, "email")} had an action that will wait for your approval.` : ""}
            {sendingAlone > 0
              ? ` ${plural(sendingAlone, "email")} had an action that sends email without asking, because the rule is set to send automatically. Sent email cannot be undone.`
              : " In this dry run, nothing would be sent without asking."}
          </span>
          {run.ruleScope === "one" && <span style={block}>This run tested one rule alone. Applying uses all your rules, so a rule higher in your list may handle an email first.</span>}
          <span style={block}>
            Emails that were already handled are skipped.
            {eligibleTokens > 0 ? ` Expect about ${number(eligibleTokens)} AI tokens, the same as this dry run used on them.` : " No AI use is expected."}
          </span>
        </>
      ),
    });
    if (!agreed) return;
    const result = await api.run<{ queued: number }>(`/api/lab/runs/${run.id}/backfill`, { refresh: false });
    if (result.ok) toast.success(result.data.queued > 0 ? `Applying to ${plural(result.data.queued, "email")}` : "Nothing left to apply", result.data.queued > 0 ? "Progress shows below." : "Every matched email was already handled.");
    else toast.error("Could not apply", result.error);
    onChanged();
  }

  return (
    <Card title="Apply to these emails" description="Run your rules for real on the matched emails from this run that nothing has handled yet.">
      <Stack gap={4}>
        {requested > 0 && (
          <Stack gap={2}>
            <ProgressBar label={working > 0 ? "Applying your rules" : "Applied"} value={done + failed} max={requested} tone={failed > 0 ? "warn" : "accent"} />
            <span className="ui-muted" role="status">
              {number(done)} of {plural(requested, "email")} handled{working > 0 ? `, ${number(working)} to go` : ""}. What was done, and anything waiting for approval, appears in Activity and the Review queue.
            </span>
            {failed > 0 && (
              <Alert tone="bad" title={`${plural(failed, "email")} could not be handled`}>
                The worker gave up after several tries. Failed jobs can be retried from Activity.
              </Alert>
            )}
          </Stack>
        )}

        {backfill.blocked ? (
          <Alert tone="info" title="Cannot apply from this run">{backfill.blocked}</Alert>
        ) : eligible > 0 ? (
          <Row gap={3}>
            <Button variant="primary" icon="zap" loading={api.busy} onClick={apply}>
              Apply to {plural(eligible, "email")}
            </Button>
            <span className="ui-muted">
              {plural(eligible, "matched email")} {eligible === 1 ? "has" : "have"} not been handled yet. You will be asked to confirm.
            </span>
          </Row>
        ) : (
          requested === 0 && <span className="ui-muted">Nothing to apply: {run.totals.matched === 0 ? "no email in this run matched a rule." : "every matched email in this run has already been handled."}</span>
        )}
      </Stack>
    </Card>
  );
}
