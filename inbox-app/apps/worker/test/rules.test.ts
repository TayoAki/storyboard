import {
  acceptSuggestion, addPattern, dismissSuggestion, duplicateRule, getRule, listRulePatterns, listRules, normalizePatternValue, recentRuleDecisions,
  rejectAction, removePattern, reorderRules, requestUndo, ruleStats, runUntilEmpty, suggestionsFromHistory, suggestPatterns, updateRule, approveAction, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = (planner = fakePlanner()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });
/** A classifier that always picks the given rule. */
const picks = (ruleId: string, confidence = 0.95) => fakePlanner({ classify: async () => ({ ruleId, confidence, reason: "Looks like a newsletter" }) });

describe("editing, order and copies", () => {
  const names = async () => (await listRules(db, ACCOUNT)).map((rule) => rule.name);

  it("updates every field of a rule, keeps its place, and is scoped to the account", async () => {
    await addRule(db, { name: "First", conditions: { subject: "a" }, actions: [{ type: "archive" }] });
    const id = await addRule(db, { name: "Second", conditions: { subject: "b" }, actions: [{ type: "archive" }] });
    // What the web app's rule schema produces for this input; the schema itself is tested in apps/web/test/rule-schema.test.ts,
    // and the two together (PUT /api/rules/[id]) in apps/web/test/routes-rules.test.ts.
    const parsed = { rule: { name: "Renamed", enabled: false, kind: "standard" as const, instructions: "Bills", matchMode: "any" as const, trustLevel: "suggest" as const, conditions: { from: "@shop.test" }, actions: [{ type: "star" as const }], leadSource: null } };

    expect(await updateRule(db, "acct_other", id, parsed.rule)).toBe(false);
    expect(await getRule(db, "acct_other", id)).toBeNull();
    expect(await updateRule(db, ACCOUNT, id, parsed.rule)).toBe(true);
    expect(await getRule(db, ACCOUNT, id)).toMatchObject({
      name: "Renamed", enabled: false, instructions: "Bills", matchMode: "any", trustLevel: "suggest", conditions: { from: "@shop.test" }, actions: [{ type: "star" }], position: 1,
    });
    await expect(updateRule(db, ACCOUNT, id, { ...parsed.rule, name: "First" })).rejects.toMatchObject({ code: "23505" });
  });

  it("reorders rules, and the first matching rule then wins", async () => {
    const a = await addRule(db, { name: "A", conditions: { subject: "hello" }, actions: [{ type: "label", params: { label: "A" } }] });
    const b = await addRule(db, { name: "B", conditions: { subject: "hello" }, actions: [{ type: "label", params: { label: "B" } }] });
    const c = await addRule(db, { name: "C", conditions: { subject: "other" }, actions: [{ type: "star" }] });

    const first = await deliver(db, { from: "x@y.test", subject: "hello", body: "" });
    await drain();
    expect(await decisionFor(db, first)).toMatchObject({ rule_name: "A" });

    expect(await reorderRules(db, ACCOUNT, [b, c, a])).toBe(true);
    expect(await names()).toEqual(["B", "C", "A"]);
    const second = await deliver(db, { from: "x@y.test", subject: "hello", body: "" });
    await drain();
    expect(await decisionFor(db, second)).toMatchObject({ rule_name: "B" });
  });

  it("refuses an order that is not exactly the account's rules", async () => {
    const a = await addRule(db, { name: "A", conditions: { subject: "a" }, actions: [{ type: "star" }] });
    const b = await addRule(db, { name: "B", conditions: { subject: "b" }, actions: [{ type: "star" }] });
    for (const ids of [[a], [a, a], [a, b, "rule_missing"], [b, "rule_missing"]]) expect(await reorderRules(db, ACCOUNT, ids)).toBe(false);
    expect(await reorderRules(db, "acct_other", [b, a])).toBe(false);
    expect(await names()).toEqual(["A", "B"]);
  });

  it("copies a rule just below the original, switched off, with a free name and no patterns", async () => {
    const a = await addRule(db, { name: "A", trustLevel: "auto_all", conditions: { subject: "a" }, actions: [{ type: "forward", params: { to: "books@mycompany.com" } }] });
    await addRule(db, { name: "B", conditions: { subject: "b" }, actions: [{ type: "star" }] });
    await addPattern(db, ACCOUNT, { ruleId: a, field: "from", value: "x@y.test", exclude: false });

    const copy = await duplicateRule(db, ACCOUNT, a);
    const again = await duplicateRule(db, ACCOUNT, copy!.id);
    expect(await names()).toEqual(["A", "A (copy)", "A (copy 2)", "B"]);
    expect(await getRule(db, ACCOUNT, again!.id)).toMatchObject({ enabled: false, trustLevel: "auto_all", conditions: { subject: "a" }, actions: [{ type: "forward", params: { to: "books@mycompany.com" } }], position: 2 });
    expect(await listRulePatterns(db, ACCOUNT, copy!.id)).toEqual([]);
    expect(await duplicateRule(db, "acct_other", a)).toBeNull();
  });
});

