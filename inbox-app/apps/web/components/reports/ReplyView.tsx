import { formatDuration, MIN_REPLIES, MIN_REPLIES_ONE, type WaitSide } from "@app/core";
import { answersIn, replyReport, waitOutcomes } from "@app/db";
import Link from "next/link";
import type { ReportContext } from "./context";
import { count, half, middle, percent, personHref, plural, shortDay } from "./format";
import { Basis, Figure, NotEnough } from "./frame";
import { SpreadChart } from "./SpreadChart";
import { BarChart, Card, Grid, SimpleTable, Stack, StatCard } from "@/components/ui";

/** Response times of one side: yours, or other people's. */
export async function ReplyView({ context, side }: { context: ReportContext; side: WaitSide }) {
  const { db, state, range, period } = context;
  const working = side === "you" && state.useWorkingHours;
  const [answers, outcome] = await Promise.all([answersIn(db, range, side, state), waitOutcomes(db, range, side)]);
  const { spread, buckets, weeks, people } = replyReport(answers, range, working);
  const define = side === "you" ? "replies" : "received";
  const foot = <Basis range={range} state={state} define={define} csv={`${side === "you" ? "replies" : "received"}?period=${period}`} note={`${plural(spread.n, "answer")} given in the period.${working ? " Only your working hours are counted." : ""}`} />;
  const whose = side === "you" ? "Your answers" : "Their answers";

  return (
    <Stack gap={6}>
      {spread.enough ? (
        <Grid min={210}>
          <StatCard label={working ? "Median, working time" : "Median"} value={formatDuration(spread.median!, working)} hint="half were faster, half slower" />
          <StatCard label="Middle half" value={formatDuration(spread.low!, working)} hint={`to ${formatDuration(spread.high!, working)}`} />
          <StatCard label="Nine in ten within" value={formatDuration(spread.most!, working)} hint="the rest took longer" />
          <StatCard label={side === "you" ? "Answered so far" : "Answered you so far"} value={outcome.opened ? percent(Math.floor((outcome.answered / outcome.opened) * 100)) : "–"} hint={`${count(outcome.answered)} of ${count(outcome.opened)}; not all need an answer`} />
        </Grid>
      ) : (
        <Card><NotEnough>{plural(spread.n, "answer")} in this period. A median needs {MIN_REPLIES}. Choose a longer period, or come back later.</NotEnough></Card>
      )}
      {spread.enough && (
        <>
          <Figure title={`${whose}, week by week`} description={`Weeks with fewer than ${MIN_REPLIES_ONE} answers are left empty.`} foot={foot}
            table={{ head: ["Week from", "Answers", "Median", "Middle half"], rows: weeks.map((week) => [shortDay(week.week), week.spread.n, middle(week.spread, working), half(week.spread, working)]) }}>
            <SpreadChart label={`${whose}, median and middle half by week`} working={working} points={weeks.map((week) => ({ label: shortDay(week.week), n: week.spread.n, median: week.spread.median, low: week.spread.low, high: week.spread.high }))} />
          </Figure>
          <Figure title={`${whose} by how long they took`} foot={foot} table={{ head: ["Took", "Answers", "Share"], rows: buckets.map((bucket) => [bucket.label, bucket.value, percent((bucket.value / spread.n) * 100)]) }}>
            <BarChart label={`${whose} by how long they took`} data={buckets} />
          </Figure>
          <Card title={side === "you" ? "The people you answer most" : "The people who answer you most"} description={`A median needs ${MIN_REPLIES_ONE} answers.`} footer={foot}>
            <SimpleTable caption="Response time by person" columns={[{ header: "Person" }, { header: "Answers", align: "right" }, { header: "Median", align: "right" }, { header: "Middle half", align: "right" }]}
              rows={people.map((row) => ({ key: row.person, cells: [<Link key="p" href={`${personHref(row.person)}?period=${period}`}>{row.person}</Link>, count(row.spread.n), middle(row.spread, working), half(row.spread, working)] }))} />
          </Card>
        </>
      )}
    </Stack>
  );
}
