import { goalProgress, listGoals, MAX_GOALS } from "@app/db";
import Link from "next/link";
import { openReport } from "@/components/reports/context";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { beside, describeGoal, GoalBadge, record, weekResult } from "@/components/reports/goal-words";
import { Card, EmptyState, Grid, LinkButton, ProgressBar, Row, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function GoalsPage() {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, now } = context;
  const goals = await Promise.all((await listGoals(db, account.id)).map((goal) => goalProgress(db, account.id, state, goal, now)));
  const add = <LinkButton href="/reports/goals/new" variant="primary" icon="plus">New goal</LinkButton>;
  return (
    <>
      <ReportHead title="Goals" description="What you want to keep to, judged week by week from your own mail." context={context} period={false} actions={goals.length > 0 && goals.length < MAX_GOALS ? add : undefined} />
      {goals.length === 0 ? <EmptyState icon="check-circle" title="No goals yet" description="Such as: answer within a day, nine times out of ten. Or: 30 conversations or fewer in the inbox." action={add} /> : (
        <Stack gap={4}>
          <Grid min={320}>
            {goals.map((progress) => {
              const { goal, current } = progress;
              return (
                <Card key={goal.id} fill title={<Link href={`/reports/goals/${goal.id}`}>{goal.name}</Link>} description={`${describeGoal(goal)}.`} actions={<GoalBadge week={current} />}>
                  <Stack gap={3}>
                    {current.judged > 0 && <ProgressBar label="This week so far" value={Math.floor(current.percent!)} tone={current.reached === false ? "warn" : "accent"} />}
                    <div>This week so far: {weekResult(goal.kind, current).toLowerCase()}.</div>
                    <div className="ui-muted">{record(progress)} {beside(progress)}</div>
                  </Stack>
                </Card>
              );
            })}
          </Grid>
          <Row className="rep-screen"><Link href="/reports/definitions#goals">How goals are judged</Link></Row>
        </Stack>
      )}
    </>
  );
}