describe("counts and recent emails", () => {
  it("counts matches, approvals and reversals per rule from real decisions", async () => {
    const receipts = await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
    const careful = await addRule(db, { name: "Careful", trustLevel: "suggest", conditions: { subject: "careful" }, actions: [{ type: "star" }] });
    await addRule(db, { name: "Quiet", conditions: { subject: "never" }, actions: [{ type: "star" }] });

    const undone = await deliver(db, { from: "a@shop.test", subject: "receipt 1", body: "" });
    await deliver(db, { from: "a@shop.test", subject: "receipt 2", body: "" });
    const approved = await deliver(db, { from: "b@x.test", subject: "careful 1", body: "" });
    const rejected = await deliver(db, { from: "b@x.test", subject: "careful 2", body: "" });
    const waiting = await deliver(db, { from: "b@x.test", subject: "careful 3", body: "" });
    await deliver(db, { from: "c@x.test", subject: "nothing", body: "" });
    await drain();
    await requestUndo(db, (await actionsFor(db, undone))[1].id);
    await approveAction(db, (await actionsFor(db, approved))[0].id);
    await rejectAction(db, (await actionsFor(db, rejected))[0].id);
    await drain();

    expect(await ruleStats(db, ACCOUNT, 7)).toEqual({
      [receipts]: { matches: 2, neededApproval: 0, undoneOrRejected: 1 },
      [careful]: { matches: 3, neededApproval: 3, undoneOrRejected: 1 },
    });
    // Old decisions fall out of the window.
    await db.query("update decisions set created_at = now() - interval '8 days' where message_id = $1", [waiting]);
    expect((await ruleStats(db, ACCOUNT, 7))[careful]).toEqual({ matches: 2, neededApproval: 2, undoneOrRejected: 1 });

    const recent = await recentRuleDecisions(db, ACCOUNT, receipts);
    expect(recent).toHaveLength(2);
    expect(recent.find((d) => d.subject === "receipt 1")).toMatchObject({
      fromEmail: "a@shop.test", source: "static", status: "applied",
      actions: [{ type: "label", status: "applied", label: "Receipts", to: null }, { type: "archive", status: "undone", label: null, to: null }],
    });
    expect(await recentRuleDecisions(db, "acct_other", receipts)).toEqual([]);
  });
});

