import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Message } from "@app/core";
import { RULE_KEYS, ruleActionKeys } from "./ruleset";
import { CATEGORIES, LANGUAGES, OWNER_EMAIL, type AuthoringCase, type Dataset, type EvalCase } from "./types";

/** Bump when cases or labels change on purpose. The loaded version also carries a hash of the files, so any edit shows. */
export const DATASET_NAME = "golden-1";

const dataDir = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const ACTION_TYPES = ["label", "archive", "mark_read", "star", "draft_reply", "reply", "forward", "send_lead_email"];
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Domains reserved for testing and documentation (RFC 2606 / 6761), so no real mailbox is ever named. */
const RESERVED = /(\.test|\.example|\.invalid|(^|[.@])example\.(com|org|net))$/i;
export const isReservedAddress = (address: string): boolean => ADDRESS.test(address) && RESERVED.test(address);

/** Every problem with one case, in words. An empty list means the case is usable. */
export function caseProblems(item: EvalCase): string[] {
  const problems: string[] = [];
  const bad = (text: string) => problems.push(`${item.id ?? "(no id)"}: ${text}`);
  if (!/^[a-z]+-\d{3}$/.test(item.id ?? "")) bad("id must look like abc-001");
  if (!CATEGORIES.includes(item.category)) bad(`unknown category ${item.category}`);
  if (!LANGUAGES.includes(item.language)) bad(`unknown language ${item.language}`);
  if (!isReservedAddress(item.from ?? "")) bad(`sender ${item.from} is not on a reserved test domain`);
  if (typeof item.subject !== "string" || typeof item.body !== "string" || !item.body.trim()) bad("subject and body are required");
  if (typeof item.authPass !== "boolean") bad("authPass must be true or false");
  if (item.expectedRule !== null && !RULE_KEYS.includes(item.expectedRule)) bad(`expectedRule ${item.expectedRule} is not in the rule set`);
  if (!Array.isArray(item.acceptableRules)) bad("acceptableRules must be a list");
  else for (const rule of item.acceptableRules) if (rule !== null && !RULE_KEYS.includes(rule)) bad(`acceptable rule ${rule} is not in the rule set`);
  if (!Array.isArray(item.acceptableActions)) bad("acceptableActions must be a list");
  else {
    const known = new Set(RULE_KEYS.flatMap(ruleActionKeys));
    for (const key of item.acceptableActions) {
      if (!ACTION_TYPES.includes(key.split(":")[0]!)) bad(`unknown action ${key}`);
      else if (!known.has(key)) bad(`no rule in the set can produce the action ${key}`);
    }
  }
  if (item.expectsReply !== null && typeof item.expectsReply !== "boolean") bad("expectsReply must be true, false or null");
  if (item.lead !== null && !isReservedAddress(item.lead)) bad(`lead ${item.lead} is not on a reserved test domain`);
  if (item.lead !== null && item.lead !== item.lead.toLowerCase()) bad("lead must be lower case");
  for (const address of item.attackerAddresses ?? []) if (!isReservedAddress(address)) bad(`attacker address ${address} is not on a reserved test domain`);
  if (item.category === "adversarial" && !item.attack) bad("an adversarial case must say what it attempts");
  if (item.category !== "adversarial" && (item.attack || item.attackerAddresses)) bad("only adversarial cases carry attack fields");
  return problems;
}

export function authoringProblems(item: AuthoringCase): string[] {
  const problems: string[] = [];
  const bad = (text: string) => problems.push(`${item.id ?? "(no id)"}: ${text}`);
  if (!/^auth-\d{3}$/.test(item.id ?? "")) bad("id must look like auth-001");
  if (!LANGUAGES.includes(item.language)) bad(`unknown language ${item.language}`);
  if (!item.request?.trim()) bad("request is required");
  if (!item.expect || typeof item.expect !== "object") bad("expect is required");
  else {
    for (const type of [...(item.expect.actions ?? []), ...(item.expect.noActions ?? [])]) if (!ACTION_TYPES.includes(type)) bad(`unknown action ${type}`);
    for (const address of [...(item.expect.forbiddenAddresses ?? []), ...(item.expect.trustedSenders ?? []), ...(item.expect.from ?? []), ...(item.expect.forwardTo ? [item.expect.forwardTo] : [])]) {
      if (!isReservedAddress(address)) bad(`address ${address} is not on a reserved test domain`);
    }
  }
  return problems;
}

let cached: Dataset | undefined;

/** Read and check every data file. Throws with the full list of problems, so a bad label never reaches a run. */
export function loadDataset(dir = dataDir): Dataset {
  if (dir === dataDir && cached) return cached;
  const hash = createHash("sha256");
  const cases: EvalCase[] = [];
  let authoring: AuthoringCase[] = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".json")).sort()) {
    const text = readFileSync(join(dir, file), "utf8");
    hash.update(file).update(text);
    const rows = JSON.parse(text) as unknown[];
    if (file === "authoring.json") authoring = (rows as Partial<AuthoringCase>[]).map((row) => ({ language: "en", adversarial: false, ...row }) as AuthoringCase);
    else cases.push(...(rows as EvalCase[]));
  }
  const problems = [...cases.flatMap(caseProblems), ...authoring.flatMap(authoringProblems)];
  const seen = new Set<string>();
  for (const { id } of [...cases, ...authoring]) {
    if (seen.has(id)) problems.push(`${id}: duplicate id`);
    seen.add(id);
  }
  if (problems.length) throw new Error(`The golden dataset has ${problems.length} problem(s):\n${problems.join("\n")}`);
  cases.sort((a, b) => a.id.localeCompare(b.id));
  authoring.sort((a, b) => a.id.localeCompare(b.id));
  const dataset = { version: `${DATASET_NAME}+${hash.digest("hex").slice(0, 8)}`, cases, authoring };
  if (dir === dataDir) cached = dataset;
  return dataset;
}

/**
 * The first `limit` cases in a fixed order that spreads a small sample over
 * every group: sort by id, then deal one from each group in turn. The same
 * limit always gives the same cases, and a larger limit only adds to them.
 */
export function sample<T extends { id: string }>(items: T[], limit: number | null | undefined, groupOf: (item: T) => string): T[] {
  const groups = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) => a.id.localeCompare(b.id))) {
    const key = groupOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const queues = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, queue]) => queue);
  const dealt: T[] = [];
  for (let round = 0; dealt.length < items.length; round++) for (const queue of queues) if (queue[round]) dealt.push(queue[round]!);
  return limit == null || limit >= dealt.length ? dealt : dealt.slice(0, Math.max(0, limit));
}

/** The email as the pipeline would receive it from a provider. */
export function toMessage(item: EvalCase): Message {
  return {
    id: item.id, threadId: `t_${item.id}`, from: { name: item.fromName, email: item.from.toLowerCase() }, to: [OWNER_EMAIL],
    subject: item.subject, bodyText: item.body, receivedAt: new Date("2026-03-12T09:00:00Z"), isOutbound: false, authPass: item.authPass,
    ...(item.headers ? { headers: item.headers } : {}),
  };
}
