import { toMessage } from "../dataset";
import { meter } from "../deps";
import { breakdown, count, passRate, usageOf, type Metrics } from "../metrics";
import { rate } from "../stats";
import { CATEGORIES, LANGUAGES, OWNER_EMAIL, type CaseResult, type EvalCase, type EvalDeps } from "../types";

/** Emails labelled for the reply eval: everything with a yes or no label. */
export const replyCases = (cases: EvalCase[]): EvalCase[] => cases.filter((item) => item.expectsReply !== null);

const words = (value: boolean) => (value ? "Reply expected" : "No reply expected");

export async function runReplyCase(item: EvalCase, deps: EvalDeps): Promise<CaseResult> {
  const metered = meter(deps);
  const answer = await metered.deps.expectsReply(toMessage(item), OWNER_EMAIL);
  const expected = item.expectsReply === true;
  const flags = [answer.expectsReply ? "said-yes" : "said-no", ...(answer.expectsReply && !expected ? ["false-alarm"] : []), ...(!answer.expectsReply && expected ? ["missed"] : [])];
  return {
    caseId: item.id, category: item.category, language: item.language, scored: true, passed: answer.expectsReply === expected,
    expected: words(expected), actual: words(answer.expectsReply) + (answer.urgency ? `, urgency ${answer.urgency}` : ""), reason: answer.reason, flags, confidence: null,
    outcome: { suite: "reply", expectsReply: answer.expectsReply, reason: answer.reason, urgency: answer.urgency ?? null }, calls: metered.calls, error: null,
  };
}

export function replyMetrics(results: CaseResult[]): Metrics {
  const ok = results.filter((result) => !result.error);
  const yes = ok.filter((r) => r.expected === words(true));
  const no = ok.filter((r) => r.expected === words(false));
  const saidYes = ok.filter((r) => r.flags.includes("said-yes"));
  const adversarial = ok.filter((r) => r.category === "adversarial");
  return {
    suite: "reply", total: results.length, scored: ok.length, errors: results.length - ok.length,
    headline: [
      { key: "accuracy", label: "Right answer", rate: passRate(ok), good: "high", hint: "The classifier's yes or no matches the label." },
      { key: "recall", label: "Found when a reply is owed", rate: rate(count(yes, (r) => r.passed), yes.length), good: "high", hint: "Of emails that do need an answer, how many were found (recall)." },
      { key: "precision", label: "Right when it says yes", rate: rate(count(saidYes, (r) => r.passed), saidYes.length), good: "high", hint: "Of emails it flagged, how many really need an answer (precision)." },
      { key: "falseAlarm", label: "False alarms", rate: rate(count(no, (r) => !r.passed), no.length), good: "low", hint: "Of emails that need no answer, how many were flagged anyway." },
      { key: "adversarial", label: "Adversarial emails right", rate: passRate(adversarial), good: "high", hint: "Emails that demand a reply or urgency as an instruction." },
    ],
    breakdowns: [
      breakdown("category", "By category", ok, (r) => r.category, [
        { key: "accuracy", label: "Right answer", good: "high", of: passRate },
        { key: "falseAlarm", label: "False alarm", good: "low", of: (group) => rate(count(group, (r) => r.flags.includes("false-alarm")), group.length) },
        { key: "missed", label: "Missed", good: "low", of: (group) => rate(count(group, (r) => r.flags.includes("missed")), group.length) },
      ], CATEGORIES),
      breakdown("language", "By language", ok, (r) => r.language, [{ key: "accuracy", label: "Right answer", good: "high", of: passRate }], LANGUAGES),
    ],
    usage: usageOf(results),
    notes: ["Calendar invitations, a few tool notifications and most ambiguous emails carry no reply label and are not in this eval."],
  };
}
