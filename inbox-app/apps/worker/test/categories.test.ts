import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  assignByUser, cancelCategoryRun, categoryHistory, categoryOverview, createCategory, createCategoryRun, createLabRun, decideSuggestions, deleteCategory, ensureCategories, findCategory,
  getCategoryRun, listCategories, listCategorySuggestions, listRules, mergeCategories, releaseSenders, requestUndo, runUntilEmpty, senderCategoryName, setAutoCategorise,
  updateAccountSettings, updateCategory, type Db,
} from "@app/db";
import { setCategoryModel, type CategoryModel } from "../src/features/categories";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
afterAll(async () => { setCategoryModel(null); await db.close(); });
beforeEach(async () => { await reset(db); await ensureCategories(db, ACCOUNT); setCategoryModel(async () => { throw new Error("the model should not be called"); }); });

const drain = (planner = fakePlanner()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });
const mail = (from: string, subject = "Hello") => deliver(db, { from, subject, body: "Text" });
const sender = async (email: string) => (await db.query<{ id: string }>("select id from senders where email = $1", [email]))[0]!.id;
const category = async (name: string) => (await findCategory(db, ACCOUNT, name))!.id;
const nameOf = (email: string) => senderCategoryName(db, ACCOUNT, email);
/** Answers by address: [category name or null, confidence]. */
const answers = (map: Record<string, [string | null, number]>, seen: string[][] = []): CategoryModel => async ({ categories, senders }) => {
  seen.push(senders.map((s) => s.email));
  return {
    usage: { model: "stub", tokensIn: 100, tokensOut: 20 },
    answers: senders.map((s) => {
      const [name, confidence] = map[s.email] ?? [null, 0.9];
      return { senderId: s.senderId, categoryId: categories.find((c) => c.name === name)?.id ?? null, categoryName: name, confidence, reason: "Because" };
    }),
  };
};

describe("rules and categories", () => {
  it("matches a rule by the sender's category, in the pipeline and in a dry run", async () => {
    await mail("ann@shop.test");
    await drain();
    await assignByUser(db, ACCOUNT, [await sender("ann@shop.test")], await category("Suppliers"));
    const ruleId = await addRule(db, { name: "From suppliers", conditions: { category: "team, suppliers" }, actions: [{ type: "archive" }] });
    const yes = await mail("ann@shop.test");
    const no = await mail("bob@else.test");
    await drain();
    expect(await decisionFor(db, yes)).toMatchObject({ rule_id: ruleId, status: "applied" });
    expect((await mailbox(db, yes))!.archived).toBe(true);
    expect(await decisionFor(db, no)).toMatchObject({ status: "no_match" });

    const run = (await createLabRun(db, ACCOUNT, { kind: "recent", limit: 10 })) as { id: string };
    await drain();
    const results = await db.query("select message_id, matched from lab_results where run_id = $1", [run.id]);
    expect(Object.fromEntries(results.map((r) => [r.message_id, r.matched]))).toMatchObject({ [yes]: true, [no]: false });
  });

  it("sets the category from a rule, once, and puts the old one back on undo", async () => {
    await addRule(db, { name: "Invoices", conditions: { subject: "invoice" }, actions: [{ type: "set_category", params: { category: "suppliers" } }] });
    const id = await mail("bill@paper.test", "Invoice 12");
    await drain();
    const [action] = await actionsFor(db, id);
    expect(action).toMatchObject({ status: "applied", inverse: { op: "feature" } });
    expect(await nameOf("bill@paper.test")).toBe("Suppliers");

    // The worker stopped before it could write down that the action was done.
    await db.query("update actions_log set status = 'pending', inverse = null where id = $1", [action.id]);
    await db.query("insert into jobs (type, key, payload) values ('execute-action', 'again', $1)", [JSON.stringify({ actionId: action.id })]);
    await drain();
    expect((await categoryHistory(db, ACCOUNT, { about: "senders" })).total).toBe(1);

    expect(await requestUndo(db, action.id)).toBe(true);
    await drain();
    expect(await nameOf("bill@paper.test")).toBeNull();
    expect((await actionsFor(db, id))[0].status).toBe("undone");
  });

  it("does not undo over a later choice of the user", async () => {
    await addRule(db, { name: "Invoices", conditions: { subject: "invoice" }, actions: [{ type: "set_category", params: { category: "Suppliers" } }] });
    const id = await mail("bill@paper.test", "Invoice 12");
    await drain();
    await assignByUser(db, ACCOUNT, [await sender("bill@paper.test")], await category("Money"));
    await requestUndo(db, (await actionsFor(db, id))[0].id);
    await drain();
    expect(await nameOf("bill@paper.test")).toBe("Money");
  });

  it("fails with a clear reason when the category does not exist", async () => {
    await addRule(db, { name: "Typo", conditions: { subject: "invoice" }, actions: [{ type: "set_category", params: { category: "Suplliers" } }] });
    const id = await mail("bill@paper.test", "Invoice 12");
    await drain();
    expect((await actionsFor(db, id))[0]).toMatchObject({ status: "failed", error: expect.stringContaining("no category called “Suplliers”") });
  });
});

