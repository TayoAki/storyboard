import type { Rule } from "@app/core";
import type { Sweep, SweepPoint } from "./metrics";
import { percent, rate } from "./stats";
import { THRESHOLDS } from "./thresholds";
import { consequences } from "./suites/rules";
import type { CaseResult, EvalCase, RulesOutcome } from "./types";


/** How many unnecessary approvals one wrong action is taken to be worth. Only the user can say which applies to them. */
export const COST_RATIOS = [1, 3, 10];

type Pair = { item: EvalCase; outcome: RulesOutcome };

/**
 * Replay one run's recorded decisions at every threshold. Nothing is re-run:
 * the rule chosen and the model's confidence stay as recorded, and the app's
 * own policy decides again what would run, what would ask, and which of the
 * automatic actions the labels do not allow.
 *
 * Raising the threshold always removes wrong actions, simply by running less,
 * so "fewest wrong actions" alone would always say "as high as possible". The
 * supported threshold is therefore the one with the lowest total of
 *   wrong automatic actions + correct emails held back for approval,
 * which counts a wrong action as costing no more than one unnecessary
 * approval. That is the assumption kindest to automation; anyone who thinks a
 * wrong action costs more can read the next step up, which is reported with
 * its break-even ratio. Ties go to the setting nearest the current one, so the
 * threshold does not move without evidence. The statement then says how many
 * emails the difference rests on, because only emails that change sides
 * between two settings are evidence about them.
 */
