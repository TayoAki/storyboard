import {
  createDigest, DEFAULT_DIGEST_SETTINGS, ensureCategories, findCategory, getDigestDefinition, mergeCategories, setColdFilter, coldRuleId, updateCategory, updateDigest,
  asRuleActor, addPattern, blockRuleId, createRuleSet, deleteAccountData, deleteRule, duplicateRule, getRule, getRuleVersion, listDeletedRules, listRulePatterns, listRules,
  listRuleSets, listRuleVersions, migrate, reorderRules, restoreDeletedRule, restoreRuleVersion, setRuleEnabled, updateRule, upsertRule, type Db, type RuleInput,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT, addRule, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const dana = { kind: "person", label: "Dana" } as const;
const changes = async (id: string) => (await listRuleVersions(db, ACCOUNT, id)).map((entry) => entry.change).reverse();
const names = async () => (await listRules(db, ACCOUNT)).map((rule) => rule.name);
const body = async (id: string): Promise<RuleInput> => {
  const { id: _id, position: _position, ...rest } = (await getRule(db, ACCOUNT, id))!;
  return rest;
};

describe("rule history", () => {
  it("records each kind of change once, in order, with who made it", async () => {
    const you = asRuleActor(db, dana);
    const id = await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "star" }] });
    await updateRule(you, ACCOUNT, id, { ...(await body(id)), name: "Bills" });
    await updateRule(you, ACCOUNT, id, await body(id)); // saved again without a change
    await setRuleEnabled(asRuleActor(db, { kind: "api", label: "Zapier" }), ACCOUNT, id, false);
    await setRuleEnabled(asRuleActor(db, { kind: "assistant", label: "Dana" }), ACCOUNT, id, true);
    await deleteRule(you, ACCOUNT, id);

    const versions = (await listRuleVersions(db, ACCOUNT, id)).reverse();
    expect(versions.map((entry) => [entry.version, entry.change, entry.actor])).toEqual([
      [1, "created", null], [2, "edited", dana], [3, "turned_off", { kind: "api", label: "Zapier" }], [4, "turned_on", { kind: "assistant", label: "Dana" }], [5, "deleted", dana],
    ]);
    expect(versions[0]!.rule).toMatchObject({ id, name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "star" }] });
    expect(versions[4]!.rule).toMatchObject({ name: "Bills", enabled: true });
    expect(await listRuleVersions(db, "acct_other", id)).toEqual([]);
    expect((await getRuleVersion(db, ACCOUNT, id, 3))).toMatchObject({ version: { version: 3 }, previous: { version: 2 }, latest: 5 });
    expect(await getRuleVersion(db, ACCOUNT, id, 9)).toBeNull();
  });

  it("does not leak the name of one change into the next on the same connection", async () => {
    const id = await addRule(db, { name: "A" });
    for (let i = 0; i < 12; i++) await setRuleEnabled(i % 2 ? db : asRuleActor(db, dana), ACCOUNT, id, i % 2 === 1);
    const actors = (await listRuleVersions(db, ACCOUNT, id)).reverse().slice(1).map((entry) => entry.actor?.label ?? null);
    expect(actors).toEqual(Array.from({ length: 12 }, (_, i) => (i % 2 ? null : "Dana")));
  });

  it("is part of the change: when the change fails or is rolled back, so is its history", async () => {
    const id = await addRule(db, { name: "A" });
    await addRule(db, { name: "B" });
    await expect(updateRule(asRuleActor(db, dana), ACCOUNT, id, { ...(await body(id)), name: "B" })).rejects.toMatchObject({ code: "23505" });
    await expect(db.tx(async (tx) => {
      await setRuleEnabled(tx, ACCOUNT, id, false);
      throw new Error("stop");
    })).rejects.toThrow("stop");
    expect(await changes(id)).toEqual(["created"]);
  });

  it("records a move for the rules whose place changed, and none for rules pushed along by a copy", async () => {
    const [a, b, c] = [await addRule(db, { name: "A" }), await addRule(db, { name: "B" }), await addRule(db, { name: "C" })];
    await reorderRules(asRuleActor(db, dana), ACCOUNT, [b!, a!, c!]);
    expect((await listRuleVersions(db, ACCOUNT, a!))[0]).toMatchObject({ change: "moved", place: 2, previousPlace: 1, actor: dana });
    expect((await listRuleVersions(db, ACCOUNT, b!))[0]).toMatchObject({ change: "moved", place: 1, previousPlace: 2 });
    expect(await changes(c!)).toEqual(["created"]);

    const copy = await duplicateRule(db, ACCOUNT, b!);
    expect(await names()).toEqual(["B", "B (copy)", "A", "C"]);
    expect((await listRuleVersions(db, ACCOUNT, copy!.id)).map((entry) => [entry.change, entry.place])).toEqual([["created", 2]]);
    expect(await changes(a!)).toEqual(["created", "moved"]);
    expect(await changes(c!)).toEqual(["created"]);
  });

  it("restores an earlier version in place, and says when there is nothing to do", async () => {
    await addRule(db, { name: "First" });
    const id = await addRule(db, { name: "Receipts", conditions: { subject: "receipt", notFrom: "@a.test" }, actions: [{ type: "archive", delayMinutes: 60, cancelIf: ["read"] }], continueMatching: true });
    const original = await body(id);
    const you = asRuleActor(db, dana);
    await updateRule(you, ACCOUNT, id, { ...original, name: "Other", conditions: { from: "@x.test" }, actions: [{ type: "star" }], continueMatching: false, enabled: false });
    expect(await restoreRuleVersion(you, ACCOUNT, id, 1)).toBe("restored");
    expect(await body(id)).toEqual(original);
    expect((await listRuleVersions(db, ACCOUNT, id))[0]).toMatchObject({ version: 3, change: "restored", restoredVersion: 1, actor: dana });
    expect(await restoreRuleVersion(you, ACCOUNT, id, 1)).toBe("unchanged");
    expect(await restoreRuleVersion(you, ACCOUNT, id, 9)).toBe("missing");
    expect(await restoreRuleVersion(you, "acct_other", id, 1)).toBe("missing");
    expect(await names()).toEqual(["First", "Receipts"]);
  });

  it("brings a deleted rule back off, at its old place, with its patterns and its set", async () => {
    await addRule(db, { name: "A" });
    const id = await addRule(db, { name: "B", conditions: { subject: "x" } });
    await addRule(db, { name: "C" });
    await addPattern(db, ACCOUNT, { ruleId: id, field: "from", value: "a@b.test", exclude: true, source: "rejected" });
    const set = await createRuleSet(db, ACCOUNT, { name: "Holiday", enabled: true, schedule: null, ruleIds: [id] });
    await deleteRule(asRuleActor(db, dana), ACCOUNT, id);
    expect(await listDeletedRules(db, ACCOUNT)).toMatchObject([{ id, actor: dana, patterns: 1, rule: { name: "B" } }]);
    expect(await listDeletedRules(db, "acct_other")).toEqual([]);
    expect(await restoreRuleVersion(db, ACCOUNT, id, 1)).toBe("deleted");

    await addRule(db, { name: "b" }); // the name was taken in the meantime
    expect(await restoreDeletedRule(db, "acct_other", id)).toBe("missing");
    expect(await restoreDeletedRule(asRuleActor(db, dana), ACCOUNT, id)).toEqual({ id, name: "B (restored)" });
    expect(await names()).toEqual(["A", "B (restored)", "C", "b"]);
    expect(await getRule(db, ACCOUNT, id)).toMatchObject({ enabled: false, conditions: { subject: "x" } });
    expect(await listRulePatterns(db, ACCOUNT, id)).toMatchObject([{ value: "a@b.test", exclude: true, source: "rejected" }]);
    expect((await listRuleSets(db, ACCOUNT)).sets).toMatchObject([{ id: set, rules: [{ id }] }]);
    expect((await listRuleVersions(db, ACCOUNT, id))[0]).toMatchObject({ change: "restored", place: 2, actor: dana });
    expect(await listDeletedRules(db, ACCOUNT)).toEqual([]);
    expect(await restoreDeletedRule(db, ACCOUNT, id)).toBe("missing");
  });

  it("does not bring back the rules the app keeps itself", async () => {
    const id = blockRuleId(ACCOUNT);
    await addRule(db, { id, name: "Blocked", conditions: { from: "a@b.test" } });
    await deleteRule(db, ACCOUNT, id);
    expect(await listDeletedRules(db, ACCOUNT)).toMatchObject([{ id, managed: { href: "/senders" } }]);
    expect(await restoreDeletedRule(db, ACCOUNT, id)).toBe("managed");
    expect(await restoreRuleVersion(db, ACCOUNT, id, 1)).toBe("managed");
    await setColdFilter(db, ACCOUNT, { on: true });
    expect(await restoreRuleVersion(db, ACCOUNT, coldRuleId(ACCOUNT), 1)).toBe("managed");
  });

  it("says why a rule changed when a category it uses was renamed or merged", async () => {
    await ensureCategories(db, ACCOUNT);
    const id = await addRule(db, { name: "A", conditions: { category: "Suppliers" }, actions: [{ type: "set_category", params: { category: "Suppliers" } }] });
    const other = await addRule(db, { name: "B" });
    const you = asRuleActor(db, dana);
    const category = async (name: string) => (await findCategory(db, ACCOUNT, name))!.id;
    await updateCategory(you, ACCOUNT, await category("Suppliers"), { name: "Vendors" });
    await mergeCategories(you, ACCOUNT, await category("Vendors"), await category("Team"));
    expect((await listRuleVersions(db, ACCOUNT, id)).reverse().map((entry) => [entry.change, entry.actor, entry.reason, entry.rule.conditions.category])).toEqual([
      ["created", null, null, "Suppliers"], ["edited", dana, "Category “Suppliers” was renamed to “Vendors”", "Vendors"], ["edited", dana, "Category “Vendors” was merged into “Team”", "Team"],
    ]);
    expect(await changes(other)).toEqual(["created"]);
    await setRuleEnabled(you, ACCOUNT, other, false); // the reason does not stick
    expect((await listRuleVersions(db, ACCOUNT, other))[0]).toMatchObject({ change: "turned_off", reason: null });
  });

  it("records which rules a digest starts and stops listing, and only those", async () => {
    const [a, b] = [await addRule(db, { name: "A" }), await addRule(db, { name: "B" })];
    const you = asRuleActor(db, dana);
    const log = async (id: string) => (await listRuleVersions(db, ACCOUNT, id)).reverse().slice(1).map((entry) => [entry.change, entry.digest, entry.actor]);
    const all = await createDigest(you, ACCOUNT, { ...DEFAULT_DIGEST_SETTINGS, name: "Everything", ruleScope: "all", ruleIds: [] });
    if (!all.ok) throw new Error(all.reason);
    const made = await createDigest(you, ACCOUNT, { ...DEFAULT_DIGEST_SETTINGS, name: "Money", ruleScope: "chosen", ruleIds: [a!] });
    if (!made.ok) throw new Error(made.reason);
    expect(await log(a!)).toEqual([["digest_added", "Money", dana]]);
    // Saved again without touching the rules, then with the other rule instead.
    await updateDigest(you, ACCOUNT, made.digest.id, { ...made.digest, sendTime: "09:00" });
    await updateDigest(you, ACCOUNT, made.digest.id, { ...made.digest, ruleIds: [b!] });
    expect(await log(a!)).toEqual([["digest_added", "Money", dana], ["digest_removed", "Money", dana]]);
    expect(await log(b!)).toEqual([["digest_added", "Money", dana]]);
    // From every rule to chosen ones: the one left out is no longer listed.
    await updateDigest(you, ACCOUNT, all.digest.id, { ...all.digest, ruleScope: "chosen", ruleIds: [b!] });
    expect((await log(a!)).at(-1)).toEqual(["digest_removed", "Everything", dana]);
    expect(await log(b!)).toHaveLength(1);

    await deleteRule(you, ACCOUNT, b!);
    await restoreDeletedRule(you, ACCOUNT, b!);
    expect((await getDigestDefinition(db, ACCOUNT, made.digest.id))!.ruleIds).toEqual([b]);
  });

  it("leaves no history behind when the account's data is erased or the account is removed", async () => {
    await addRule(db, { name: "A", conditions: { from: "secret@a.test" } });
    await deleteAccountData(db, ACCOUNT);
    expect(await db.query("select 1 from rule_versions")).toEqual([]);
    // The next change is recorded as usual.
    const id = await addRule(db, { name: "B" });
    expect(await changes(id)).toEqual(["created"]);
    await db.query("delete from mail_accounts where id = $1", [ACCOUNT]);
    expect(await db.query("select 1 from rule_versions")).toEqual([]);
  });

  it("starts the history of rules made before it existed, once", async () => {
    const id = await addRule(db, { name: "Old", position: 4 });
    await db.query("delete from rule_versions");
    // The migration's last statement, against a rule with no history.
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(new URL("../../../packages/db/migrations/180_rule_versions.sql", import.meta.url), "utf8");
    await db.query(sql.slice(sql.lastIndexOf("insert into rule_versions")));
    await upsertRule(asRuleActor(db, dana), ACCOUNT, { ...(await body(id)), id, name: "New" });
    expect((await listRuleVersions(db, ACCOUNT, id)).map((entry) => [entry.version, entry.change, entry.rule.name, entry.place])).toEqual([[2, "edited", "New", 1], [1, "existing", "Old", 1]]);
    expect(await migrate(db)).toEqual([]);
  });
});
