import type { MatchInsights } from "@app/db";
import { Card, Grid, LinkButton, Section, SimpleTable, Stack, StatCard } from "@/components/ui";
import { ACTION_LABEL } from "@/lib/labels";
import { count, percent } from "./format";

/** How rules work together on one email, and what became of actions that wait. Hidden until there is something to say. */
export function MatchSection({ data }: { data: MatchInsights }) {
  const { delayed, pairs, leftOut } = data;
  const cancelled = delayed.cancelledByCondition + delayed.cancelledByUser;
  return (
    <>
      {(data.several > 0 || leftOut.length > 0) && (
        <Section title="Rules that work together" description="Emails that more than one rule matched. When two rules ask for the same thing, or for things that contradict each other, the first rule wins and the other action is left out.">
          <Stack gap={4}>
            <Grid min={180}>
              <StatCard label="Matched by several rules" value={percent(data.several, data.matched)} hint={`${count(data.several)} of ${count(data.matched)} matched emails`} />
              <StatCard label="Actions left out" value={count(leftOut.reduce((sum, row) => sum + row.count, 0))} hint="duplicates and contradictions" />
            </Grid>
            <Grid min={300}>
              {pairs.length > 0 && (
                <Card flush title="Rules that match the same emails">
                  <SimpleTable caption="Rules that match the same emails" columns={[{ header: "First rule" }, { header: "Also matched" }, { header: "Emails", align: "right" }]} rows={pairs.map((pair) => ({ key: `${pair.first}|${pair.second}`, cells: [pair.first, pair.second, count(pair.emails)] }))} />
                </Card>
              )}
              {leftOut.length > 0 && (
                <Card flush title="Actions that were left out">
                  <SimpleTable
                    caption="Actions that were left out, and why"
                    columns={[{ header: "Rule" }, { header: "Action" }, { header: "Why" }, { header: "Times", align: "right" }]}
                    rows={leftOut.map((row) => ({ key: `${row.ruleName}|${row.type}|${row.reason}`, cells: [row.ruleName, ACTION_LABEL[row.type] ?? row.type, row.reason, count(row.count)] }))}
                  />
                </Card>
              )}
            </Grid>
          </Stack>
        </Section>
      )}
      {delayed.total > 0 && (
        <Section title="Delayed actions" description="Actions your rules set for later, on emails received in this period." actions={<LinkButton size="sm" href="/scheduled">Open Scheduled</LinkButton>}>
          <Grid min={180}>
            <StatCard label="Set for later" value={count(delayed.total)} hint={`${count(delayed.waiting)} still waiting`} />
            <StatCard label="Ran" value={count(delayed.ran)} hint={delayed.failed > 0 ? `${count(delayed.failed)} failed` : "none failed"} />
            <StatCard label="Cancelled" value={count(cancelled)} hint={`${count(delayed.cancelledByCondition)} by what happened to the email, ${count(delayed.cancelledByUser)} by you`} />
          </Grid>
        </Section>
      )}
    </>
  );
}
