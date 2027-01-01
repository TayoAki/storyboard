import type { Reliability } from "@app/db";
import { Alert, Grid, LinkButton, Section, Stack, StatCard } from "@/components/ui";
import { count, duration } from "./format";

/** Proof that nothing is lost: what came in, what was processed, what is stuck. */
export function ReliabilitySection({ health, period }: { health: Reliability; period: number }) {
  const { messages } = health;
  return (
    <Section title="Reliability" description="Every push from your mail provider is stored before it is acknowledged, then processed by a job that retries on failure.">
      <Stack gap={4}>
        <Grid min={180}>
          <StatCard label="Events received" value={count(health.eventsReceived)} hint={`last ${period} days`} />
          <StatCard
            label="Emails processed"
            value={messages.total === 0 ? "–" : `${count(messages.done)} of ${count(messages.total)}`}
            hint={messages.total === 0 ? "nothing queued in this period" : messages.done === messages.total ? "all done" : `${count(messages.waiting)} waiting, ${count(messages.dead)} gave up`}
          />
          <StatCard
            label="Oldest unprocessed job"
            value={health.oldestWaitingSince ? duration(health.oldestWaitingSince) : "None"}
            hint={health.backlog === 0 ? "nothing is waiting right now" : `${count(health.backlog)} waiting right now`}
          />
          <StatCard label="Retries" value={count(messages.extraAttempts)} hint={messages.retried === 0 ? "no job needed a retry" : `across ${count(messages.retried)} jobs`} />
          <StatCard label="Gave up after all retries" value={count(health.deadNow)} hint={health.deadNow === 0 ? "none waiting for you" : "waiting for you to retry"} />
        </Grid>
        <p className="ui-muted">
          Events and emails can differ: a provider may push twice for one email, and it is still processed once. “Oldest unprocessed job” and “Gave up” are as of now; the rest
          cover the period.
        </p>
        {health.deadNow > 0 && (
          <Alert tone="bad" title={`${count(health.deadNow)} job${health.deadNow === 1 ? "" : "s"} gave up after all retries`} actions={<LinkButton href="/activity" size="sm">Open Activity</LinkButton>}>
            Nothing was lost: each one can be retried from the Activity screen.
          </Alert>
        )}
      </Stack>
    </Section>
  );
}
