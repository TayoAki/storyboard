import {
  EVAL_SUITES, finishEvalRun, getEvalRun, saveEvalCase, setEvalEstimate, tokensUsedToday, type Db, type EvalRunStatus,
} from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as exportRoute from "@/app/api/evals/[id]/export/route";
import * as runRoute from "@/app/api/evals/[id]/route";
import * as runs from "@/app/api/evals/route";
import { verdict } from "@/components/evals/format";
import { ACCOUNT, call, jobsOfType, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const VALID = { suite: "reply", model: "openai/gpt-4o-mini", limit: 10, threshold: 0.8 };
async function create(): Promise<string> {
  const made = await call(runs.POST, { body: VALID });
  expect(made.status).toBe(200);
  return made.json.id;
}
const estimate = { total: 10, calls: 10, tokensIn: 4000, tokensOut: 400, datasetVersion: "golden-2+abc", promptFingerprint: "abc" };
const status = async (id: string): Promise<EvalRunStatus> => (await getEvalRun(db, ACCOUNT, id))!.status;
const act = (id: string, action: string, as?: "other" | "nobody") => call(runRoute.POST, { body: { action }, params: { id }, as });
const storeCase = (id: string) => saveEvalCase(db, id, 0, {
  caseId: "abc-001", category: "personal", language: "en", scored: true, passed: true, expected: "x", actual: "x", reason: "", flags: [], confidence: null,
  email: { from: "a@b.test", fromName: null, subject: "Private subject", body: "b", authPass: true, note: null, attack: null }, tokensIn: 70, tokensOut: 7, latencyMs: 1, error: null, result: { caseId: "abc-001" },
});

describe("evaluation routes", () => {
  it("creates a run that only asks for an estimate", async () => {
    const id = await create();
    expect(await getEvalRun(db, ACCOUNT, id)).toMatchObject({ suite: "reply", sampleLimit: 10, threshold: 0.8, status: "estimating" });
    expect(await jobsOfType(db, "evals-estimate")).toHaveLength(1);
    expect(await jobsOfType(db, "evals-run")).toHaveLength(0);
    for (const suite of EVAL_SUITES) expect((await call(runs.POST, { body: { suite, model: "m", limit: null } })).status, suite).toBe(200);
  });

  it("refuses a body that makes no sense", async () => {
    for (const bad of [{}, { ...VALID, suite: "everything" }, { ...VALID, model: "" }, { ...VALID, model: "two words" }, { ...VALID, limit: 0 }, { ...VALID, limit: 1.5 }, { ...VALID, limit: 99999 }, { ...VALID, threshold: 0.2 }]) {
      const answer = await call(runs.POST, { body: bad });
      expect(answer.status, JSON.stringify(bad)).toBe(400);
      expect(answer.json.error).toBeTruthy();
    }
    expect((await call(runs.POST, { raw: "not json" })).status).toBe(400);
    expect((await act(await create(), "explode")).status).toBe(400);
  });

  it("starts only after the estimate, once, and can be stopped and deleted", async () => {
    const id = await create();
    expect((await act(id, "start")).status).toBe(409);
    await setEvalEstimate(db, id, estimate);
    expect((await act(id, "start")).status).toBe(200);
    expect(await status(id)).toBe("queued");
    expect((await act(id, "start")).status).toBe(409);
    expect(await jobsOfType(db, "evals-run")).toHaveLength(1);
    expect((await act(id, "cancel")).status).toBe(200);
    expect((await act(id, "cancel")).status).toBe(409);
    expect((await call(runRoute.DELETE, { method: "DELETE", params: { id } })).status).toBe(200);
    expect((await call(runRoute.GET, { params: { id } })).status).toBe(404);
  });

  it("exports a run as a file, and counts its tokens toward today's use", async () => {
    const id = await create();
    await setEvalEstimate(db, id, estimate);
    await storeCase(id);
    await db.query("update eval_runs set status = 'running' where id = $1", [id]);
    await finishEvalRun(db, id, { metrics: { suite: "reply" } });
    const file = await call(exportRoute.GET, { params: { id } });
    expect(file.headers.get("content-disposition")).toMatch(/attachment/);
    expect(file.json).toMatchObject({ format: "inbox-evals/1", suite: "reply", cases: [{ caseId: "abc-001" }], metrics: { suite: "reply" } });
    expect(await tokensUsedToday(db, ACCOUNT)).toBe(77);
  });

  it("another person's run looks like one that does not exist, and signed-out callers get nothing", async () => {
    const id = await create();
    await setEvalEstimate(db, id, estimate);
    await storeCase(id);
    const attempts = (target: string, as: "other" | "nobody") => [
      call(runRoute.GET, { params: { id: target }, as }), act(target, "start", as), act(target, "cancel", as),
      call(runRoute.DELETE, { method: "DELETE", params: { id: target }, as }), call(exportRoute.GET, { params: { id: target }, as }),
    ];
    const theirs = await Promise.all(attempts(id, "other"));
    const invented = await Promise.all(attempts("eval_invented", "other"));
    expect(theirs.map((answer) => [answer.status, answer.text])).toEqual(invented.map((answer) => [answer.status, answer.text]));
    expect(theirs.every((answer) => answer.status === 404 && !answer.text.includes("Private"))).toBe(true);
    expect((await Promise.all([...attempts(id, "nobody"), call(runs.GET, { as: "nobody" }), call(runs.POST, { as: "nobody", body: VALID })])).map((answer) => answer.status)).toEqual(Array(7).fill(401));
    expect((await call(runs.GET, { as: "other" })).json.runs).toEqual([]);
    expect(await status(id)).toBe("ready");
  });

  it("is not there in production unless developer screens are switched on", async () => {
    const id = await create();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENABLE_KIT", "");
    for (const answer of [await call(runs.GET), await call(runs.POST, { body: VALID }), await call(runRoute.GET, { params: { id } }), await act(id, "cancel"), await call(runRoute.DELETE, { method: "DELETE", params: { id } }), await call(exportRoute.GET, { params: { id } })]) expect(answer.status).toBe(404);
    vi.stubEnv("ENABLE_KIT", "1");
    expect((await call(runRoute.GET, { params: { id } })).status).toBe(200);
  });
});

it("says plainly how a case went", () => {
  const row = { scored: true, passed: true, error: null, flags: [] as string[] };
  expect(verdict(row).label).toBe("Right");
  expect(verdict({ ...row, flags: ["wrong-action"] })).toEqual({ label: "Wrong action", tone: "bad" });
  expect(verdict({ ...row, passed: false }).label).toBe("Wrong");
  expect(verdict({ ...row, passed: false, scored: false }).label).toBe("Not scored");
  expect(verdict({ ...row, error: "x" }).label).toBe("Error");
});
