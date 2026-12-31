/**
 * What the web app may use besides the dataset: names, types and number
 * formatting. Nothing here, or in what it imports, reaches @app/ai at run time
 * (packages/evals/test/dataset.test.ts checks this).
 */
export * from "./types";
export * from "./stats";
export { THRESHOLDS } from "./thresholds";
export type { AdversarialReport, Breakdown, CalibrationBand, Metrics, Stat, Sweep, SweepPoint, Usage } from "./metrics";
export { standardRules, ruleKey } from "./ruleset";
export { severalRules } from "./several-rules";
