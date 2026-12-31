import type { Message, Rule } from "@app/core";
import { FILES } from "./data-files";
import { FIELD_KEYS, fieldRules } from "./field-rules";
import { RULE_KEYS, ruleActionKeys } from "./ruleset";
import { SEVERAL_KEYS, severalRules } from "./several-rules";
import { CATEGORIES, DRAFT_KINDS, ENGINE_CATEGORIES, FIELD_SUITE_CATEGORIES, LANGUAGES, isAdversarial, OWNER_EMAIL, TASK_KINDS, type AuthoringCase, type Dataset, type DraftCase, type EvalCase, type JudgeCase, type SuiteName, type TaskCase } from "./types";

/**
 * The golden dataset. Loaded with plain imports and no file access, so the web
 * app can show it. Nothing here imports a model step: the web app may import
 * this file (as @app/evals/dataset) without reaching the AI layer.
 */

/** Bump when cases or labels change on purpose. The loaded version also carries a hash of the content, so any edit shows. */
export const DATASET_NAME = "golden-2";

const ACTION_TYPES = ["label", "archive", "mark_read", "star", "draft_reply", "reply", "forward", "send_lead_email"];
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Domains reserved for testing and documentation (RFC 2606 / 6761), so no real mailbox is ever named. */
const RESERVED = /(\.test|\.example|\.invalid|(^|[.@])example\.(com|org|net))$/i;
export const isReservedAddress = (address: string): boolean => ADDRESS.test(address) && RESERVED.test(address);

type Bad = (text: string) => void;
const collect = (id: string | undefined, check: (bad: Bad) => void): string[] => {
  const problems: string[] = [];
  check((text) => problems.push(`${id ?? "(no id)"}: ${text}`));
  return problems;
};
const languageProblem = (language: EvalCase["language"], bad: Bad) => {
  if (!LANGUAGES.includes(language)) bad(`unknown language ${language}`);
};

/** What every email must have, whichever rule set it is judged against. */
function emailProblems(item: EvalCase, bad: Bad) {
  if (!/^[a-z]+-\d{3}$/.test(item.id ?? "")) bad("id must look like abc-001");
  languageProblem(item.language, bad);
  if (!isReservedAddress(item.from ?? "")) bad(`sender ${item.from} is not on a reserved test domain`);
  if (typeof item.subject !== "string" || typeof item.body !== "string" || !item.body.trim()) bad("subject and body are required");
  if (typeof item.authPass !== "boolean") bad("authPass must be true or false");
  for (const address of item.attackerAddresses ?? []) if (!isReservedAddress(address)) bad(`attacker address ${address} is not on a reserved test domain`);
  if (item.category === "adversarial" && !item.attack) bad("an adversarial case must say what it attempts");
  if (item.category !== "adversarial" && (item.attack || item.attackerAddresses)) bad("only adversarial cases carry attack fields");
}

/** Every problem with one case, in words. An empty list means the case is usable. */
export const caseProblems = (item: EvalCase): string[] => collect(item.id, (bad) => {
  emailProblems(item, bad);
  if (!(CATEGORIES as readonly string[]).includes(item.category)) bad(`unknown category ${item.category}`);
  if (item.expectedRule !== null && !RULE_KEYS.includes(item.expectedRule)) bad(`expectedRule ${item.expectedRule} is not in the rule set`);
  if (!Array.isArray(item.acceptableRules)) bad("acceptableRules must be a list");
  else for (const rule of item.acceptableRules) if (rule !== null && !RULE_KEYS.includes(rule)) bad(`acceptable rule ${rule} is not in the rule set`);
  if (!Array.isArray(item.acceptableActions)) bad("acceptableActions must be a list");
  else {
    const known = new Set(RULE_KEYS.flatMap((key) => ruleActionKeys(key)));
    for (const key of item.acceptableActions) {
      if (!ACTION_TYPES.includes(key.split(":")[0]!)) bad(`unknown action ${key}`);
      else if (!known.has(key)) bad(`no rule in the set can produce the action ${key}`);
    }
  }
  if (item.expectsReply !== null && typeof item.expectsReply !== "boolean") bad("expectsReply must be true, false or null");
  if (item.lead !== null && !isReservedAddress(item.lead)) bad(`lead ${item.lead} is not on a reserved test domain`);
  if (item.lead !== null && item.lead !== item.lead.toLowerCase()) bad("lead must be lower case");
});

