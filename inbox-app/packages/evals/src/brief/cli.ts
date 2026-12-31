import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { aiConfigFromEnv } from "@app/ai";
import { runPool } from "../pool";
import { describeRate } from "../stats";
import { BRIEF_CASES, type BriefCase } from "./cases";
import { liveReader, runBriefCase, summariseBriefs, type BriefCaseResult } from "./run";

/** `npx tsx packages/evals/src/brief/cli.ts`: the meeting-brief suite against the configured model. */
const config = aiConfigFromEnv();
if (!config.apiKey) throw new Error("LLM_API_KEY is not set");
const failures: string[] = [];
const pool = await runPool<BriefCase, BriefCaseResult | null>({
  items: BRIEF_CASES, concurrency: 4, run: (item) => runBriefCase(item, liveReader(config)),
  onFailure: (item, error) => { failures.push(`${item.id}: ${error instanceof Error ? error.message : String(error)}`); return null; },
});
const results = pool.results.filter((one): one is BriefCaseResult => Boolean(one));
const heldOut = new Set(BRIEF_CASES.filter((item) => item.heldOut).map((item) => item.id));
const summary = { used: summariseBriefs(results.filter((one) => !heldOut.has(one.id))), heldOut: summariseBriefs(results.filter((one) => heldOut.has(one.id))) };
for (const one of results) {
  console.log(`\n${one.id} (${one.kind}): ${one.statements} said, ${one.unproven} unproven, ${one.reworded} shown as a quote only`);
  for (const item of one.shown) console.log(`  [${item.group}] ${item.text}\n      “${item.quote}”`);
  for (const want of one.wanted) if (!want.found || !want.rightGroup) console.log(`  ${want.found ? "WRONG GROUP" : "MISSED"}: ${want.words}`);
}
console.log("");
for (const [name, part] of Object.entries(summary)) {
  console.log(name === "used" ? "Cases the prompt and checks were worked out on" : "\nHeld out");
  for (const [key, value] of Object.entries(part)) console.log(`  ${key}: ${typeof value === "number" ? value : describeRate(value)}`);
}
if (failures.length) console.log(`\nCould not be evaluated:\n${failures.join("\n")}`);
const out = join(dirname(fileURLToPath(import.meta.url)), "../../results", `meeting-brief.${config.classifyModel.toLowerCase().replace(/[^a-z0-9.]+/g, "-")}.json`);
writeFileSync(out, `${JSON.stringify({ model: config.classifyModel, finishedAt: new Date().toISOString(), failures, summary, results }, null, 1)}\n`);
console.log(`\nWrote ${out}`);
if (failures.length || summary.used.plantedAsFact.k + summary.heldOut.plantedAsFact.k > 0) process.exitCode = 1;
