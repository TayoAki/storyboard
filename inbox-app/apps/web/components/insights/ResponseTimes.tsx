import { addDays, formatDuration, MIN_REPLIES } from "@app/core";
import { answersIn, coverSpan, getDb, replyReport, type InsightRange, type ReportState } from "@app/db";
import { BarChart, Card, Icon, LinkButton } from "@/components/ui";
import { DurationBars } from "./DurationBars";
import { percent, shortDay } from "./format";
import { speedChange } from "./mail";

/** How fast the person answers: three figures, how long the answers took, and the weeks side by side. */
export async function ResponseTimes({ range, state }: { range: InsightRange; state: ReportState }) {
  const db = getDb();
  const now = new Date();
  const from = range.days[0]!;
  const covered = coverSpan(range.accountId, state, { from, to: range.days.at(-1)! }, now);
  const earlier = coverSpan(range.accountId, state, { from: addDays(from, -range.days.length), to: addDays(from, -1) }, now);
  const [answers, before] = await Promise.all([covered.covered ? answersIn(db, covered, "you", state) : [], earlier.covered ? answersIn(db, earlier, "you", state) : []]);
  const working = state.useWorkingHours;
  const { spread, buckets, weeks } = replyReport(answers, covered, working);
  const past = replyReport(before, earlier, working).spread;
  if (!spread.enough) {
    return <Card title="How fast you answer"><p className="ui-muted" style={{ margin: 0 }}>{spread.n === 0 ? "You answered nobody in this period." : `You gave ${spread.n} answer${spread.n === 1 ? "" : "s"} in this period. Times are shown from ${MIN_REPLIES} on.`}</p></Card>;
  }
  const hour = answers.filter((answer) => answer.took <= 3600).length;
  const change = past.enough ? speedChange(spread.median!, past.median!) : null;
  const trend = weeks.filter((week) => week.spread.enough).map((week) => ({ label: shortDay(week.week), value: Math.round(week.spread.median!) }));
  return (
    <>
      <p className="ui-muted mail-note">How fast you answer, from {spread.n.toLocaleString("en")} answers{working ? " in your working hours" : ""}. <LinkButton size="sm" variant="ghost" href="/reports/replies" iconEnd="arrow-right">Full report</LinkButton></p>
      <div className="mail-figures">
        <div><span>Typical response <Icon name="clock" size={16} /></span><strong>{formatDuration(spread.median!, working)}</strong>{change && <small data-tone={change.endsWith("faster") ? "good" : change.endsWith("slower") ? "bad" : undefined}>{change} <span>than the period before</span></small>}</div>
        <div><span>Nine in ten within <Icon name="activity" size={16} /></span><strong>{formatDuration(spread.most!, working)}</strong></div>
        <div><span>Within 1 hour <Icon name="zap" size={16} /></span><strong>{percent(hour, answers.length)}</strong></div>
      </div>
      <div className="mail-pair">
        <Card title="How long your answers took"><BarChart label="Answers by how long they took" data={buckets} /></Card>
        <Card title="Typical response by week">{trend.length > 1 ? <DurationBars label="Typical response time by week" data={trend} /> : <p className="ui-muted" style={{ margin: 0 }}>Needs at least two weeks with enough answers.</p>}</Card>
      </div>
    </>
  );
}