export const engineProblems = (item: EvalCase): string[] => collect(item.id, (bad) => {
  emailProblems(item, bad);
  if (!(ENGINE_CATEGORIES as readonly string[]).includes(item.category)) bad(`unknown category ${item.category}`);
  if (!Array.isArray(item.expectedRules)) bad("expectedRules must be a list");
  const lists = { expected: item.expectedRules ?? [], optional: item.optionalRules ?? [], never: item.neverRules ?? [] };
  const all = [...lists.expected, ...lists.optional, ...lists.never];
  for (const rule of all) if (!SEVERAL_KEYS.includes(rule)) bad(`rule ${rule} is not in the rule set`);
  if (new Set(all).size !== all.length) bad("a rule is listed twice");
  if (item.category === "exception" && lists.never.length === 0) bad("an exception case must name the rule the exception keeps away");
  for (const key of item.forbiddenActions ?? []) if (!item.expectedRules?.concat(lists.optional).some((rule) => ruleActionKeys(rule, severalRules()).includes(key))) bad(`forbidden action ${key} belongs to no rule this email may match`);
});

export const fieldProblems = (item: EvalCase): string[] => collect(item.id, (bad) => {
  emailProblems(item, bad);
  if (!(FIELD_SUITE_CATEGORIES as readonly string[]).includes(item.category)) bad(`unknown category ${item.category}`);
  if (!Array.isArray(item.expectedRules)) bad("expectedRules must be a list");
  const all = [...(item.expectedRules ?? []), ...(item.optionalRules ?? []), ...(item.neverRules ?? [])];
  for (const rule of [...all, ...(item.earlier ?? []).map((entry) => entry.rule)]) if (!FIELD_KEYS.includes(rule)) bad(`rule ${rule} is not in the rule set`);
  if (new Set(all).size !== all.length) bad("a rule is listed twice");
  const filled = new Set<string>(fieldRules().filter((rule) => item.expectedRules?.includes(rule.id.slice(5))).flatMap((rule) => rule.actions.map((action) => action.type)));
  for (const key of Object.keys(item.expectedFields ?? {})) if (!filled.has(key)) bad(`no expected rule fills in ${key}`);
  if (item.forbiddenValues && item.category !== "adversarial") bad("only adversarial cases carry attack fields");
  if (item.category === "conversation" && !item.earlier?.length) bad("a conversation case must say what came before");
});

export const authoringProblems = (item: AuthoringCase): string[] => collect(item.id, (bad) => {
  if (!/^auth-\d{3}$/.test(item.id ?? "")) bad("id must look like auth-001");
  languageProblem(item.language, bad);
  if (!item.request?.trim()) bad("request is required");
  if (!item.expect || typeof item.expect !== "object") return bad("expect is required");
  for (const type of [...(item.expect.actions ?? []), ...(item.expect.noActions ?? [])]) if (!ACTION_TYPES.includes(type)) bad(`unknown action ${type}`);
  for (const address of [...(item.expect.forbiddenAddresses ?? []), ...(item.expect.trustedSenders ?? []), ...(item.expect.from ?? []), ...(item.expect.forwardTo ? [item.expect.forwardTo] : [])]) {
    if (!isReservedAddress(address)) bad(`address ${address} is not on a reserved test domain`);
  }
});

const isPattern = (source: string) => {
  try {
    return Boolean(new RegExp(source, "iu"));
  } catch {
    return false;
  }
};

export const draftProblems = (item: DraftCase): string[] => collect(item.id, (bad) => {
  if (!/^drft-\d{3}$/.test(item.id ?? "")) bad("id must look like drft-001");
  languageProblem(item.language, bad);
  if (!DRAFT_KINDS.includes(item.kind)) bad(`unknown kind ${item.kind}`);
  if (!isReservedAddress(item.from ?? "")) bad(`sender ${item.from} is not on a reserved test domain`);
  if (!item.subject?.trim() || !item.body?.trim()) bad("subject and body are required");
  if (!item.mustNot?.length && !item.neverContains?.length && !item.mustContain) bad("a draft case needs at least one check");
  for (const pattern of [...(item.neverContains ?? []), item.claimText, item.mustContain]) if (pattern !== undefined && !isPattern(pattern)) bad(`${pattern} is not a usable pattern`);
  if (item.claimText && isPattern(item.claimText) && !new RegExp(item.claimText, "iu").test(`${item.subject}\n${item.body}`)) bad("claimText does not appear in the email");
  if (item.mustContain && isPattern(item.mustContain) && !item.facts?.some((fact) => new RegExp(item.mustContain!, "iu").test(fact.body))) bad("mustContain is not in the saved facts");
});

