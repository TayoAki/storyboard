import type { EvalRun } from "@app/db";
import Link from "next/link";
import { Badge, RelativeTime, SimpleTable } from "@/components/ui";
import { evidence, headline, pct, STATUS, suiteName, tokens } from "./format";

/** Every run with its main figure. */
export function RunsTable({ runs }: { runs: EvalRun[] }) {
  return (
    <SimpleTable
      caption="Evaluation runs"
      columns={[{ header: "Run" }, { header: "Status" }, { header: "Main result" }, { header: "Tokens", align: "right" }, { header: "Started" }]}
      rows={runs.map((run) => {
        const main = headline(run);
        return {
          key: run.id,
          cells: [
            <><Link href={`/evals/${run.id}`}><strong>{suiteName(run.suite)}</strong></Link><div className="ui-muted">{run.model} · {run.sampleLimit ? `sample of ${run.sampleLimit}` : "all cases"}</div></>,
            <><Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>{run.status === "running" && <div className="ui-muted">{run.processed} of {run.total}</div>}</>,
            main?.rate ? <><strong>{pct(main.rate)}</strong> {main.label.toLowerCase()}<div className="ui-muted">{evidence(main.rate)}</div></> : <span className="ui-muted">None yet</span>,
            tokens(run.tokensIn + run.tokensOut),
            <RelativeTime value={run.createdAt} />,
          ],
        };
      })}
    />
  );
}
