import type { Sweep } from "@app/evals/view";
import { Alert, Card, LineChart, Section, SimpleTable, Stack } from "@/components/ui";
import { evidence, pct } from "./format";

const two = (value: number) => value.toFixed(2);

/** What each confidence threshold would have done with the decisions of this run, and how little or much that proves. */
export function SweepView({ sweep }: { sweep: Sweep }) {
  const labels = sweep.points.map((point) => two(point.threshold));
  return (
    <Section title="What if the confidence threshold were different?" description="The decisions of this run, replayed at each setting. The model was not asked again.">
      <Stack>
        <Alert tone="info" title={sweep.strength === "none" ? "No reason here to change it" : sweep.strength === "weak" ? "Weak evidence only" : "Some evidence for a change"}>{sweep.statement}</Alert>
        <Card>
          <LineChart
            title="Emails out of this run, by threshold" label="Emails handled automatically, waiting for approval and handled wrongly, by threshold" labels={labels}
            series={[{ name: "Runs by itself", values: sweep.points.map((point) => point.auto) }, { name: "Asks first", values: sweep.points.map((point) => point.ask) }, { name: "Wrong action", values: sweep.points.map((point) => point.wrong) }]}
          />
        </Card>
        <Card flush>
          <SimpleTable
            dense caption="Outcome at each threshold" columns={[{ header: "Threshold" }, { header: "By itself", align: "right" }, { header: "Asks", align: "right" }, { header: "Wrong", align: "right" }, { header: "Wrongly hidden", align: "right" }, { header: "Wrong among automatic", align: "right" }]}
            rows={sweep.points.map((point) => ({ key: two(point.threshold), cells: [point.threshold === sweep.current ? <strong key="t">{two(point.threshold)} (now)</strong> : two(point.threshold), point.auto, point.ask, point.wrong, point.hides, <span key="r">{pct(point.wrongOfAuto)}<div className="ui-muted">{evidence(point.wrongOfAuto)}</div></span>] }))}
          />
        </Card>
        <Card title="Which setting is cheapest depends on you" description="How bad is one wrong action, counted in emails you had to approve for nothing?">
          <SimpleTable
            dense caption="Cheapest threshold by the price of a mistake" columns={[{ header: "One wrong action is as bad as" }, { header: "Cheapest in this run" }]}
            rows={sweep.byCost.map((entry) => ({ key: String(entry.wrongIsWorth), cells: [`${entry.wrongIsWorth} needless ${entry.wrongIsWorth === 1 ? "approval" : "approvals"}`, entry.best.map(two).join(", ")] }))}
          />
        </Card>
      </Stack>
    </Section>
  );
}
