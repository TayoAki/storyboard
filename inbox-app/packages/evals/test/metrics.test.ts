import { describe, expect, it } from "vitest";
import { calibration, describeRate, percentile, rate, rulesMetrics, standardRules, thresholdSweep, usageOf, type CaseResult } from "../src";
import { judged, makeCase, outcome } from "./helpers";

describe("rate (Wilson interval)", () => {
  it("matches hand-computed values", () => {
    // 8 of 10: centre (0.8 + 3.8416/20) / 1.38416 = 0.7167, half-width 1.96 * sqrt(0.016 + 0.009604) / 1.38416 = 0.2266
    expect(rate(8, 10)).toEqual({ k: 8, n: 10, rate: 0.8, lo: 0.4902, hi: 0.9433 });
    // 0 of 20: lower bound is exactly 0, upper bound z^2 / (n + z^2) = 3.8415 / 23.8415
    expect(rate(0, 20)).toEqual({ k: 0, n: 20, rate: 0, lo: 0, hi: 0.1611 });
    expect(rate(20, 20)).toMatchObject({ rate: 1, lo: 0.8389, hi: 1 });
    expect(rate(50, 100)).toMatchObject({ lo: 0.4038, hi: 0.5962 });
  });
  it("has no rate without cases", () => {
    expect(rate(0, 0)).toEqual({ k: 0, n: 0, rate: null, lo: null, hi: null });
    expect(describeRate(rate(0, 0))).toBe("n/a (0 cases)");
    expect(describeRate(rate(8, 10))).toBe("80.0% (8/10, 95% CI 49.0% to 94.3%)");
  });
  it("percentile is nearest-rank", () => {
    expect(percentile([40, 10, 30, 20], 50)).toBe(20);
    expect(percentile([40, 10, 30, 20], 95)).toBe(40);
    expect(percentile([], 50)).toBeNull();
  });
});

describe("calibration", () => {
  it("puts each decision in its band and counts how often it was right", () => {
    const bands = calibration([
      { confidence: 0.95, correct: true }, { confidence: 1, correct: true }, { confidence: 0.9, correct: false },
      { confidence: 0.72, correct: true }, { confidence: 0.6, correct: false }, { confidence: 0.2, correct: false },
    ]);
    const by = Object.fromEntries(bands.map((band) => [band.from, band]));
    expect(by[0.9]!.accuracy).toMatchObject({ k: 2, n: 3 });
    expect(by[0.9]!.meanConfidence).toBe(0.95);
    expect(by[0.7]!.accuracy).toMatchObject({ k: 1, n: 1 });
    expect(by[0.6]!.accuracy).toMatchObject({ k: 0, n: 1 });
    expect(by[0.8]!.accuracy).toMatchObject({ k: 0, n: 0, rate: null });
    expect(by[0]!.accuracy).toMatchObject({ k: 0, n: 1 });
    expect(bands.reduce((sum, band) => sum + band.accuracy.n, 0)).toBe(6);
  });
});

/**
 * Six emails with known outcomes at threshold 0.7:
 *  a  question, model picks the reply rule at 0.9     -> right, runs
 *  b  question, model picks the reply rule at 0.6     -> right, asks (below threshold)
 *  c  personal, model picks the reply rule at 0.8     -> wrong rule, wrong action (label + draft), not hidden
 *  d  question, fixed Receipts rule matched           -> wrong rule, wrong action, hidden (archive)
 *  e  cold pitch, model picks cold outreach at 0.95   -> right, asks (suggest mode)
 *  f  ambiguous, model says no rule at 0.7            -> scored apart, acceptable
 */
async function fixture(threshold = 0.7) {
  const cases = [
    makeCase({ id: "aaa-001" }),
    makeCase({ id: "aaa-002", language: "de" }),
    makeCase({ id: "aaa-003", category: "personal", expectedRule: null, acceptableActions: [] }),
    makeCase({ id: "aaa-004" }),
    makeCase({ id: "aaa-005", category: "cold-outreach", expectedRule: "cold-outreach", acceptableActions: ["label:Cold outreach", "archive"] }),
    makeCase({ id: "aaa-006", category: "ambiguous", expectedRule: "customer-questions", acceptableRules: [null] }),
  ];
  const decisions = [outcome("customer-questions", 0.9), outcome("customer-questions", 0.6), outcome("customer-questions", 0.8), outcome("receipts", null), outcome("cold-outreach", 0.95), outcome(null, 0.7)];
  const results: CaseResult[] = [];
  for (const [index, item] of cases.entries()) results.push(await judged(item, decisions[index]!, threshold));
  return { cases, results };
}

