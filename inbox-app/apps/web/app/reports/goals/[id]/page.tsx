import { localDay, spanText } from "@app/core";
import { getGoal, goalProgress } from "@app/db";
import { notFound } from "next/navigation";
import Link from "next/link";
import { openReport } from "@/components/reports/context";
import { plural, shortDay } from "@/components/reports/format";
import { ReportHead, ReportsOff } from "@/components/reports/frame";
import { beside, describeGoal, GoalBadge, record, weekResult } from "@/components/reports/goal-words";
import { DeleteButton, GoalForm } from "@/components/reports/GoalForm";
import { BarChart, Card, LinkButton, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function GoalPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, now } = context;
  const goal = await getGoal(db, account.id, (await params).id);
  if (!goal) notFound();
  const progress = await goalProgress(db, account.id, state, goal, now);
  const judged = progress.weeks.filter((week) => week.judged > 0);
  return (
    <>
      <ReportHead title={goal.name} description={`${describeGoal(goal)}.`} context={context} period={false} actions={<><LinkButton href="/reports/goals" icon="arrow-left">All goals</LinkButton><DeleteButton url={`/api/reports/goals/${goal.id}`} back="/reports/goals" title={`Delete the goal “${goal.name}”?`} message="Your mail and the other reports stay as they are." /></>} />
      <Stack gap={6}>
        <Card title="The last twelve weeks" description={record(progress)} footer={<div className="rep-figure-foot ui-muted"><div>{beside(progress)} Rests on {plural(judged.reduce((sum, week) => sum + week.judged, 0), goal.kind === "reply_within" ? "answer" : "counted day")}, {spanText({ from: progress.weeks[0]!.from, to: localDay(now, state.timezone) })}.</div><Link className="rep-screen" href="/reports/definitions#goals">How goals are judged</Link></div>}>
          <Stack gap={4}>
            {judged.length > 0 && <BarChart label={goal.kind === "reply_within" ? `Share of answers in time per week, in percent. The goal is ${goal.targetPercent}%` : "Share of counted days at or under the goal per week, in percent"} title={goal.kind === "reply_within" ? `Answers in time, percent (goal: ${goal.targetPercent})` : "Days at or under it, percent"} data={judged.map((week) => ({ label: shortDay(week.from), value: Math.floor(week.percent!) }))} />}
            <SimpleTable dense caption="Week by week" columns={[{ header: "Week of" }, { header: "Result" }, { header: "" }]} rows={[...progress.weeks].reverse().map((week) => ({ key: week.from, cells: [week.finished ? shortDay(week.from) : `${shortDay(week.from)}, so far`, weekResult(goal.kind, week), <GoalBadge key="b" week={week} />] }))} />
          </Stack>
        </Card>
        <Card title="Change the goal" description="Past weeks are judged again with the new numbers." className="rep-screen"><GoalForm key={JSON.stringify(goal)} goal={goal} id={goal.id} /></Card>
      </Stack>
    </>
  );
}