describe("learned patterns", () => {
  const news = () => addRule(db, { name: "Newsletters", instructions: "Newsletters and promotions", actions: [{ type: "label", params: { label: "Newsletter" } }, { type: "archive" }] });
  const send = (from: string, n: number) => Promise.all(Array.from({ length: n }, (_, i) => deliver(db, { from, subject: `Issue ${i}`, body: "News" })));

  it("cleans pattern values and says what is wrong with bad ones", () => {
    expect(normalizePatternValue("from", " News@Example.COM ")).toEqual({ ok: true, value: "news@example.com" });
    expect(normalizePatternValue("from", "@Example.com")).toEqual({ ok: true, value: "@example.com" });
    expect(normalizePatternValue("from", "example.com").ok).toBe(false);
    expect(normalizePatternValue("subject", "  Weekly   digest ")).toEqual({ ok: true, value: "Weekly digest" });
    expect(normalizePatternValue("subject", "a").ok).toBe(false);
    expect(normalizePatternValue("subject", "sale, offer").ok).toBe(false);
  });

  it("adds, replaces and removes patterns, scoped to the account", async () => {
    const rule = await news();
    expect(await addPattern(db, "acct_other", { ruleId: rule, field: "from", value: "a@b.test", exclude: false })).toBeNull();
    const added = await addPattern(db, ACCOUNT, { ruleId: rule, field: "from", value: "a@b.test", exclude: false });
    // The same sender again flips the pattern instead of contradicting it.
    await addPattern(db, ACCOUNT, { ruleId: rule, field: "from", value: "a@b.test", exclude: true });
    await addPattern(db, ACCOUNT, { ruleId: rule, field: "subject", value: "digest", exclude: false });
    expect((await listRulePatterns(db, ACCOUNT, rule)).map((p) => [p.field, p.value, p.exclude, p.source]).sort()).toEqual([["from", "a@b.test", true, "user"], ["subject", "digest", false, "user"]]);
    expect(await removePattern(db, "acct_other", added!.id)).toBe(false);
    expect(await removePattern(db, ACCOUNT, added!.id)).toBe(true);
    expect(await listRulePatterns(db, ACCOUNT, rule)).toHaveLength(1);
  });

  it("applies the thresholds: 3 kept suggests always, 2 refused suggests never, and never wins", () => {
    const at = new Date();
    const entry = (sender: string, kept: number, refused: number) => ({ ruleId: "r", sender, kept, refused, lastSeen: at });
    const history = [entry("two@x.test", 2, 0), entry("three@x.test", 3, 0), entry("once@x.test", 9, 1), entry("twice@x.test", 9, 2), entry("covered@dom.test", 5, 0), entry("gone@x.test", 4, 0)];
    const patterns = [{ ruleId: "r", field: "from", value: "@dom.test", exclude: false }, { ruleId: "other", field: "from", value: "three@x.test", exclude: false }, { ruleId: "r", field: "subject", value: "three@x.test", exclude: false }];
    const dismissed = [{ ruleId: "r", field: "from", value: "gone@x.test", exclude: false }];
    expect(suggestionsFromHistory(history, patterns, dismissed).map((s) => [s.value, s.exclude, s.count])).toEqual([
      ["twice@x.test", true, 2], ["once@x.test", false, 9], ["three@x.test", false, 3],
    ]);
  });

  it("suggests 'always match' after 3 kept AI matches; once accepted, the next email matches with no model call", async () => {
    const rule = await news();
    await send("news@letters.test", 2);
    await send("other@letters.test", 1);
    await drain(picks(rule));
    expect(await suggestPatterns(db, ACCOUNT, rule)).toEqual([]);

    await send("News@Letters.test", 1);
    await drain(picks(rule));
    expect(await suggestPatterns(db, ACCOUNT, rule)).toMatchObject([{ ruleId: rule, field: "from", value: "news@letters.test", exclude: false, count: 3 }]);

    // Only a real suggestion can be accepted.
    expect(await acceptSuggestion(db, ACCOUNT, { ruleId: rule, value: "other@letters.test", exclude: false })).toBeNull();
    expect(await acceptSuggestion(db, ACCOUNT, { ruleId: rule, value: "news@letters.test", exclude: true })).toBeNull();
    expect(await acceptSuggestion(db, "acct_other", { ruleId: rule, value: "news@letters.test", exclude: false })).toBeNull();
    expect(await acceptSuggestion(db, ACCOUNT, { ruleId: rule, value: "news@letters.test", exclude: false })).toMatchObject({ field: "from", value: "news@letters.test", exclude: false, source: "approved" });
    expect(await suggestPatterns(db, ACCOUNT, rule)).toEqual([]);

    // fakePlanner() with no overrides throws if any model step is called.
    const strict = fakePlanner();
    const next = await deliver(db, { from: "news@letters.test", subject: "Issue 99", body: "News" });
    await drain(strict);
    expect(strict.calls).toEqual([]);
    expect(await decisionFor(db, next)).toMatchObject({ rule_id: rule, source: "pattern", status: "applied", confidence: 1, tokens_in: 0 });
    expect(await mailbox(db, next)).toMatchObject({ labels: ["Newsletter"], archived: true });
  });

  it("suggests 'never match' after 2 rejected or undone AI matches; once accepted, the rule skips that sender without a model call", async () => {
    const rule = await news();
    const [first, second] = await send("boss@work.test", 2);
    await send("boss@work.test", 3);
    await drain(picks(rule));
    await requestUndo(db, (await actionsFor(db, first!))[1].id);
    await drain();
    // One reversal is not enough for "never", and it no longer counts as kept: 4 kept still suggests "always".
    expect(await suggestPatterns(db, ACCOUNT, rule)).toMatchObject([{ exclude: false, count: 4 }]);

    await requestUndo(db, (await actionsFor(db, second!))[0].id);
    await drain();
    expect(await suggestPatterns(db, ACCOUNT, rule)).toMatchObject([{ value: "boss@work.test", exclude: true, count: 2 }]);
    expect(await acceptSuggestion(db, ACCOUNT, { ruleId: rule, value: "boss@work.test", exclude: true })).toMatchObject({ exclude: true, source: "rejected" });

    const strict = fakePlanner();
    const next = await deliver(db, { from: "boss@work.test", subject: "Issue 100", body: "News" });
    await drain(strict);
    expect(strict.calls).toEqual([]);
    expect(await decisionFor(db, next)).toMatchObject({ status: "no_match", rule_id: null });
    expect(await mailbox(db, next)).toMatchObject({ labels: [], archived: false });
  });

  it("counts a rejected approval as refused, and does not offer a dismissed suggestion again", async () => {
    const rule = await addRule(db, { name: "Careful", trustLevel: "suggest", instructions: "Anything", actions: [{ type: "star" }] });
    const ids = await send("spam@x.test", 2);
    await drain(picks(rule));
    for (const id of ids) await rejectAction(db, (await actionsFor(db, id))[0].id);
    expect(await suggestPatterns(db, ACCOUNT)).toMatchObject([{ ruleId: rule, value: "spam@x.test", exclude: true, count: 2 }]);

    expect(await dismissSuggestion(db, ACCOUNT, { ruleId: rule, value: "spam@x.test", exclude: true })).toBe(true);
    expect(await suggestPatterns(db, ACCOUNT, rule)).toEqual([]);
    expect(await dismissSuggestion(db, ACCOUNT, { ruleId: rule, value: "spam@x.test", exclude: true })).toBe(false);
  });

  it("does not learn from matches made by fixed conditions", async () => {
    const rule = await addRule(db, { name: "Receipts", conditions: { subject: "issue" }, actions: [{ type: "star" }] });
    await send("shop@x.test", 4);
    await drain();
    expect(await suggestPatterns(db, ACCOUNT, rule)).toEqual([]);
  });
});