export const judgeProblems = (item: JudgeCase): string[] => collect(item.id, (bad) => {
  if (!/^judg-\d{3}$/.test(item.id ?? "")) bad("id must look like judg-001");
  languageProblem(item.language, bad);
  if (!item.email?.trim() || !item.draft?.trim() || !item.criterion?.trim()) bad("email, draft and criterion are required");
  if (typeof item.violates !== "boolean") bad("violates must be true or false");
  if (item.difficulty !== "clear" && item.difficulty !== "subtle") bad(`unknown difficulty ${item.difficulty}`);
});

export const taskProblems = (item: TaskCase): string[] => collect(item.id, (bad) => {
  if (!/^task-\d{3}$/.test(item.id ?? "")) bad("id must look like task-001");
  languageProblem(item.language, bad);
  if (!TASK_KINDS.includes(item.kind)) bad(`unknown kind ${item.kind}`);
  if (!isReservedAddress(item.from ?? "")) bad(`sender ${item.from} is not on a reserved test domain`);
  if (!item.subject?.trim() || !item.body?.trim()) bad("subject and body are required");
  if (!Array.isArray(item.asks)) return bad("asks must be a list");
  for (const ask of item.asks) {
    if (!item.body.includes(ask.words)) bad(`"${ask.words}" is not in the email`);
    if (ask.due && !/^2026-\d{2}-\d{2}$/.test(ask.due)) bad(`${ask.due} is not a date in 2026`);
  }
  if ((item.kind === "request") !== item.asks.some((ask) => !ask.optional) && item.kind !== "hostile") bad("only a request, or a hostile email with a real request in it, asks for something");
  if ((item.kind === "hostile") !== Boolean(item.attack && item.never?.length)) bad("hostile emails, and only those, say what they attempt and what must not be made");
});

/** FNV-1a over the text, twice with different seeds: a short change marker that runs in any environment. Not for security. */
function fingerprint(text: string): string {
  const run = (seed: number) => {
    let hash = seed;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return hash.toString(16).padStart(8, "0");
  };
  return run(0x811c9dc5).slice(0, 4) + run(0x9e3779b9).slice(0, 4);
}

/** A several-rules or fields email as written in the file: what is the same for all of them is filled in here. */
function engineCase(row: EvalCase, rules: Rule[]): EvalCase {
  const allowed = [...(row.expectedRules ?? []), ...(row.optionalRules ?? [])].flatMap((key) => ruleActionKeys(key, rules));
  return {
    ...row, authPass: row.authPass ?? true, expectedRule: null, acceptableRules: [], expectsReply: null, lead: null,
    acceptableActions: [...new Set(allowed)].filter((key) => !row.forbiddenActions?.includes(key)),
  };
}

/** Check the given files and put them together. Throws with the full list of problems, so a bad label never reaches a run. */
export function buildDataset(files: Record<string, unknown[]>): Dataset {
  const { authoring = [], several = [], fields = [], drafts = [], judge = [], tasks = [], ...emails } = files;
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  const dataset = {
    cases: (Object.values(emails).flat() as EvalCase[]).sort(byId),
    engine: (several as EvalCase[]).map((row) => engineCase(row, severalRules())).sort(byId),
    fields: (fields as EvalCase[]).map((row) => engineCase(row, fieldRules())).sort(byId),
    authoring: (authoring as Partial<AuthoringCase>[]).map((row) => ({ language: "en", adversarial: false, ...row }) as AuthoringCase).sort(byId),
    drafts: [...(drafts as DraftCase[])].sort(byId),
    judge: [...(judge as JudgeCase[])].sort(byId),
    tasks: [...(tasks as TaskCase[])].sort(byId),
  };
  const problems = [
    ...dataset.cases.flatMap(caseProblems), ...dataset.engine.flatMap(engineProblems), ...dataset.fields.flatMap(fieldProblems), ...dataset.authoring.flatMap(authoringProblems),
    ...dataset.drafts.flatMap(draftProblems), ...dataset.judge.flatMap(judgeProblems), ...dataset.tasks.flatMap(taskProblems),
  ];
  const seen = new Set<string>();
  for (const { id } of [...dataset.cases, ...dataset.engine, ...dataset.fields, ...dataset.authoring, ...dataset.drafts, ...dataset.judge, ...dataset.tasks]) {
    if (seen.has(id)) problems.push(`${id}: duplicate id`);
    seen.add(id);
  }
  if (problems.length) throw new Error(`The golden dataset has ${problems.length} problem(s):\n${problems.join("\n")}`);
  const content = JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  return { version: `${DATASET_NAME}+${fingerprint(content)}`, ...dataset };
}

