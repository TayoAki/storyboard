"use client";

import { SETUP_CATEGORIES, SUGGESTED_CATEGORIES, type CategoryHue } from "@app/core";
import { useEffect, useState } from "react";
import { Alert, Button, LinkButton, ProgressBar, useApi } from "@/components/ui";
import { inProgress, outcomeOf, plural, rulesOf, stuckInQueue, WORKER_HINT } from "@/components/lab/types";
import { useRun } from "@/components/lab/useRun";
import { Centred, Continue, type Heading } from "./Frame";

type Detail = NonNullable<ReturnType<typeof useRun>["detail"]>;
type Result = Detail["results"][number];

/** The label a rule adds, as a chip: the setup's own rules by their category, any other by the rule's name. */
function chipOf(result: Result): { text: string; hue: CategoryHue } {
  const label = result.actions.find((action) => action.type === "label")?.params?.label;
  const text = label ?? rulesOf(result)[0] ?? "Handled";
  const hue = SETUP_CATEGORIES.find((category) => category.label === text)?.hue ?? (SUGGESTED_CATEGORIES.some((category) => category.name === text) ? "green" : "blue");
  return { text, hue };
}

/** The last step: the person's own mail, sorted. Nothing has been touched until they press. */
export function SortedStep({ heading, runId, sandbox, onRun, onFinish }: { heading: Heading; runId: string | null; sandbox: boolean; onRun: () => Promise<boolean>; onFinish: () => void }) {
  const api = useApi();
  const { detail, gone, refresh } = useRun(runId);
  const [applied, setApplied] = useState(false);
  const working = Boolean(detail && detail.backfill.requested > detail.backfill.done + detail.backfill.failed);
  const handled = applied && Boolean(detail && detail.backfill.requested > 0) && !working;
  // The words changed in place: put the reader on them.
  useEffect(() => { if (handled) heading.current?.focus(); }, [handled, heading]);

  const error = api.error && <Alert tone="bad" title="That did not work">{api.error}</Alert>;
  const later = (text: string) => <Button variant="ghost" onClick={onFinish}>{text}</Button>;
  if (!runId || gone) {
    return <Centred heading={heading} icon="inbox" title="Ready to sort your mail" text="See what would happen to your newest emails. Nothing changes until you say so.">{error}<Continue onClick={() => void onRun()}>Show me</Continue>{later("Only new mail from now on")}</Centred>;
  }
  if (!detail || inProgress(detail.run)) {
    const run = detail?.run;
    return (
      <Centred heading={heading} icon="inbox" title="Looking through your mail" text="This takes a few seconds. Nothing is being changed.">
        <div style={{ width: "100%" }}><ProgressBar label={run && run.status === "running" && run.total ? `Checked ${run.totals.checked} of ${plural(run.total, "email")}` : "Reading your newest emails"} value={run?.total ? run.totals.checked : undefined} max={run?.total || 1} /></div>
        {run && stuckInQueue(run) && <Alert tone="warn" title="Still waiting to start">{WORKER_HINT}</Alert>}
        {later("Skip this")}
      </Centred>
    );
  }
  const { run, results, backfill } = detail;
  if (run.status === "failed") return <Centred heading={heading} icon="alert" title="Your mail could not be read"><Alert tone="bad">{run.error}</Alert><Continue onClick={() => void onRun()}>Try again</Continue>{later("Go to my inbox")}</Centred>;
  if (run.total === 0) {
    const fill = async () => { if ((await api.run("/api/lab/sandbox-mail", { refresh: false })).ok) await onRun(); };
    return (
      <Centred heading={heading} icon="inbox" title="You are set up" text={sandbox ? "This practice mailbox is still empty. Put some example emails in it to see them sorted." : "New mail is sorted as it arrives."}>
        {error}
        {sandbox ? <><Continue loading={api.busy} onClick={() => void fill()}>Add example emails</Continue>{later("Go to my inbox")}</> : <Continue onClick={onFinish}>Go to my inbox</Continue>}
      </Centred>
    );
  }
  const matched = results.filter((result) => result.matched);
  const canApply = backfill.eligible > 0 && !backfill.blocked && backfill.eligibleSendingAlone === 0 && !handled;
  async function apply() {
    if ((await api.run(`/api/lab/runs/${run.id}/backfill`, { refresh: false })).ok) setApplied(true);
    refresh();
  }
  return (
    <Centred wide heading={heading} title={handled ? "Your inbox is sorted" : run.total === 1 ? "Your newest email was looked at" : `${matched.length} of your last ${run.total} emails ${matched.length === 1 ? "has" : "have"} a place`}
      text={handled ? "New mail is handled as it arrives. What was done is listed in Activity, each with an Undo button." : canApply ? "This is where they would go. Nothing has changed yet." : "New mail will be handled like this as it arrives."}>
      {matched.length > 0 && (
        <ul className="ob-sorted" aria-label="Your emails" data-done={handled || undefined}>
          {matched.map((result) => {
            const chip = chipOf(result);
            const archived = result.actions.some((action) => action.type === "archive");
            const draft = result.actions.some((action) => action.type === "draft_reply");
            return (
              <li key={result.id}>
                <span className="film-chip" data-hue={chip.hue}>{chip.text}</span>
                <strong>{result.fromEmail}</strong>
                <span>{result.subject || "(no subject)"}</span>
                <em>{outcomeOf(result) === "ask" ? "Asks first" : draft ? "Draft" : archived ? "Archived" : ""}</em>
              </li>
            );
          })}
        </ul>
      )}
      {working && <div style={{ width: "100%" }}><ProgressBar label="Sorting them" value={backfill.done + backfill.failed} max={backfill.requested} /></div>}
      {backfill.eligibleSendingAlone > 0 && !handled && <Alert tone="warn" title={`${plural(backfill.eligibleSendingAlone, "email")} would be answered without asking you`}>A rule of yours sends by itself. Use the <LinkButton href="/lab" size="sm" variant="ghost">Test screen</LinkButton> to apply your rules to older mail.</Alert>}
      {error}
      {canApply ? <><Continue onClick={() => void apply()} loading={api.busy || working}>{backfill.eligible === 1 ? "Sort this email" : `Sort these ${backfill.eligible} emails`}</Continue>{!working && later("Only new mail from now on")}</> : <Continue onClick={onFinish}>Go to my inbox</Continue>}
    </Centred>
  );
}
