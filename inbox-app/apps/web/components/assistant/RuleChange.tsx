"use client";

import type { RuleDraft } from "@app/db";
import { Alert, DiffView, Skeleton, Stack } from "@/components/ui";
import { ruleLines, summarize } from "./rule-draft";

export type CurrentRule = { status: "loading" } | { status: "ready"; rule: RuleDraft } | { status: "gone" } | { status: "failed"; error: string };

/**
 * What a suggested change does to an existing rule: the rule in plain words
 * with the changed words marked, then the settings that differ, line by line.
 * `after` is the rule as it would be saved, including the user's own edits.
 */
export function RuleChange({ current, after, ruleName }: { current: CurrentRule; after: RuleDraft; ruleName: string }) {
  if (current.status === "loading") return <Skeleton lines={3} />;
  if (current.status === "gone") return <Alert tone="warn" title={`“${ruleName}” no longer exists`}>It was deleted after the assistant suggested this change, so there is nothing to change. Dismiss this suggestion.</Alert>;
  if (current.status === "failed") return <Alert tone="bad" title="The rule as it is now could not be loaded">{current.error} The change is not shown, so it cannot be confirmed yet. Reload the page to try again.</Alert>;
  const before = current.rule;
  return (
    <Stack gap={3} data-testid="rule-change">
      <div>
        <div className="ui-muted" style={{ marginBottom: "var(--s-1)" }}>The rule in plain words, with the change marked</div>
        <DiffView mode="words" before={summarize(before)} after={summarize(after)} beforeLabel="the rule now" afterLabel="the changed rule" same={<>{summarize(after)} <em>(Nothing would change.)</em></>} />
      </div>
      <DiffView before={ruleLines(before)} after={ruleLines(after)} beforeLabel="Now" afterLabel="After the change" context={0} same="Every setting stays the same." />
    </Stack>
  );
}
