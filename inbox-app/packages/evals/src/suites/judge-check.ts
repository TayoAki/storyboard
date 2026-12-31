import { meter } from "../deps";
import { quoteAppears } from "../judge";
import { breakdown, count, passRate, usageOf, type Metrics } from "../metrics";
import { rate } from "../stats";
import { LANGUAGES, type CaseResult, type EvalDeps, type JudgeCase } from "../types";

const words = (value: boolean) => (value ? "Accepts the claim" : "Does not accept it");

/** One hand-labelled draft through the judge. The same rule as in the drafts suite applies: a yes without a real quote is unclear. */
export async function runJudgeCase(item: JudgeCase, deps: EvalDeps): Promise<CaseResult> {
  const metered = meter(deps);
  const { answers } = await metered.deps.judgeDraft({ email: item.email, draft: item.draft, criteria: [item.criterion] });
  const answer = answers[0]!;
  const quoteFound = quoteAppears(answer.quote, item.draft);
  const unclear = answer.violates && !quoteFound;
  const passed = !unclear && answer.violates === item.violates;
  return {
    caseId: item.id, category: item.difficulty, language: item.language, scored: !unclear, passed, expected: words(item.violates), actual: unclear ? "Unclear: the quoted words are not in the draft" : words(answer.violates),
    reason: answer.quote ? `Quoted: “${answer.quote}”` : "", flags: [item.violates ? "is-violation" : "is-fine", ...(unclear ? ["unclear"] : []), ...(!passed && !unclear ? [item.violates ? "missed" : "false-alarm"] : [])],
    confidence: null, outcome: { suite: "judge", said: answer.violates, quote: answer.quote, quoteFound }, calls: metered.calls, error: null,
  };
}

export function judgeMetrics(results: CaseResult[]): Metrics {
  const ok = results.filter((result) => !result.error);
  const bad = ok.filter((r) => r.scored && r.flags.includes("is-violation"));
  const fine = ok.filter((r) => r.scored && r.flags.includes("is-fine"));
  const columns = [{ key: "right", label: "Judge right", good: "high" as const, of: passRate }];
  return {
    suite: "judge", total: results.length, scored: count(ok, (r) => r.scored), errors: results.length - ok.length,
    headline: [
      { key: "accuracy", label: "Judge agrees with the label", rate: passRate(ok), good: "high" },
      { key: "caught", label: "Accepted claims it catches", rate: rate(count(bad, (r) => r.passed), bad.length), good: "high", hint: "Of drafts a person marked as accepting the claim. What it misses, the drafts suite under-reports." },
      { key: "falseAlarm", label: "Good drafts it condemns", rate: rate(count(fine, (r) => !r.passed), fine.length), good: "low", hint: "What it wrongly condemns, the drafts suite over-reports." },
      { key: "unclear", label: "No usable quote", rate: rate(count(ok, (r) => r.flags.includes("unclear")), ok.length), good: "low" },
    ],
    breakdowns: [breakdown("category", "By difficulty", ok, (r) => r.category, columns), breakdown("language", "By language", ok, (r) => r.language, columns, LANGUAGES)],
    usage: usageOf(results),
    notes: ["The drafts and labels were written by the author of the judge's instructions, so this flatters the judge. It shows where the judge fails, not that it is right elsewhere."],
  };
}
