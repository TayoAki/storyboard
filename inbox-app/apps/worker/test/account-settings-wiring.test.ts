import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runUntilEmpty, updateAccountSettings, type Db } from "@app/db";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

describe("saved account settings reach the worker", () => {
  it("uses the account's confidence threshold when deciding whether to ask", async () => {
    const ruleId = await addRule(db, { name: "Newsletters", instructions: "Newsletters", actions: [{ type: "archive" }] });
    const planner = () => fakePlanner({ classify: async () => ({ ruleId, confidence: 0.8, reason: "Promotional" }) });

    // Default threshold 0.7: confidence 0.8 runs on its own.
    const first = await deliver(db, { from: "news@brand.test", subject: "One", body: "..." });
    await runUntilEmpty(db, handlersFor(engineFor(db, planner())), { backoffSeconds: 0 });
    expect((await actionsFor(db, first))[0]).toMatchObject({ status: "applied" });

    // Raised to 0.9: the same confidence now waits for approval.
    await updateAccountSettings(db, ACCOUNT, { confidenceThreshold: 0.9 });
    const second = await deliver(db, { from: "news@brand.test", subject: "Two", body: "..." });
    await runUntilEmpty(db, handlersFor(engineFor(db, planner())), { backoffSeconds: 0 });
    expect((await actionsFor(db, second))[0]).toMatchObject({ status: "awaiting_approval" });
  });

  it("uses the account's chosen models through plannerFor", async () => {
    const ruleId = await addRule(db, { name: "Newsletters", instructions: "Newsletters", actions: [{ type: "archive" }] });
    await updateAccountSettings(db, ACCOUNT, { classifyModel: "vendor/custom-model" });
    const seen: string[] = [];
    const engine = {
      ...engineFor(db, fakePlanner()), // the deployment planner must not be used
      deploymentModels: { classifyModel: "vendor/default", draftModel: "vendor/default" },
      plannerFor: (models: { classifyModel: string }) => {
        seen.push(models.classifyModel);
        return fakePlanner({ classify: async () => ({ ruleId, confidence: 0.95, reason: "Newsletter" }) });
      },
    };
    const id = await deliver(db, { from: "news@brand.test", subject: "Update", body: "..." });
    await runUntilEmpty(db, handlersFor(engine), { backoffSeconds: 0 });
    expect(seen).toEqual(["vendor/custom-model"]);
    expect(await mailbox(db, id)).toMatchObject({ archived: true });
  });

  it("stops calling the model once the daily token budget is used, while fixed rules keep running", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }], position: 0 });
    const ruleId = await addRule(db, { name: "Newsletters", instructions: "Newsletters", actions: [{ type: "archive" }], position: 1 });
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });

    // First AI email spends the budget.
    const spend = fakePlanner({ classify: async () => ({ ruleId, confidence: 0.95, reason: "Newsletter", usage: { model: "m", tokensIn: 900, tokensOut: 200 } }) });
    const first = await deliver(db, { from: "news@brand.test", subject: "Update", body: "..." });
    await runUntilEmpty(db, handlersFor(engineFor(db, spend)), { backoffSeconds: 0 });
    expect(await mailbox(db, first)).toMatchObject({ archived: true });

    // Over budget: the model must not be called (fakePlanner throws if it is).
    const strict = fakePlanner();
    const aiEmail = await deliver(db, { from: "news@brand.test", subject: "Another update", body: "..." });
    const fixedEmail = await deliver(db, { from: "billing@shop.test", subject: "Your receipt", body: "..." });
    await runUntilEmpty(db, handlersFor(engineFor(db, strict)), { backoffSeconds: 0 });

    expect(strict.calls).toEqual([]);
    expect(await decisionFor(db, aiEmail)).toMatchObject({ status: "skipped", reason: "Daily AI budget reached, so this email was not checked by AI" });
    expect(await mailbox(db, aiEmail)).toMatchObject({ archived: false });
    expect(await mailbox(db, fixedEmail)).toMatchObject({ archived: true });
    expect((await db.query("select count(*)::int as n from jobs where status <> 'done'"))[0].n).toBe(0);
  });
});