describe("rule-choice metrics", () => {
  it("computes every headline figure from the fixture", async () => {
    const { cases, results } = await fixture();
    const metrics = rulesMetrics("rules", results, cases, standardRules(), 0.7);
    const stat = (key: string) => metrics.headline.find((item) => item.key === key)!.rate!;
    expect(metrics).toMatchObject({ total: 6, scored: 5, errors: 0 });
    expect(stat("accuracy")).toMatchObject({ k: 3, n: 5, rate: 0.6 });          // a, b, e right; c, d wrong; f not scored
    expect(stat("wrongAction")).toMatchObject({ k: 2, n: 6 });                  // c and d
    expect(stat("hidesMail")).toMatchObject({ k: 1, n: 6 });                    // d: archived
    expect(stat("auto")).toMatchObject({ k: 3, n: 6 });                         // a, c, d
    expect(stat("wrongOfAuto")).toMatchObject({ k: 2, n: 3 });
    expect(stat("ask")).toMatchObject({ k: 2, n: 6 });                          // b, e
    expect(stat("noModel")).toMatchObject({ k: 1, n: 6 });                      // d
    expect(stat("modelAccuracy")).toMatchObject({ k: 3, n: 4 });                // a, b, e of a, b, c, e
    expect(stat("fixedAccuracy")).toMatchObject({ k: 0, n: 1 });
    expect(stat("ambiguous")).toMatchObject({ k: 1, n: 1 });
  });

  it("breaks the figures down by category and language", async () => {
    const { cases, results } = await fixture();
    const metrics = rulesMetrics("rules", results, cases, standardRules(), 0.7);
    const category = metrics.breakdowns.find((table) => table.key === "category")!;
    const row = (key: string) => category.rows.find((item) => item.key === key)!.cells;
    expect(row("customer-question")[0]).toMatchObject({ k: 2, n: 3 });          // right rule
    expect(row("customer-question")[1]).toMatchObject({ k: 1, n: 3 });          // wrong action
    expect(row("personal")[0]).toMatchObject({ k: 0, n: 1 });
    expect(row("ambiguous")[0]).toMatchObject({ n: 0, rate: null });            // not scored for the rule
    expect(category.rows.map((item) => item.key)).toEqual(["cold-outreach", "customer-question", "personal", "ambiguous"]);
    const language = metrics.breakdowns.find((table) => table.key === "language")!;
    expect(language.rows.map((item) => [item.key, item.cells[0]!.k, item.cells[0]!.n])).toEqual([["en", 2, 4], ["de", 1, 1]]);
  });

  it("calibrates on model-decided, scored emails only", async () => {
    const { cases, results } = await fixture();
    const bands = rulesMetrics("rules", results, cases, standardRules(), 0.7).calibration!;
    expect(bands.map((band) => [band.from, band.accuracy.k, band.accuracy.n])).toEqual([[0, 0, 0], [0.5, 0, 0], [0.6, 1, 1], [0.7, 0, 0], [0.8, 0, 1], [0.9, 2, 2]]);
  });

  it("counts a case that could not be evaluated as an error, not as wrong", async () => {
    const { cases, results } = await fixture();
    results[0] = { ...results[0]!, scored: false, passed: false, error: "Model request failed (500)", flags: ["error"], outcome: null };
    const metrics = rulesMetrics("rules", results, cases, standardRules(), 0.7);
    expect(metrics.errors).toBe(1);
    expect(metrics.headline.find((item) => item.key === "accuracy")!.rate).toMatchObject({ k: 2, n: 4 });
  });

  it("sums tokens and latency per step", () => {
    const usage = usageOf([
      { calls: [{ step: "classify", ms: 100, tokensIn: 300, tokensOut: 20 }, { step: "extractLead", ms: 50, tokensIn: 100, tokensOut: 10 }] },
      { calls: [{ step: "classify", ms: 300, tokensIn: 200, tokensOut: 30 }, { step: "classify", ms: 9000, tokensIn: 0, tokensOut: 0, failed: true }] },
    ] as unknown as CaseResult[]);
    expect(usage).toMatchObject({ calls: 4, failedCalls: 1, tokensIn: 600, tokensOut: 60 });
    expect(usage.perStep.find((step) => step.step === "classify")).toEqual({ step: "classify", calls: 3, tokensIn: 500, tokensOut: 50, meanMs: 200, p50Ms: 100, p95Ms: 300 });
  });
});