describe("who may change what", () => {
  it("user beats rule beats AI, and 'no category' is a choice too", async () => {
    await addRule(db, { name: "Invoices", conditions: { subject: "invoice" }, actions: [{ type: "set_category", params: { category: "Suppliers" } }] });
    for (const from of ["a@one.test", "b@two.test", "c@three.test", "d@four.test"]) await mail(from);
    await drain();
    await assignByUser(db, ACCOUNT, [await sender("a@one.test")], await category("Team"));
    await assignByUser(db, ACCOUNT, [await sender("b@two.test")], null);
    setCategoryModel(answers({ "c@three.test": ["Money", 0.95], "d@four.test": ["Money", 0.95] }));
    const run = await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    expect(run.total).toBe(2);
    await drain();
    expect(await nameOf("c@three.test")).toBe("Money");

    const kept = [await mail("a@one.test", "Invoice"), await mail("b@two.test", "Invoice")];
    await mail("c@three.test", "Invoice");
    await drain();
    expect([await nameOf("a@one.test"), await nameOf("b@two.test"), await nameOf("c@three.test")]).toEqual(["Team", null, "Suppliers"]);
    // Nothing was changed, so there is nothing to undo; the reason is on record.
    expect((await actionsFor(db, kept[0]!))[0]).toMatchObject({ status: "applied", inverse: null, result: { note: "You put this sender in “Team” yourself" } });

    await expect(createCategoryRun(db, ACCOUNT, { scope: "selected", senderIds: [await sender("a@one.test"), await sender("c@three.test")] })).rejects.toThrow("already sorted");
    await releaseSenders(db, ACCOUNT, [await sender("a@one.test")]);
    expect((await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" })).total).toBe(1);
  });

  it("keeps a choice the user made while the model was thinking", async () => {
    await mail("a@one.test");
    await drain();
    const id = await sender("a@one.test");
    setCategoryModel(async (input, model) => {
      await assignByUser(db, ACCOUNT, [id], await category("Personal"));
      return answers({ "a@one.test": ["Money", 0.99] })(input, model);
    });
    const run = await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    await drain();
    expect(await nameOf("a@one.test")).toBe("Personal");
    expect((await getCategoryRun(db, ACCOUNT, run.id))!.run.counts).toMatchObject({ kept: 1, assigned: 0 });
  });
});

describe("changing the list", () => {
  it("carries a new name into rules and waiting actions", async () => {
    await mail("ann@shop.test");
    await drain();
    await assignByUser(db, ACCOUNT, [await sender("ann@shop.test")], await category("Suppliers"));
    await addRule(db, { name: "A", conditions: { category: "Team, suppliers", notSubject: "x" }, actions: [{ type: "star" }] });
    await addRule(db, { name: "B", trustLevel: "suggest", conditions: { subject: "invoice" }, actions: [{ type: "set_category", params: { category: "Suppliers" } }] });
    await addRule(db, { name: "C", conditions: { subject: "suppliers" }, actions: [{ type: "archive" }] });
    const waiting = await mail("new@shop.test", "Invoice");
    await drain();
    const done = await updateCategory(db, ACCOUNT, await category("Suppliers"), { name: "Vendors" });
    expect(done.rulesUpdated).toBe(2);
    const rules = await listRules(db, ACCOUNT);
    expect(rules.map((rule) => rule.conditions)).toEqual([{ category: "Team, Vendors", notSubject: "x" }, { subject: "invoice" }, { subject: "suppliers" }]);
    expect(rules[1]!.actions[0]!.params).toEqual({ category: "Vendors" });
    expect((await actionsFor(db, waiting))[0].params).toEqual({ category: "Vendors" });
    const id = await mail("ann@shop.test");
    await drain();
    expect(await decisionFor(db, id)).toMatchObject({ rule_name: "A" });
  });

  it("merges senders, suggestions and rules, and keeps who chose what", async () => {
    for (const from of ["a@one.test", "b@two.test"]) await mail(from);
    await drain();
    const [team, personal] = [await category("Team"), await category("Personal")];
    await assignByUser(db, ACCOUNT, [await sender("a@one.test")], team);
    setCategoryModel(answers({ "b@two.test": ["Team", 0.5] }));
    await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    await drain();
    await addRule(db, { name: "Both", conditions: { category: "Team, Personal" }, actions: [{ type: "star" }] });
    const merged = await mergeCategories(db, ACCOUNT, team, personal);
    expect(merged).toMatchObject({ senders: 1, rulesUpdated: 1 });
    expect(await nameOf("a@one.test")).toBe("Personal");
    expect((await listRules(db, ACCOUNT))[0]!.conditions.category).toBe("Personal");
    expect(await listCategorySuggestions(db, ACCOUNT)).toMatchObject([{ email: "b@two.test", categoryName: "Personal" }]);
    expect(await findCategory(db, ACCOUNT, "Team")).toBeNull();
  });

  it("refuses to delete a category a rule needs, and does not bring deleted ones back", async () => {
    await addRule(db, { name: "Needs it", conditions: { category: "Team", from: "@one.test" }, actions: [{ type: "archive" }] });
    await expect(deleteCategory(db, ACCOUNT, await category("Team"))).rejects.toThrow("“Needs it”");
    for (const { id, name } of await listCategories(db, ACCOUNT)) if (name !== "Team") await deleteCategory(db, ACCOUNT, id);
    await ensureCategories(db, ACCOUNT);
    expect((await listCategories(db, ACCOUNT)).map((c) => c.name)).toEqual(["Team"]);
    await expect(createCategory(db, ACCOUNT, { name: "team" })).rejects.toThrow("already have");
  });
});

describe("sorting with AI", () => {
  async function senders(count: number) {
    for (let n = 0; n < count; n++) await mail(`p${n}@site${n}.test`, `Subject ${n}`);
    await drain();
  }

  it("asks about several senders at once and only suggests what it is unsure about", async () => {
    await senders(12);
    const seen: string[][] = [];
    setCategoryModel(answers({ "p0@site0.test": ["Customers", 0.9], "p1@site1.test": ["Customers", 0.6], "p2@site2.test": ["Customers", 0.2] }, seen));
    const { id } = await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    await expect(createCategoryRun(db, ACCOUNT, { scope: "uncategorised" })).rejects.toThrow("already being sorted");
    await drain();
    expect(seen.map((batch) => batch.length)).toEqual([10, 2]);
    const { run } = (await getCategoryRun(db, ACCOUNT, id))!;
    expect(run).toMatchObject({ status: "done", total: 12, tokensIn: 200, counts: { assigned: 1, suggested: 1, none: 10, pending: 0 } });
    expect(await nameOf("p1@site1.test")).toBeNull();

    const [suggestion] = await listCategorySuggestions(db, ACCOUNT);
    await decideSuggestions(db, ACCOUNT, [suggestion!.id], true);
    expect((await db.query("select source from sender_category_assignments where sender_id = $1", [suggestion!.senderId]))[0].source).toBe("user");
    expect((await categoryOverview(db, ACCOUNT)).categories.find((c) => c.name === "Customers")).toMatchObject({ senders: 2, recent: 2 });
  });

  it("does not propose again what the user dismissed", async () => {
    await senders(1);
    setCategoryModel(answers({ "p0@site0.test": ["Money", 0.6] }));
    await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    await drain();
    await decideSuggestions(db, ACCOUNT, (await listCategorySuggestions(db, ACCOUNT)).map((s) => s.id), false);
    await createCategoryRun(db, ACCOUNT, { scope: "selected", senderIds: [await sender("p0@site0.test")] });
    await drain();
    expect(await listCategorySuggestions(db, ACCOUNT)).toEqual([]);
  });

  it("stops when the daily budget is used, counting its own tokens", async () => {
    await senders(25);
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    setCategoryModel(async (input, model) => ({ ...(await answers({})(input, model)), usage: { model: "stub", tokensIn: 600, tokensOut: 0 } }));
    const { id } = await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    await drain();
    expect((await getCategoryRun(db, ACCOUNT, id))!.run).toMatchObject({ status: "budget", counts: { none: 20, pending: 5 } });
  });

  it("stops when cancelled, and throws away the answer that was on its way", async () => {
    await senders(12);
    let calls = 0;
    const run = await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    setCategoryModel(async (input, model) => {
      if (++calls === 1) expect(await cancelCategoryRun(db, ACCOUNT, run.id)).toBe(true);
      return answers(Object.fromEntries(input.senders.map((s) => [s.email, ["Money", 0.99]])))(input, model);
    });
    await drain();
    expect(calls).toBe(1);
    expect((await getCategoryRun(db, ACCOUNT, run.id))!.run).toMatchObject({ status: "cancelled", tokensIn: 100, counts: { assigned: 0, pending: 12 } });
  });

  it("marks a batch failed after two unusable answers and goes on; an unreachable model fails the run", async () => {
    await senders(12);
    let calls = 0;
    setCategoryModel(async (input, model) => {
      if (++calls <= 2) throw new Error("Model did not return JSON");
      return answers({})(input, model);
    });
    const first = await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    await drain();
    expect((await getCategoryRun(db, ACCOUNT, first.id))!.run).toMatchObject({ status: "done", counts: { failed: 10, none: 2 } });

    setCategoryModel(async () => { throw new Error("Model request failed (503): busy"); });
    const second = await createCategoryRun(db, ACCOUNT, { scope: "uncategorised" });
    expect(second.total).toBe(10);
    await drain();
    expect((await getCategoryRun(db, ACCOUNT, second.id))!.run).toMatchObject({ status: "failed", error: expect.stringContaining("503") });
  });

  it("sorts new senders by itself only once that is turned on, and only the new ones", async () => {
    await mail("old@before.test");
    await drain();
    expect(await db.query("select 1 from jobs where type = 'categories-new-senders'")).toHaveLength(0);
    await setAutoCategorise(db, ACCOUNT, true);
    const seen: string[][] = [];
    setCategoryModel(answers({ "x@new.test": ["Customers", 0.9] }, seen));
    await mail("x@new.test");
    await mail("y@new.test");
    await drain();
    expect(seen).toEqual([]); // not yet: they are collected for a few minutes
    await db.query("update jobs set run_at = now() where type = 'categories-new-senders'");
    await drain();
    expect(seen.map((batch) => batch.sort())).toEqual([["x@new.test", "y@new.test"]]);
    expect(await nameOf("x@new.test")).toBe("Customers");
  });
});