export function thresholdSweep(results: CaseResult[], cases: EvalCase[], rules: Rule[], current: number, thresholds: number[] = THRESHOLDS): Sweep {
  const byId = new Map(cases.map((item) => [item.id, item]));
  const pairs: Pair[] = results.flatMap((result) => {
    const item = byId.get(result.caseId);
    const outcome = result.outcome;
    return item && outcome && (outcome.suite === "rules" || outcome.suite === "rules-ai") ? [{ item, outcome }] : [];
  });

  const at = (threshold: number) => pairs.map(({ item, outcome }) => {
    const result = consequences(item, outcome, rules, threshold);
    return { id: item.id, auto: result.applied.length > 0, ask: result.applied.length === 0 && outcome.matchedRule !== null, none: outcome.matchedRule === null, wrong: result.wrong.length > 0, hides: result.hides.length > 0 };
  });

  const points: SweepPoint[] = thresholds.map((threshold) => {
    const rows = at(threshold);
    const n = (key: "auto" | "ask" | "none" | "wrong" | "hides") => rows.filter((row) => row[key]).length;
    return { threshold, auto: n("auto"), ask: n("ask"), none: n("none"), wrong: n("wrong"), hides: n("hides"), wrongOfAuto: rate(n("wrong"), n("auto")), wrongOfAll: rate(n("wrong"), rows.length) };
  });

  // Emails the threshold can affect at all: chosen by the model, with an action policy would otherwise run.
  const lowest = at(0);
  const highest = at(1.01);
  const gatedIds = new Set(lowest.filter((row, index) => row.auto !== highest[index]!.auto || row.wrong !== highest[index]!.wrong).map((row) => row.id));
  const first = at(thresholds[0]!);
  const last = at(thresholds[thresholds.length - 1]!);
  const movable = first.filter((row, index) => row.auto !== last[index]!.auto || row.wrong !== last[index]!.wrong).length;

  // Correct emails that could run on their own at the lowest swept threshold but wait for approval at this one.
  const loosest = first;
  const costOf = (threshold: number) => {
    const rows = at(threshold);
    const heldBack = rows.filter((row, index) => !row.auto && loosest[index]!.auto && !loosest[index]!.wrong).length;
    return { rows, heldBack, cost: rows.filter((row) => row.wrong).length + heldBack };
  };
  const costs = points.map((point) => ({ point, ...costOf(point.threshold) }));
  const now = costs.reduce((best, entry) => (Math.abs(entry.point.threshold - current) < Math.abs(best.point.threshold - current) ? entry : best));
  const lowestCost = Math.min(...costs.map((entry) => entry.cost));
  const supported = costs.filter((entry) => entry.cost === lowestCost).reduce((best, entry) => (Math.abs(entry.point.threshold - now.point.threshold) < Math.abs(best.point.threshold - now.point.threshold) ? entry : best));
  const f = (value: number) => value.toFixed(2);
  const byCost = COST_RATIOS.map((wrongIsWorth) => {
    const totals = costs.map((entry) => entry.point.wrong * wrongIsWorth + entry.heldBack);
    return { wrongIsWorth, best: costs.filter((_, index) => totals[index] === Math.min(...totals)).map((entry) => entry.point.threshold) };
  });

  /** What changes between the current setting and another: only these emails are evidence about the difference. */
  const between = (other: (typeof costs)[number]) => {
    const changed = now.rows.map((row, index) => ({ before: row, after: other.rows[index]! })).filter(({ before, after }) => before.auto !== after.auto || before.wrong !== after.wrong);
    const wrongAvoided = changed.filter(({ before, after }) => before.wrong && !after.wrong).length;
    const rightHeldBack = changed.filter(({ before, after }) => before.auto && !before.wrong && !after.auto).length;
    const wrongAdded = changed.filter(({ before, after }) => !before.wrong && after.wrong).length;
    const rightReleased = changed.filter(({ before, after }) => !before.auto && after.auto && !after.wrong).length;
    return { changed: changed.length, wrongAvoided, rightHeldBack, wrongAdded, rightReleased };
  };

  // The first setting above the current one where anything changes.
  const nextUp = costs.find((entry) => entry.point.threshold > now.point.threshold && between(entry).changed > 0);
  let alternative: Sweep["alternative"];
  if (nextUp) {
    const step = between(nextUp);
    alternative = {
      threshold: nextUp.point.threshold, wrongAvoided: step.wrongAvoided, correctHeldBack: step.rightHeldBack,
      wrongShare: rate(step.wrongAvoided, step.wrongAvoided + step.rightHeldBack), breakEven: step.wrongAvoided > 0 ? Math.round((step.rightHeldBack / step.wrongAvoided) * 10) / 10 : null,
    };
  }
  const stepText = alternative
    ? ` The next setting that changes anything is ${f(alternative.threshold)}: it would stop ${alternative.wrongAvoided} wrong action(s) and hold ${alternative.correctHeldBack} correct email(s) for approval (of the emails that change, ${percent(alternative.wrongShare.rate)} are wrong, 95% CI ${percent(alternative.wrongShare.lo)} to ${percent(alternative.wrongShare.hi)}).` +
      (alternative.breakEven === null ? " That step only costs approvals." : ` That step pays off only if one wrong action is worse than ${alternative.breakEven} unnecessary approval(s).`)
    : "";

  let strength: Sweep["strength"] = "none";
  let statement = `At the current threshold of ${f(now.point.threshold)}, ${now.point.auto} of ${pairs.length} emails would run automatically and ${now.point.wrong} of those would be a wrong action (${percent(now.point.wrongOfAuto.rate)} of automatic, 95% CI ${percent(now.point.wrongOfAuto.lo)} to ${percent(now.point.wrongOfAuto.hi)}).`;
  if (gatedIds.size === 0) {
    statement += " No email in this run was both chosen by the model and eligible to run automatically, so the threshold had nothing to gate: this run says nothing about where it should be.";
  } else if (movable === 0) {
    statement += ` The threshold can gate ${gatedIds.size} model-chosen email(s), but every one of them has a confidence outside ${f(thresholds[0]!)} to ${f(thresholds[thresholds.length - 1]!)}, so every threshold in that range gives the same result. The data cannot tell one setting from another; the model's stated confidence carries no usable signal here.`;
  } else if (supported.point.threshold === now.point.threshold) {
    const flat = costs.filter((entry) => between(entry).changed === 0).map((entry) => entry.point.threshold);
    statement += ` Counting a wrong action and an unnecessary approval as equally costly, no other setting does better, so the data gives no reason to move it.`;
    if (flat.length > 1) statement += ` Every setting from ${f(flat[0]!)} to ${f(flat[flat.length - 1]!)} gives exactly the same result, because no model-chosen email has a confidence in that span: the current value is not tuned, it is merely inside a flat stretch.`;
    statement += stepText;
    statement += " With one author's labels and this few emails changing sides, treat that as a direction to test, not a finding.";
  } else {
    const step = between(supported);
    const share = supported.point.threshold > now.point.threshold ? rate(step.wrongAvoided, step.wrongAvoided + step.rightHeldBack) : rate(step.rightReleased, step.rightReleased + step.wrongAdded);
    strength = step.changed >= 20 && (share.lo ?? 0) > 0.5 ? "moderate" : "weak";
    const direction = supported.point.threshold > now.point.threshold ? "Raising" : "Lowering";
    statement += ` ${direction} it to ${f(supported.point.threshold)} gives ${supported.point.wrong} wrong action(s) and ${supported.point.auto} automatic email(s) (${percent(supported.point.wrongOfAuto.rate)} of automatic, 95% CI ${percent(supported.point.wrongOfAuto.lo)} to ${percent(supported.point.wrongOfAuto.hi)}). ` +
      `That rests on ${step.changed} email(s) that change sides: ${step.wrongAvoided} wrong action(s) avoided, ${step.rightHeldBack} correct one(s) held back for approval, ${step.wrongAdded} wrong one(s) added, ${step.rightReleased} correct one(s) released. ` +
      (strength === "moderate"
        ? `Of the emails that change, ${percent(share.rate)} change for the better (95% CI ${percent(share.lo)} to ${percent(share.hi)}, which stays above half). This is moderate evidence: enough to try the new value and measure again on mail labelled by someone else, not enough to call it tuned.`
        : `Of the emails that change, ${percent(share.rate)} change for the better (95% CI ${percent(share.lo)} to ${percent(share.hi)}). This is weak evidence: too few emails, labelled by one author, and they could fall the other way on new mail.`);
  }
  return { points, current: now.point.threshold, supported: supported.point.threshold, strength, movable, gated: gatedIds.size, byCost, ...(alternative ? { alternative } : {}), statement };
}