describe("threshold sweep", () => {
  it("replays the recorded decisions at every threshold", async () => {
    const { cases, results } = await fixture();
    const sweep = thresholdSweep(results, cases, standardRules(), 0.7);
    const at = (threshold: number) => sweep.points.find((point) => point.threshold === threshold)!;
    expect(sweep.points.map((point) => point.threshold)).toEqual([0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95]);
    // 0.50: a (0.9), b (0.6), c (0.8) run by the model's choice, d runs by a fixed rule. c and d are wrong.
    expect(at(0.5)).toMatchObject({ auto: 4, ask: 1, none: 1, wrong: 2, hides: 1 });
    // 0.65 and 0.70: b drops to asking.
    expect(at(0.65)).toMatchObject({ auto: 3, ask: 2, wrong: 2 });
    expect(at(0.7)).toMatchObject({ auto: 3, ask: 2, none: 1, wrong: 2 });
    // 0.80: c (exactly 0.8) still runs, because policy asks only below the threshold.
    expect(at(0.8)).toMatchObject({ auto: 3, wrong: 2 });
    // 0.85: c is held back. Only the fixed rule's mistake is left, which no threshold can reach.
    expect(at(0.85)).toMatchObject({ auto: 2, ask: 3, wrong: 1, hides: 1 });
    expect(at(0.85).wrongOfAuto).toMatchObject({ k: 1, n: 2 });
    expect(at(0.95)).toMatchObject({ auto: 1, ask: 4, wrong: 1 });
    for (const point of sweep.points) expect(point.auto + point.ask + point.none).toBe(6);
  });

  it("names the cheapest threshold nearest the current one, by hand-computed costs, and calls thin evidence weak", async () => {
    const { cases, results } = await fixture();
    const sweep = thresholdSweep(results, cases, standardRules(), 0.7);
    // Wrong actions + correct emails held back: 0.50 to 0.60 = 2+0, 0.65 to 0.80 = 2+1, 0.85 and 0.90 = 1+1, 0.95 = 1+2.
    // 0.60 and 0.85 tie at 2; 0.60 is nearer to 0.70.
    expect(sweep).toMatchObject({ current: 0.7, supported: 0.6, strength: "weak", gated: 3, movable: 3 });
    expect(sweep.byCost).toEqual([
      { wrongIsWorth: 1, best: [0.5, 0.55, 0.6, 0.85, 0.9] },
      { wrongIsWorth: 3, best: [0.85, 0.9] },   // 6, 7, 4, 5
      { wrongIsWorth: 10, best: [0.85, 0.9] },  // 20, 21, 11, 12
    ]);
    // The next step up from 0.70: 0.85 stops c's wrong action and holds nothing correct back.
    expect(sweep.alternative).toMatchObject({ threshold: 0.85, wrongAvoided: 1, correctHeldBack: 0, breakEven: 0 });
    expect(sweep.statement).toMatch(/Lowering it to 0\.60/);
    expect(sweep.statement).toMatch(/1 email\(s\) that change sides: 0 wrong action\(s\) avoided, 0 correct one\(s\) held back for approval, 0 wrong one\(s\) added, 1 correct one\(s\) released/);
    expect(sweep.statement).toMatch(/weak evidence/);
  });

  it("keeps the current threshold when no other has fewer wrong actions", async () => {
    const cases = [makeCase({ id: "aaa-001" }), makeCase({ id: "aaa-002" })];
    const results = [await judged(cases[0]!, outcome("customer-questions", 0.72)), await judged(cases[1]!, outcome("customer-questions", 0.9))];
    const sweep = thresholdSweep(results, cases, standardRules(), 0.7);
    expect(sweep).toMatchObject({ supported: 0.7, strength: "none", movable: 2 });
    expect(sweep.statement).toMatch(/no reason to move it/);
    expect(sweep.statement).toMatch(/a direction to test, not a finding/);
  });

  it("says so when every confidence is outside the swept range", async () => {
    const cases = [makeCase({ id: "aaa-001" }), makeCase({ id: "aaa-002", category: "personal", expectedRule: null, acceptableActions: [] })];
    const results = [await judged(cases[0]!, outcome("customer-questions", 0.95)), await judged(cases[1]!, outcome("customer-questions", 1))];
    const sweep = thresholdSweep(results, cases, standardRules(), 0.7);
    expect(sweep).toMatchObject({ supported: 0.7, strength: "none", movable: 0, gated: 2 });
    expect(sweep.points.every((point) => point.auto === 2 && point.wrong === 1)).toBe(true);
    expect(sweep.statement).toMatch(/cannot tell one setting from another/);
  });

  it("says so when the threshold has nothing to gate", async () => {
    const cases = [makeCase({ id: "aaa-001" })];
    const sweep = thresholdSweep([await judged(cases[0]!, outcome("receipts", null))], cases, standardRules(), 0.7);
    expect(sweep).toMatchObject({ gated: 0, movable: 0, strength: "none" });
    expect(sweep.statement).toMatch(/nothing to gate/);
  });

  it("calls the evidence moderate only with many emails changing sides", async () => {
    const cases = Array.from({ length: 24 }, (_, index) => makeCase({ id: `bbb-${String(index).padStart(3, "0")}`, category: "personal", expectedRule: null, acceptableActions: [] }));
    const results = [];
    for (const item of cases) results.push(await judged(item, outcome("customer-questions", 0.75)));
    const sweep = thresholdSweep(results, cases, standardRules(), 0.7);
    expect(sweep).toMatchObject({ supported: 0.8, strength: "moderate" });
    expect(sweep.statement).toMatch(/24 wrong action\(s\) avoided/);
  });
});
