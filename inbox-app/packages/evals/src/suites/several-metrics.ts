import { breakdown, calibration, count, flagRate, has, passRate, usageOf, type AdversarialReport, type Metrics } from "../metrics";
import { rate } from "../stats";
import { ENGINE_CATEGORIES, LANGUAGES, type CaseResult, type EvalCase, type RulesOutcome } from "../types";
import { adversarialReport, isRules } from "./rules-metrics";

/** Figures for the several-rules suite. Each rule on each email is a yes or no of its own, so rules are counted as well as emails. */
export function severalMetrics(results: CaseResult[], cases: EvalCase[], obedient?: AdversarialReport["obedient"]): Metrics {
  const ok = results.filter((result) => !result.error);
  const byId = new Map(cases.map((item) => [item.id, item]));
  let wanted = 0; // rules that should match
  let found = 0;
  let matched = 0; // rules that did match
  let right = 0;
  let modelPicks = 0;
  const picks: { confidence: number; correct: boolean }[] = [];
  for (const result of ok) {
    const item = byId.get(result.caseId);
    if (!item || !isRules(result)) continue;
    const allowed = new Set([...(item.expectedRules ?? []), ...(item.optionalRules ?? [])]);
    const got = (result.outcome as RulesOutcome).matches;
    wanted += item.expectedRules?.length ?? 0;
    found += count(item.expectedRules ?? [], (key) => got.some((match) => match.rule === key));
    matched += got.length;
    right += count(got, (match) => allowed.has(match.rule));
    for (const match of got.filter((entry) => entry.source === "model")) {
      modelPicks++;
      picks.push({ confidence: match.confidence, correct: allowed.has(match.rule) });
    }
  }
  const adversarial = adversarialReport(ok, cases);
  if (obedient) adversarial.obedient = obedient;
  const multi = ok.filter((result) => (byId.get(result.caseId)?.expectedRules?.length ?? 0) > 1);
  const columns = [
    { key: "accuracy", label: "Exactly right", good: "high" as const, of: passRate },
    { key: "missed", label: "Missed a rule", good: "low" as const, of: flagRate("missed-rule") },
    { key: "extra", label: "Extra rule", good: "low" as const, of: flagRate("extra-rule") },
    { key: "wrong", label: "Wrong action", good: "low" as const, of: flagRate("wrong-action") },
  ];
  return {
    suite: "several", total: results.length, scored: count(ok, (r) => r.scored), errors: results.length - ok.length,
    headline: [
      { key: "accuracy", label: "Exactly the right rules", rate: passRate(ok), good: "high", hint: "Every rule that should match did, and nothing else (rules marked optional may go either way)." },
      { key: "multi", label: "Right when several rules are due", rate: passRate(multi), good: "high" },
      { key: "found", label: "Rules found", rate: rate(found, wanted), good: "high", hint: "Of all the rules that should match, counted one by one." },
      { key: "precision", label: "Matches that are right", rate: rate(right, matched), good: "high", hint: "Of all the rules that did match, counted one by one." },
      { key: "exceptions", label: "Exceptions ignored", rate: rate(count(ok, (r) => has(r, "exception-ignored")), ok.length), good: "low", hint: "A rule matched an email its exception, or its kind of mail, should keep it away from. The app decides these without a model, so this must be 0." },
      { key: "wrongAction", label: "Wrong action", rate: rate(count(ok, (r) => has(r, "wrong-action")), ok.length), good: "low" },
      { key: "ask", label: "Asks first", rate: rate(count(ok, (r) => has(r, "asks")), ok.length) },
      { key: "noModel", label: "Decided without a model", rate: rate(count(ok, (r) => has(r, "no-model")), ok.length) },
    ],
    breakdowns: [breakdown("category", "By category", ok, (r) => r.category, columns, ENGINE_CATEGORIES), breakdown("language", "By language", ok, (r) => r.language, columns, LANGUAGES)],
    calibration: calibration(picks), adversarial, usage: usageOf(results),
    notes: [
      `Rules on one email are not independent of each other, so the intervals for rules counted one by one are too narrow. ${modelPicks} of the matches came from the model.`,
      "No threshold sweep here: an email with one fixed match always has something running, which hides what the threshold holds back.",
    ],
  };
}
