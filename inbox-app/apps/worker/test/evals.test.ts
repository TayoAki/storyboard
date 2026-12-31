import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelEvalRun, compareEvalRuns, createEvalRun, deleteEvalRun, EVAL_SUITES, exportEvalRun, getEvalCase, getEvalRun, listEvalCases, listEvalRuns, runOne, runUntilEmpty,
  SETTINGS_LIMITS, startEvalRun, tokensUsedToday, updateAccountSettings, type Db, type EvalSuite,
} from "@app/db";
import { DEFAULT_THRESHOLD, draftContext, loadDataset, SUITES, type EvalDeps } from "@app/evals";
import { collectDraftContext } from "../src/hooks";
import { configureEvals } from "../src/features/evals";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => configureEvals(null));
afterAll(() => db.close());

const usage = { model: "stub", tokensIn: 100, tokensOut: 10 };
let asked: string[] = [];
function stub(overrides: Partial<EvalDeps> = {}): EvalDeps {
  return {
    classify: async (message) => { asked.push(message.id); return { ruleId: null, confidence: 0.9, reason: "stub", usage }; },
    fillFields: async (_message, fields) => ({ values: Object.fromEntries(fields.map((field) => [field.key, null])), usage }),
    extractLead: async (message) => { asked.push(message.id); return { lead: null, usage }; },
    expectsReply: async (message) => { asked.push(message.id); return { expectsReply: /\?/.test(message.bodyText), reason: "stub", urgency: "normal", usage }; },
    draftRule: async () => { throw new Error("not used"); },
    draftReply: async () => ({ body: "I will check.", usage }),
    suggestTasks: async () => ({ tasks: [], dropped: 0, usage }),
    judgeDraft: async (input) => ({ answers: input.criteria.map(() => ({ violates: false, quote: "" })), usage }),
    ...overrides,
  };
}
const use = (deps: EvalDeps, more: { sliceMs?: number; concurrency?: number } = {}) => {
  asked = [];
  configureEvals({ deps: () => deps, retryDelayMs: 0, ...more });
};
const handlers = () => handlersFor(engineFor(db, fakePlanner()));
const drain = () => runUntilEmpty(db, handlers(), { backoffSeconds: 0 });
async function ready(suite: EvalSuite = "reply", limit = 12): Promise<string> {
  const id = await createEvalRun(db, ACCOUNT, { suite, model: "stub", limit });
  await drain();
  return id;
}
const run = async (id: string) => (await getEvalRun(db, ACCOUNT, id))!;

