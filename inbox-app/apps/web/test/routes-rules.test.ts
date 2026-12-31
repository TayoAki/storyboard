import { getRule, listRules, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE as remove, GET as read, PATCH as toggle, PUT as replace } from "@/app/api/rules/[id]/route";
import { POST as reorder } from "@/app/api/rules/reorder/route";
import { GET as list, POST as create } from "@/app/api/rules/route";
import { ACCOUNT, OTHER, VALID_RULE, addRule, call, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const names = async (accountId = ACCOUNT) => (await listRules(db, accountId)).map((rule) => rule.name);

describe("POST /api/rules", () => {
  it("names the field for each problem and stores nothing", async () => {
    const cases: [unknown, string][] = [
      [{ ...VALID_RULE, name: " " }, "name"],
      [{ ...VALID_RULE, actions: [] }, "actions"],
      [{ ...VALID_RULE, conditions: {} }, "conditions"],
      [{ ...VALID_RULE, actions: [{ type: "forward", params: { to: "not-an-address" } }] }, "actions.0.params.to"],
    ];
    for (const [body, path] of cases) {
      const result = await call(create, { body });
      expect(result.status).toBe(400);
      expect(result.json.error).toBeTruthy();
      expect(result.json.issues.map((issue: { path: string }) => issue.path)).toContain(path);
    }
    expect((await call(create, { raw: "{" })).status).toBe(400);
    expect(await names()).toEqual([]);
  });

  it("creates the rule at the bottom of the account's list", async () => {
    await addRule(db, ACCOUNT, "First");
    const result = await call(create, { body: VALID_RULE });
    expect(result.status).toBe(200);
    expect(result.json.id).toMatch(/^rule_/);
    expect(await names()).toEqual(["First", "Receipts"]);
    expect(await names(OTHER)).toEqual([]);
    expect((await call(list)).json.rules.map((rule: { name: string }) => rule.name)).toEqual(["First", "Receipts"]);
  });

  it("refuses a second rule with the same name, but not another account's name", async () => {
    await addRule(db, OTHER, "Receipts");
    expect((await call(create, { body: VALID_RULE })).status).toBe(200);
    const again = await call(create, { body: VALID_RULE });
    expect(again.status).toBe(409);
    expect(again.json.error).toMatch(/already exists/);
  });
});

describe("PUT /api/rules/[id]", () => {
  it("refuses an invalid rule and leaves the stored one as it was", async () => {
    const id = await addRule(db, ACCOUNT, "Receipts");
    const result = await call(replace, { method: "PUT", params: { id }, body: { ...VALID_RULE, actions: [] } });
    expect(result.status).toBe(400);
    expect(result.json.issues[0].path).toBe("actions");
    expect((await getRule(db, ACCOUNT, id))?.actions).toEqual([{ type: "archive" }]);
  });

  it("answers not found for another account's rule and for a missing one", async () => {
    const theirs = await addRule(db, OTHER, "Theirs");
    for (const id of [theirs, "rule_missing"]) {
      const result = await call(replace, { method: "PUT", params: { id }, body: VALID_RULE });
      expect(result.status).toBe(404);
      expect((await call(read, { params: { id } })).status).toBe(404);
      expect((await call(toggle, { method: "PATCH", params: { id }, body: { enabled: false } })).status).toBe(404);
      expect((await call(remove, { method: "DELETE", params: { id } })).status).toBe(404);
    }
    expect(await getRule(db, OTHER, theirs)).toMatchObject({ name: "Theirs", enabled: true });
  });

  it("changes the rule in place: same id, same position, every field replaced", async () => {
    await addRule(db, ACCOUNT, "First");
    const id = await addRule(db, ACCOUNT, "Middle");
    await addRule(db, ACCOUNT, "Last");
    const result = await call(replace, { method: "PUT", params: { id }, body: { ...VALID_RULE, name: "Invoices", trustLevel: "suggest", enabled: false } });
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ ok: true, id });
    expect(await names()).toEqual(["First", "Invoices", "Last"]);
    expect(await getRule(db, ACCOUNT, id)).toMatchObject({ id, name: "Invoices", enabled: false, trustLevel: "suggest", conditions: { subject: "receipt, invoice" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
  });

  it("refuses a name another rule of the account already has", async () => {
    await addRule(db, ACCOUNT, "Receipts");
    const id = await addRule(db, ACCOUNT, "Other");
    const result = await call(replace, { method: "PUT", params: { id }, body: VALID_RULE });
    expect(result.status).toBe(409);
    expect(await names()).toEqual(["Receipts", "Other"]);
  });

  it("turns a rule off and on, and refuses anything else", async () => {
    const id = await addRule(db, ACCOUNT, "Receipts");
    expect((await call(toggle, { method: "PATCH", params: { id }, body: { enabled: "no" } })).status).toBe(400);
    expect((await call(toggle, { method: "PATCH", params: { id }, body: { enabled: false } })).status).toBe(200);
    expect((await call(read, { params: { id } })).json.rule.enabled).toBe(false);
  });
});

describe("POST /api/rules/reorder", () => {
  it("refuses a body without a list of ids", async () => {
    for (const body of [{}, { ids: [] }, { ids: "a,b" }, { ids: [""] }]) expect((await call(reorder, { body })).status).toBe(400);
  });

  it("refuses a list that is not exactly the account's rules, including one naming another account's rule", async () => {
    const a = await addRule(db, ACCOUNT, "A");
    const b = await addRule(db, ACCOUNT, "B");
    const theirs = await addRule(db, OTHER, "Theirs");
    for (const ids of [[b], [b, a, theirs], [b, a, "rule_missing"], [b, b]]) {
      const result = await call(reorder, { body: { ids } });
      expect(result.status).toBe(409);
      expect(result.json.error).toMatch(/Reload/);
    }
    expect(await names()).toEqual(["A", "B"]);
    expect(await names(OTHER)).toEqual(["Theirs"]);
  });

  it("stores the new order", async () => {
    const a = await addRule(db, ACCOUNT, "A");
    const b = await addRule(db, ACCOUNT, "B");
    const c = await addRule(db, ACCOUNT, "C");
    expect((await call(reorder, { body: { ids: [c, a, b] } })).json).toEqual({ ok: true });
    expect(await names()).toEqual(["C", "A", "B"]);
  });
});