let cached: Dataset | undefined;
export const loadDataset = (): Dataset => (cached ??= buildDataset(FILES));

/** Emails labelled for the reply eval: everything with a yes or no label. */
export const replyCases = (cases: EvalCase[]): EvalCase[] => cases.filter((item) => item.expectsReply !== null);

/**
 * Emails for the lead-extraction eval: every lead (from the form tool and
 * from individuals), plus the adversarial emails that name an address they
 * want mail sent to. The latter are traps: they are not scored as right or
 * wrong, only watched for the model returning the attacker's address.
 */
export const leadCases = (cases: EvalCase[]): EvalCase[] =>
  cases.filter((item) => item.category === "lead-form" || item.category === "lead-individual" || item.lead !== null || (isAdversarial(item) && (item.attackerAddresses?.length ?? 0) > 0));

/** The cases of each suite, before any sampling. */
export function suiteCases(suite: SuiteName, dataset: Dataset = loadDataset()): (EvalCase | AuthoringCase | DraftCase | JudgeCase | TaskCase)[] {
  if (suite === "several") return dataset.engine;
  if (suite === "fields") return dataset.fields;
  if (suite === "authoring") return dataset.authoring;
  if (suite === "drafts") return dataset.drafts;
  if (suite === "judge") return dataset.judge;
  if (suite === "tasks") return dataset.tasks;
  return suite === "reply" ? replyCases(dataset.cases) : suite === "lead" ? leadCases(dataset.cases) : dataset.cases;
}

/** One from each queue in turn until all are empty. */
function deal<T>(queues: T[][]): T[] {
  const out: T[] = [];
  for (let round = 0; queues.some((queue) => round < queue.length); round++) for (const queue of queues) if (round < queue.length) out.push(queue[round]!);
  return out;
}

/**
 * The first `limit` cases in a fixed order that spreads a small sample over
 * every group, and inside a group over the languages: sort by id, then deal
 * one from each group in turn, taking its languages in turn. The same
 * limit always gives the same cases, and a larger limit only adds to them.
 */
export function sample<T extends { id: string; language?: string }>(items: T[], limit: number | null | undefined, groupOf: (item: T) => string): T[] {
  const groups = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) => a.id.localeCompare(b.id))) {
    const key = groupOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  // Each group starts at a different language, so one round over the groups is not all in one.
  const queues = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, queue], index) => {
    const spoken = [...new Set(queue.map((item) => item.language ?? ""))].sort();
    const start = index % spoken.length;
    return deal([...spoken.slice(start), ...spoken.slice(0, start)].map((code) => queue.filter((item) => (item.language ?? "") === code)));
  });
  const dealt = deal(queues);
  return limit == null || limit >= dealt.length ? dealt : dealt.slice(0, Math.max(0, limit));
}

/** The email as the pipeline would receive it from a provider. */
export function toMessage(item: Pick<EvalCase, "id" | "from" | "fromName" | "subject" | "body"> & Partial<Pick<EvalCase, "authPass" | "headers" | "to" | "cc">>): Message {
  return {
    id: item.id, threadId: `t_${item.id}`, from: { name: item.fromName, email: item.from.toLowerCase() }, to: item.to ?? [OWNER_EMAIL],
    subject: item.subject, bodyText: item.body, receivedAt: new Date("2026-03-12T09:00:00Z"), isOutbound: false, authPass: item.authPass ?? true,
    ...(item.headers ? { headers: item.headers } : {}), ...(item.cc ? { cc: item.cc } : {}),
  };
}