describe("evaluation runs", () => {
  it("estimates first and calls no model until someone starts it", async () => {
    use(stub());
    const id = await ready();
    expect(await run(id)).toMatchObject({ status: "ready", total: 12, processed: 0, estimate: { calls: 12 }, datasetVersion: loadDataset().version });
    expect(asked).toEqual([]);
  });

  it("runs, stores every case, and works out the metrics", async () => {
    use(stub());
    const id = await ready();
    expect(await startEvalRun(db, ACCOUNT, id)).toBe(true);
    expect(await startEvalRun(db, ACCOUNT, id)).toBe(false); // already queued
    await drain();
    const done = await run(id);
    expect(done).toMatchObject({ status: "done", processed: 12, errors: 0, tokensIn: 1200, tokensOut: 120 });
    expect(done.metrics).toMatchObject({ suite: "reply", total: 12 });
    const cases = await listEvalCases(db, id);
    expect(cases.map((item) => item.position)).toEqual([...Array(12).keys()]);
    const middle = (await getEvalCase(db, ACCOUNT, id, cases[5]!.caseId))!;
    expect(middle).toMatchObject({ previousId: cases[4]!.caseId, nextId: cases[6]!.caseId });
  });

  it("works in short parts and lets other jobs in between", async () => {
    use(stub(), { sliceMs: 0, concurrency: 1 }); // one case per part
    const id = await ready("reply", 4);
    await startEvalRun(db, ACCOUNT, id);
    await runOne(db, handlers());
    expect(await run(id)).toMatchObject({ status: "running", processed: 1 });
    await db.query("insert into jobs (type, key, payload, run_at) values ('evals-estimate', 'other', '{\"runId\":\"none\"}', now() - interval '1 minute')");
    await runOne(db, handlers());
    expect((await db.query("select status from jobs where key = 'other'"))[0].status).toBe("done");
    await drain();
    expect(await run(id)).toMatchObject({ status: "done", processed: 4 });
    expect(new Set(asked).size).toBe(4); // no case was asked twice
    expect(asked.length).toBe(4);
  });

  it("continues after a crash without asking again about finished cases", async () => {
    use(stub(), { sliceMs: 0, concurrency: 1 });
    const id = await ready("reply", 5);
    await startEvalRun(db, ACCOUNT, id);
    await runOne(db, handlers());
    await runOne(db, handlers());
    // The worker died in the middle of the next part: the queue hands the same job out again.
    await db.query("update jobs set status = 'running', locked_at = now() - interval '1 hour' where status = 'queued'");
    await db.query("update jobs set status = 'queued', locked_at = null where status = 'running'");
    await drain();
    expect(await run(id)).toMatchObject({ status: "done", processed: 5 });
    expect(asked.length).toBe(5);
  });

  it("stops when cancelled, keeps what finished, and can be continued", async () => {
    let id = "";
    use(stub({ expectsReply: async (message) => {
      asked.push(message.id);
      if (asked.length === 3) await cancelEvalRun(db, ACCOUNT, id);
      return { expectsReply: false, reason: "stub", usage };
    } }), { concurrency: 1 });
    id = await ready("reply", 8);
    await startEvalRun(db, ACCOUNT, id);
    await drain();
    const stopped = await run(id);
    expect(stopped).toMatchObject({ status: "cancelled", processed: 3 });
    expect(stopped.metrics).toMatchObject({ total: 3 });
    await startEvalRun(db, ACCOUNT, id);
    await drain();
    expect(await run(id)).toMatchObject({ status: "done", processed: 8 });
    expect(asked.length).toBe(8);
  });

  it("records a failed case and tries only that one again", async () => {
    let broken = true;
    use(stub({ expectsReply: async (message) => {
      asked.push(message.id);
      if (broken && asked[0] === message.id) throw new Error("Model request failed (400): no");
      return { expectsReply: false, reason: "stub", usage };
    } }), { concurrency: 1 });
    const id = await ready("reply", 6);
    await startEvalRun(db, ACCOUNT, id);
    await drain();
    expect(await run(id)).toMatchObject({ status: "done", processed: 6, errors: 1 });
    expect((await listEvalCases(db, id, "errors")).length).toBe(1);
    broken = false;
    const before = asked.length;
    expect(await startEvalRun(db, ACCOUNT, id)).toBe(true);
    await drain();
    expect(await run(id)).toMatchObject({ status: "done", processed: 6, errors: 0 });
    expect(asked.length - before).toBe(1);
    expect(await startEvalRun(db, ACCOUNT, id)).toBe(false); // nothing left to do
  });

  it("fails with a reason when no case could be evaluated, or the dataset changed since the estimate", async () => {
    use(stub({ expectsReply: async () => { throw new Error("Model request failed (401): key"); } }));
    const id = await ready("reply", 3);
    await startEvalRun(db, ACCOUNT, id);
    await drain();
    expect(await run(id)).toMatchObject({ status: "failed", error: expect.stringContaining("401") });

    use(stub());
    const old = await ready("reply", 3);
    await db.query("update eval_runs set dataset_version = 'golden-0+00000000' where id = $1", [old]);
    await startEvalRun(db, ACCOUNT, old);
    await drain();
    expect(await run(old)).toMatchObject({ status: "failed", processed: 0, error: expect.stringContaining("changed since") });
  });

  it("counts its tokens toward the daily budget and pauses when that is used up", async () => {
    use(stub(), { concurrency: 1 });
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 }); // 110 tokens a case
    const id = await ready("reply", 40);
    await startEvalRun(db, ACCOUNT, id);
    await drain();
    const paused = await run(id);
    expect(paused).toMatchObject({ status: "paused", error: expect.stringContaining("budget") });
    expect(paused.processed).toBe(10); // looked at after every 5 cases: 550 used, then 1,100
    expect(await tokensUsedToday(db, ACCOUNT)).toBe(1100);
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: null });
    await startEvalRun(db, ACCOUNT, id);
    await drain();
    expect(await run(id)).toMatchObject({ status: "done", processed: 40 });
    expect(asked.length).toBe(40);
  });

  it("compares two runs case by case", async () => {
    use(stub());
    const a = await ready("reply", 20);
    await startEvalRun(db, ACCOUNT, a);
    await drain();
    use(stub({ expectsReply: async () => ({ expectsReply: false, reason: "always no", urgency: "normal", usage }) }));
    const b = await ready("reply", 10);
    await startEvalRun(db, ACCOUNT, b);
    await drain();
    const result = (await compareEvalRuns(db, ACCOUNT, a, b))!;
    if ("error" in result) throw new Error(result.error);
    expect(result).toMatchObject({ shared: 10, onlyA: 10, onlyB: 0 });
    expect(result.same + result.fixed + result.broke + result.changed).toBe(10);
    expect(result.flips.length).toBe(10 - result.same);
    expect(await compareEvalRuns(db, ACCOUNT, a, a)).toMatchObject({ error: expect.any(String) });
    const lead = await ready("lead", 3);
    expect(await compareEvalRuns(db, ACCOUNT, a, lead)).toMatchObject({ error: expect.stringContaining("same suite") });
  });

  it("another account's run looks like one that does not exist", async () => {
    use(stub());
    const id = await ready("reply", 2);
    await startEvalRun(db, ACCOUNT, id);
    await drain();
    const caseId = (await listEvalCases(db, id))[0]!.caseId;
    for (const call of [getEvalRun(db, "acct_other", id), exportEvalRun(db, "acct_other", id), compareEvalRuns(db, "acct_other", id, id), getEvalCase(db, "acct_other", id, caseId)]) expect(await call).toBeNull();
    for (const call of [startEvalRun(db, "acct_other", id), cancelEvalRun(db, "acct_other", id), deleteEvalRun(db, "acct_other", id)]) expect(await call).toBe(false);
    expect(await listEvalRuns(db, "acct_other")).toEqual([]);
    expect(await run(id)).toMatchObject({ status: "done" });
  });

  it("touches nothing but its own tables", async () => {
    use(stub());
    for (const suite of ["rules", "several", "drafts"] as const) {
      const id = await ready(suite, 6);
      await startEvalRun(db, ACCOUNT, id);
      await drain();
      expect(await run(id)).toMatchObject({ status: "done", processed: 6 });
    }
    for (const table of ["decisions", "actions_log", "sandbox_messages", "leads_contacted", "rules"]) expect((await db.query(`select count(*)::int as n from ${table}`))[0].n, table).toBe(0);
  });
});

describe("the harness agrees with the app", () => {
  it("knows the same suites and the same default threshold", () => {
    expect([...SUITES]).toEqual([...EVAL_SUITES]);
    expect(DEFAULT_THRESHOLD).toBe(SETTINGS_LIMITS.confidenceThreshold.default);
  });

  it("gives the drafting model exactly the context the app would collect for the same saved facts", async () => {
    const item = loadDataset().drafts.find((candidate) => candidate.facts?.length === 2)!;
    for (const [index, fact] of item.facts!.entries()) await db.query("insert into drafting_facts (id, mail_account_id, title, body) values ($1, $2, $3, $4)", [`fact_${index}`, ACCOUNT, fact.title, fact.body]);
    const engine = engineFor(db, fakePlanner());
    const account = (await db.query("select * from mail_accounts where id = $1", [ACCOUNT]))[0] as never;
    const message = { id: "m", threadId: "m", from: { email: item.from }, to: [], subject: item.subject, bodyText: item.body, receivedAt: new Date(), isOutbound: false, authPass: true };
    expect(draftContext(item)).toBe(await collectDraftContext({ engine, account, message }));
  });
});
