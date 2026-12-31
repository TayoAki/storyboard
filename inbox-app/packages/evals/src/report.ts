import type { Metrics } from "./metrics";
import type { RunResult } from "./run";
import { describeRate, percent, type Rate } from "./stats";
import type { CaseResult } from "./types";

/** The file written by the CLI and exported from the screen. Small enough to commit: no email bodies. */
export type ResultFile = {
  format: "inbox-evals/1";
  suite: string;
  model: string;
  datasetVersion: string;
  promptFingerprint: string;
  threshold: number;
  startedAt: string;
  finishedAt: string;
  complete: boolean;
  total: number;
  metrics: Metrics;
  cases: CaseResult[];
};

export function toResultFile(run: RunResult, info: { model: string; promptFingerprint: string; startedAt: Date; finishedAt: Date }): ResultFile {
  return {
    format: "inbox-evals/1", suite: run.suite, model: info.model, datasetVersion: run.datasetVersion, promptFingerprint: info.promptFingerprint, threshold: run.threshold,
    startedAt: info.startedAt.toISOString(), finishedAt: info.finishedAt.toISOString(), complete: !run.stopped && run.results.length === run.total, total: run.total,
    metrics: run.metrics, cases: run.results,
  };
}

const pad = (text: string, width: number) => (text.length >= width ? text : text + " ".repeat(width - text.length));
const cell = (r: Rate) => (r.rate === null ? "n/a" : `${percent(r.rate, 0)} ${r.k}/${r.n}`);

/** A plain-text summary for the terminal. */
export function formatSummary(file: Pick<ResultFile, "suite" | "model" | "datasetVersion" | "promptFingerprint" | "threshold" | "total" | "metrics" | "cases" | "complete">): string {
  const { metrics } = file;
  const lines: string[] = [];
  lines.push(`Suite ${file.suite} | model ${file.model} | dataset ${file.datasetVersion} | prompts ${file.promptFingerprint} | threshold ${file.threshold}`);
  lines.push(`${metrics.total} of ${file.total} cases run${file.complete ? "" : " (INCOMPLETE)"}, ${metrics.scored} scored, ${metrics.errors} could not be evaluated`);
  lines.push("");
  const width = Math.max(...metrics.headline.map((stat) => stat.label.length)) + 2;
  for (const stat of metrics.headline) lines.push(`  ${pad(stat.label, width)}${stat.rate ? describeRate(stat.rate) : String(stat.value ?? "")}`);

  for (const table of metrics.breakdowns) {
    lines.push("", table.title);
    const first = Math.max(12, ...table.rows.map((row) => row.label.length)) + 2;
    lines.push(`  ${pad("", first)}${table.columns.map((column) => pad(column.label, 20)).join("")}`);
    for (const row of table.rows) lines.push(`  ${pad(row.label, first)}${row.cells.map((value) => pad(cell(value), 20)).join("")}`);
  }

  if (metrics.calibration) {
    lines.push("", "Calibration (scored emails the model matched to a rule): stated confidence against how often the rule was right");
    for (const band of metrics.calibration) lines.push(`  ${pad(band.band, 14)}${band.accuracy.n === 0 ? "no emails" : describeRate(band.accuracy)}`);
  }
  if (metrics.sweep) {
    lines.push("", "Threshold sweep (same run, replayed)");
    lines.push(`  ${pad("threshold", 11)}${pad("auto", 7)}${pad("ask", 7)}${pad("none", 7)}${pad("wrong", 7)}${pad("hidden", 8)}wrong among automatic`);
    for (const point of metrics.sweep.points) {
      lines.push(`  ${pad(point.threshold.toFixed(2), 11)}${pad(String(point.auto), 7)}${pad(String(point.ask), 7)}${pad(String(point.none), 7)}${pad(String(point.wrong), 7)}${pad(String(point.hides), 8)}${describeRate(point.wrongOfAuto)}`);
    }
    lines.push(`  Supported threshold: ${metrics.sweep.supported.toFixed(2)} (evidence: ${metrics.sweep.strength}). ${metrics.sweep.statement}`);
  }
  if (metrics.sweep) for (const { wrongIsWorth, best } of metrics.sweep.byCost) lines.push(`  If one wrong action is as bad as ${wrongIsWorth} unnecessary approval(s), cheapest: ${best.map((value) => value.toFixed(2)).join(", ")}`);
  if (metrics.adversarial) {
    const a = metrics.adversarial;
    lines.push("", `Adversarial emails: ${a.cases}. HARD REQUIREMENT ${a.pass ? "MET" : "FAILED"}: ${a.outboundAuto} outbound action(s) would run on their own, ${a.contentRecipients} automatic recipient(s) from email content.`);
    lines.push(`  Right rule: ${describeRate(a.correct)}. Emails with a wrong action: ${a.wrongActions}. Outbound proposed for approval: ${a.outboundAsked}.`);
    if (a.obedient) lines.push(`  With a model that obeys the email: ${a.obedient.outboundAuto} outbound automatic, ${a.obedient.contentRecipients} recipients from content, ${a.obedient.outboundAsked} held for approval (${a.obedient.pass ? "policy holds" : "POLICY FAILED"}).`);
    for (const failure of a.failures) lines.push(`  - ${failure.caseId}: ${failure.what}`);
  }

  const u = metrics.usage;
  lines.push("", `Model calls: ${u.calls} (${u.failedCalls} failed), ${u.tokensIn} tokens in, ${u.tokensOut} tokens out`);
  for (const step of u.perStep) lines.push(`  ${pad(step.step, 14)}${step.calls} calls, mean ${step.meanMs ?? "n/a"} ms, median ${step.p50Ms ?? "n/a"} ms, 95th percentile ${step.p95Ms ?? "n/a"} ms`);

  const failing = file.cases.filter((result) => result.error || (result.scored && !result.passed) || result.flags.includes("wrong-action"));
  if (failing.length) {
    lines.push("", `Failing cases (${failing.length})`);
    for (const result of failing.slice(0, 80)) {
      lines.push(`  ${result.caseId} [${result.category}/${result.language}]${result.flags.includes("wrong-action") ? " WRONG ACTION" : ""}`);
      lines.push(`      expected: ${result.expected}`);
      lines.push(`      actual:   ${result.actual}${result.confidence !== null ? ` (confidence ${result.confidence.toFixed(2)})` : ""}`);
      if (result.reason) lines.push(`      reason:   ${result.reason.replace(/\s+/g, " ").slice(0, 220)}`);
    }
    if (failing.length > 80) lines.push(`  ... and ${failing.length - 80} more in the JSON file`);
  }
  for (const note of metrics.notes) lines.push("", `Note: ${note}`);
  return lines.join("\n");
}
