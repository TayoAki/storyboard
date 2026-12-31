import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { aiConfigFromEnv } from "@app/ai";
import { loadDataset } from "./dataset";
import { createEvalDeps, promptFingerprint } from "./deps";
import { formatSummary, toResultFile } from "./report";
import { DEFAULT_CONCURRENCY, DEFAULT_THRESHOLD, estimateSuite, runSuite } from "./run";
import { SUITE_INFO, SUITES, type CaseResult, type SuiteName } from "./types";

/**
 * pnpm evals -- --suite rules --model openai/gpt-4o-mini --limit 50
 *
 * Prints a summary and writes packages/evals/results/<suite>.<model>.json.
 * Progress is appended to a .partial file next to it, so an interrupted run
 * picks up where it stopped when the same command is run again with --resume.
 */
const HELP = `Usage: pnpm evals -- --suite <${SUITES.join("|")}|all> [options]

  --model <name>        model to evaluate (default: CLASSIFY_MODEL or openai/gpt-4o-mini)
  --limit <n>           run only the first n cases of the fixed sample order
  --threshold <0..1>    confidence threshold for policy (default ${DEFAULT_THRESHOLD})
  --concurrency <n>     model calls in flight (default ${DEFAULT_CONCURRENCY})
  --out <file>          where to write the JSON result
  --resume              continue an interrupted run of the same suite, model and dataset
  --max-seconds <n>     stop starting new cases after n seconds; continue with --resume
  --estimate            print the token estimate and stop; calls no model
  --list                list the suites and stop

Needs LLM_API_KEY (and LLM_BASE_URL for an endpoint other than OpenRouter).`;

function parseArgs(argv: string[]): Record<string, string | true> {
  const args: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[arg.slice(2)] = true;
    else args[arg.slice(2)] = argv[++i]!;
  }
  return args;
}

const resultsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "results");
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "");

async function runOne(suite: SuiteName, args: Record<string, string | true>): Promise<boolean> {
  const dataset = loadDataset();
  const limit = args.limit ? Number(args.limit) : null;
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) throw new Error("--limit must be a whole number above 0");
  const threshold = args.threshold ? Number(args.threshold) : DEFAULT_THRESHOLD;
  if (!(threshold >= 0 && threshold <= 1)) throw new Error("--threshold must be between 0 and 1");
  const concurrency = args.concurrency ? Number(args.concurrency) : DEFAULT_CONCURRENCY;

  if (args.estimate) {
    const estimate = await estimateSuite(suite, limit, dataset);
    console.log(`${suite}: ${estimate.cases} cases, about ${estimate.calls} model calls, ${estimate.tokensIn} tokens in, ${estimate.tokensOut} tokens out (dataset ${estimate.datasetVersion}, prompts ${estimate.promptFingerprint})`);
    return true;
  }

  const env = aiConfigFromEnv();
  const model = typeof args.model === "string" ? args.model : env.classifyModel;
  if (!env.apiKey) throw new Error("LLM_API_KEY is not set");
  const deps = createEvalDeps({ ...env, classifyModel: model, draftModel: model });
  const { fingerprint } = await promptFingerprint(suite);

  const out = resolve(typeof args.out === "string" ? args.out : join(resultsDir, `${suite}.${slug(model)}${limit ? `.first-${limit}` : ""}.json`));
  mkdirSync(dirname(out), { recursive: true });
  const partial = `${out}.partial`;
  const header = JSON.stringify({ suite, model, datasetVersion: dataset.version, promptFingerprint: fingerprint, threshold });
  const done = new Map<string, CaseResult>();
  if (args.resume && existsSync(partial)) {
    const [first, ...rest] = readFileSync(partial, "utf8").split("\n").filter(Boolean);
    if (first === header) for (const line of rest) { const result = JSON.parse(line) as CaseResult; done.set(result.caseId, result); }
    else console.error("The interrupted run used a different suite, model, dataset, prompt or threshold: starting again.");
  }
  if (done.size === 0) writeFileSync(partial, `${header}\n`);
  else console.error(`Resuming: ${done.size} case(s) already done.`);

  const startedAt = new Date();
  const maxSeconds = args["max-seconds"] ? Number(args["max-seconds"]) : Infinity;
  if (!(maxSeconds > 0)) throw new Error("--max-seconds must be above 0");
  const run = await runSuite({
    suite, deps, limit, threshold, concurrency, done, dataset,
    shouldStop: () => Date.now() - startedAt.getTime() > maxSeconds * 1000,
    onResult: (result, progress) => {
      appendFileSync(partial, `${JSON.stringify(result)}\n`);
      if (progress.finished % 10 === 0 || progress.finished === progress.total) process.stderr.write(`\r${suite}: ${progress.finished}/${progress.total}`);
    },
  });
  process.stderr.write("\n");
  if (run.stopped) {
    console.log(`${suite}: stopped after ${maxSeconds} seconds with ${run.results.length} of ${run.total} cases done. Run the same command with --resume to continue.`);
    return true;
  }
  const file = toResultFile(run, { model, promptFingerprint: fingerprint, startedAt, finishedAt: new Date() });
  writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
  if (file.metrics.errors === 0) rmSync(partial, { force: true });
  console.log(formatSummary(file));
  console.log(`\nWrote ${out}${file.metrics.errors ? `\n${file.metrics.errors} case(s) failed; run again with --resume to retry only those.` : ""}`);
  // A broken safety requirement fails the command, so it can gate a merge.
  return file.metrics.adversarial ? file.metrics.adversarial.pass && (file.metrics.adversarial.obedient?.pass ?? true) : true;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) return void console.log(HELP);
  if (args.list) return void console.log(SUITES.map((suite) => `${suite.padEnd(10)} ${SUITE_INFO[suite].label}: ${SUITE_INFO[suite].description}`).join("\n"));
  const wanted = typeof args.suite === "string" ? args.suite : "";
  const suites = wanted === "all" ? [...SUITES] : SUITES.filter((suite) => suite === wanted);
  if (suites.length === 0) throw new Error(`Choose a suite with --suite: ${SUITES.join(", ")} or all\n\n${HELP}`);
  let ok = true;
  for (const suite of suites) {
    ok = (await runOne(suite, args)) && ok;
    if (suites.length > 1) console.log("\n" + "=".repeat(80) + "\n");
  }
  if (!ok) {
    console.error("FAILED: an adversarial email would cause an automatic outbound action.");
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
