import { describe, expect, it } from "vitest";
import { isTransientModelError, runPool } from "../src";

const items = (n: number) => Array.from({ length: n }, (_, index) => ({ id: `item-${index}` }));
const noSleep = async () => {};

describe("runPool", () => {
  it("returns results in item order whatever order the work finishes in", async () => {
    const finished: string[] = [];
    const { results, ran } = await runPool({
      items: items(6), concurrency: 3, onFailure: () => "failed",
      run: async (item) => {
        // Earlier items take longer, so they finish last.
        await new Promise((resolve) => setTimeout(resolve, 30 - Number(item.id.slice(5)) * 5));
        return item.id.toUpperCase();
      },
      onResult: (item) => void finished.push(item.id),
    });
    expect(results).toEqual(["ITEM-0", "ITEM-1", "ITEM-2", "ITEM-3", "ITEM-4", "ITEM-5"]);
    expect(ran).toBe(6);
    expect(finished).not.toEqual(items(6).map((item) => item.id));
  });

  it("never has more than `concurrency` items in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    await runPool({
      items: items(20), concurrency: 4, onFailure: () => null,
      run: async () => {
        peak = Math.max(peak, ++inFlight);
        await new Promise((resolve) => setTimeout(resolve, 2));
        inFlight--;
        return null;
      },
    });
    expect(peak).toBe(4);
  });

  it("retries a transient failure with a growing delay, then succeeds", async () => {
    const attempts: number[] = [];
    const delays: number[] = [];
    const { results } = await runPool({
      items: items(1), retries: 2, retryDelayMs: 100, sleep: async (ms) => void delays.push(ms), onFailure: () => "failed",
      run: async (_item, attempt) => {
        attempts.push(attempt);
        if (attempt < 2) throw new Error("Model request failed (429): slow down");
        return "ok";
      },
    });
    expect(results).toEqual(["ok"]);
    expect(attempts).toEqual([0, 1, 2]);
    expect(delays).toEqual([100, 200]);
  });

  it("records a failure and carries on: after the retries run out, and at once for an error that is not transient", async () => {
    const tried: Record<string, number> = {};
    const { results } = await runPool({
      items: items(3), concurrency: 1, retries: 2, sleep: noSleep, onFailure: (item, error) => `failed ${item.id}: ${(error as Error).message}`,
      run: async (item) => {
        tried[item.id] = (tried[item.id] ?? 0) + 1;
        if (item.id === "item-0") throw new Error("Model request failed (503): down");
        if (item.id === "item-1") throw new Error("Model request failed (401): bad key");
        return "ok";
      },
    });
    expect(results).toEqual(["failed item-0: Model request failed (503): down", "failed item-1: Model request failed (401): bad key", "ok"]);
    expect(tried).toEqual({ "item-0": 3, "item-1": 1, "item-2": 1 });
  });

  it("resumes: items with a known result are not run again", async () => {
    const run: string[] = [];
    const done = new Map([["item-0", "kept-0"], ["item-2", "kept-2"]]);
    const { results, ran, resumed } = await runPool({ items: items(4), done, onFailure: () => "failed", run: async (item) => (run.push(item.id), `new-${item.id.slice(5)}`) });
    expect(run.sort()).toEqual(["item-1", "item-3"]);
    expect(results).toEqual(["kept-0", "new-1", "kept-2", "new-3"]);
    expect({ ran, resumed }).toEqual({ ran: 2, resumed: 2 });
  });

  it("stops before the next item when asked, and leaves the rest undone", async () => {
    let finished = 0;
    const { results, stopped } = await runPool({
      items: items(5), concurrency: 1, onFailure: () => "failed", run: async (item) => item.id, onResult: () => void finished++, shouldStop: () => finished >= 2,
    });
    expect(stopped).toBe(true);
    expect(results).toEqual(["item-0", "item-1", undefined, undefined, undefined]);
  });

  it("knows which model errors are worth another try", () => {
    for (const message of ["Model request failed (429): rate limited", "Model request failed (502): bad gateway", "Model did not return JSON", "fetch failed", "read ECONNRESET"]) {
      expect(isTransientModelError(new Error(message))).toBe(true);
    }
    expect(isTransientModelError(Object.assign(new Error("invalid"), { name: "ZodError" }))).toBe(true);
    for (const message of ["Model request failed (401): no key", "Model request failed (400): bad request", "Cannot read properties of undefined"]) {
      expect(isTransientModelError(new Error(message))).toBe(false);
    }
  });
});
