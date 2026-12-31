import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  acceptLearning, addPattern, dismissLearning, getLearningItem, listColdAllowed, listPatterns, reopenLearning, requestUndo, senderCategoryName, setColdFilter, suggestPatterns, undoLearning, type Db,
} from "@app/db";
import type { Rule } from "@app/core";
import { setColdModel } from "../src/features/cold-email";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, fakePlanner, OWNER, reset, setupDb } from "./harness";
import { byHand, drain, items, look, seen, startWatching, watch } from "./learning-helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); });
afterAll(async () => { setColdModel(null); await db.close(); });

const LABEL = [{ type: "label" as const, params: { label: "Receipts" } }];
const receipts = (extra: Partial<Rule> = {}) => addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: LABEL, ...extra });
const SHOP = "billing@shop.test";
/** An email the rule labels, whose label the user then takes off in their own mail program. */
async function wronglyLabelled(from = SHOP, threadId?: string) {
  const id = await deliver(db, { from, subject: "Your receipt", body: "x", threadId });
  await drain(db);
  await byHand(db, id, "remove_label", "Receipts");
  return id;
}
/** An email no rule matched, that the user labels by hand. */
async function missed(from = SHOP) {
  const id = await deliver(db, { from, subject: "Something else", body: "x" });
  await drain(db);
  await byHand(db, id, "add_label", "Receipts");
  return id;
}

describe("taking back what a rule did", () => {
  it("suggests 'never' for that rule and that one address, after two conversations", async () => {
    const ruleId = await receipts();
    await startWatching(db);
    await wronglyLabelled();
    await look(db);
    expect(await seen(db)).toMatchObject([{ op: "remove_label", label: "Receipts", madeBy: "user", from: SHOP, subject: "Your receipt", counts: true, note: "“Receipts” was wrong here: you took off the label it had added" }]);
    expect(await items(db)).toMatchObject([{ kind: "rule", ruleId, sender: SHOP, exclude: true, state: "noticed", evidence: 1, needed: 2 }]);
    expect(await suggestPatterns(db, ACCOUNT)).toEqual([]);
    await wronglyLabelled();
    await look(db);
    expect(await suggestPatterns(db, ACCOUNT)).toMatchObject([{ ruleId, value: SHOP, exclude: true, count: 2, fromMailbox: 2 }]);
    expect(await items(db)).toMatchObject([{ state: "suggested", evidence: 2 }]);
    // Nothing has changed yet: it is only a suggestion.
    expect(await listPatterns(db, ACCOUNT)).toEqual([]);
  });

  it("counts a conversation once, however many of its emails changed", async () => {
    await receipts();
    await startWatching(db);
    for (let i = 0; i < 4; i++) await deliver(db, { from: SHOP, subject: "Your receipt", body: "x", threadId: "conv", id: `m${i}` });
    await drain(db);
    await byHand(db, "m0", "remove_label", "Receipts", true);
    await look(db);
    expect((await seen(db)).length).toBe(4);
    expect(await items(db)).toMatchObject([{ evidence: 1, state: "noticed" }]);
  });

  it("counts an email once when it was also undone in the app", async () => {
    const ruleId = await receipts({ conditions: {}, instructions: "Receipts" });
    const ai = fakePlanner({ classify: async () => ({ ruleId, confidence: 0.95, reason: "x" }) });
    await startWatching(db);
    const id = await deliver(db, { from: SHOP, subject: "One", body: "x" });
    await drain(db, ai);
    await byHand(db, id, "remove_label", "Receipts");
    await look(db);
    await requestUndo(db, (await actionsFor(db, id))[0].id);
    await drain(db, ai);
    expect(await suggestPatterns(db, ACCOUNT)).toEqual([]);
  });

  it("moving an email back to the inbox, or out of spam, counts for the rule that moved it", async () => {
    const archive = await addRule(db, { name: "Archive news", conditions: { subject: "news" }, actions: [{ type: "archive" }] });
    const spam = await addRule(db, { name: "Junk", conditions: { subject: "casino" }, actions: [{ type: "mark_spam" }] });
    await startWatching(db);
    const [a, b] = [await deliver(db, { from: "n@x.test", subject: "news", body: "x" }), await deliver(db, { from: "c@y.test", subject: "casino", body: "x" })];
    await drain(db);
    await byHand(db, a, "unarchive");
    await byHand(db, b, "unmark_spam");
    await look(db);
    expect((await items(db)).map((item) => [item.ruleId, item.sender, item.exclude]).sort()).toEqual([[archive, "n@x.test", true], [spam, "c@y.test", true]].sort());
  });

  it("does not blame a rule for a label that was there before it, or for one it never added", async () => {
    await receipts();
    await startWatching(db);
    const id = await deliver(db, { from: SHOP, subject: "Your receipt", body: "x" });
    await byHand(db, id, "add_label", "Receipts");
    await drain(db); // the rule finds the label already there
    await byHand(db, id, "remove_label", "Receipts");
    await byHand(db, id, "add_label", "Holiday");
    await byHand(db, id, "remove_label", "Holiday");
    await look(db);
    expect(await items(db)).toEqual([]);
    expect((await seen(db)).every((change) => !change.counts)).toBe(true);
  });

  it("the user changing their mind takes the evidence back", async () => {
    await receipts();
    await startWatching(db);
    const id = await wronglyLabelled();
    await look(db);
    expect(await items(db)).toHaveLength(1);
    await byHand(db, id, "add_label", "Receipts");
    await look(db);
    expect(await items(db)).toEqual([]);
    expect((await seen(db)).find((change) => change.op === "remove_label")).toMatchObject({ counts: false, reversedAt: expect.any(Date) });
  });
});

describe("adding a rule's label by hand", () => {
  it("suggests 'always' after three conversations, and accepting it makes the rule match", async () => {
    const ruleId = await receipts();
    await startWatching(db);
    for (let i = 0; i < 2; i++) await missed();
    await look(db);
    expect(await items(db)).toMatchObject([{ exclude: false, state: "noticed", evidence: 2, needed: 3 }]);
    await missed();
    await look(db);
    const [item] = await items(db);
    expect(item).toMatchObject({ state: "suggested" });
    expect(await acceptLearning(db, ACCOUNT, item!.id)).toEqual({ ok: true });
    expect(await listPatterns(db, ACCOUNT)).toEqual([{ ruleId, field: "from", value: SHOP, exclude: false }]);
    const next = await deliver(db, { from: SHOP, subject: "Anything", body: "x" });
    await drain(db);
    expect(await decisionFor(db, next)).toMatchObject({ rule_id: ruleId, source: "pattern" });
  });

  it.each([
    ["two rules add the label", async () => { await receipts(); await addRule(db, { name: "Other", conditions: { subject: "zzz" }, actions: LABEL }); return missed(); }, /More than one rule/],
    ["no rule adds it", async () => { await receipts({ enabled: false }); return missed(); }, /None of your rules/],
    ["the email is the user's own", async () => { await receipts(); return missed(OWNER); }, /yourself/],
    ["the rule had matched it", async () => {
      await receipts({ trustLevel: "suggest" });
      const id = await deliver(db, { from: SHOP, subject: "Your receipt", body: "x" });
      await drain(db);
      await db.query("update actions_log set status = 'rejected'");
      await byHand(db, id, "add_label", "Receipts");
    }, /already matched/],
    ["the rule had labelled the conversation", async () => {
      await receipts();
      await deliver(db, { from: SHOP, subject: "Your receipt", body: "x", threadId: "conv" });
      const id = await deliver(db, { from: "else@shop.test", subject: "Hello", body: "x", threadId: "conv" });
      await drain(db);
      await byHand(db, id, "add_label", "Receipts");
    }, /already labelled this conversation/],
  ])("learns nothing when %s", async (_name, act, note) => {
    await startWatching(db);
    await act();
    await look(db);
    expect((await seen(db))[0]!.note).toMatch(note);
    expect(await items(db)).toEqual([]);
  });

  it("knows the sender of an email the app has never handled", async () => {
    await receipts();
    const id = await deliver(db, { from: "old@shop.test", subject: "From before", body: "x" });
    await db.query("delete from jobs");
    await startWatching(db);
    await byHand(db, id, "add_label", "receipts");
    await look(db);
    expect(await items(db)).toMatchObject([{ sender: "old@shop.test", exclude: false }]);
  });

  it("learns one address, never a domain, and never mixes up people at a public mail service", async () => {
    await receipts();
    await startWatching(db);
    for (const name of ["ann", "bob", "cy", "di"]) await missed(`${name}@gmail.com`);
    await look(db);
    expect((await items(db)).map((item) => [item.sender, item.state]).sort()).toEqual(["ann", "bob", "cy", "di"].map((name) => [`${name}@gmail.com`, "noticed"]));
    expect(await suggestPatterns(db, ACCOUNT)).toEqual([]);
  });
});

describe("deciding", () => {
  async function suggested(extra: Partial<Rule> = {}) {
    const ruleId = await receipts(extra);
    await startWatching(db);
    await wronglyLabelled();
    await wronglyLabelled();
    await look(db);
    return { ruleId, id: (await items(db))[0]!.id };
  }
  it("undo removes what was learned and does not suggest it again; it can be reopened", async () => {
    const { id } = await suggested();
    await acceptLearning(db, ACCOUNT, id);
    expect(await getLearningItem(db, ACCOUNT, id)).toMatchObject({ state: "learned", how: "user" });
    expect(await acceptLearning(db, ACCOUNT, id)).toMatchObject({ ok: false, code: "refused" });
    expect(await undoLearning(db, ACCOUNT, id)).toEqual({ ok: true });
    expect(await listPatterns(db, ACCOUNT)).toEqual([]);
    expect(await suggestPatterns(db, ACCOUNT)).toEqual([]);
    expect(await getLearningItem(db, ACCOUNT, id)).toMatchObject({ state: "undone" });
    expect(await reopenLearning(db, ACCOUNT, id)).toEqual({ ok: true });
    expect(await getLearningItem(db, ACCOUNT, id)).toMatchObject({ state: "suggested" });
  });
  it("dismissing ends it, on the rule's own screen as well", async () => {
    const { id, ruleId } = await suggested();
    expect(await dismissLearning(db, ACCOUNT, id)).toEqual({ ok: true });
    expect(await suggestPatterns(db, ACCOUNT, ruleId)).toEqual([]);
    expect(await acceptLearning(db, ACCOUNT, id)).toMatchObject({ ok: false });
  });
  it("shows a pattern added on the rule's screen as learned", async () => {
    const { id, ruleId } = await suggested();
    await addPattern(db, ACCOUNT, { ruleId, field: "from", value: SHOP, exclude: true });
    expect(await getLearningItem(db, ACCOUNT, id)).toMatchObject({ state: "learned", how: "elsewhere" });
  });
  it("accepting twice at once adds one pattern, and another mailbox cannot touch it", async () => {
    const { id } = await suggested();
    for (const fn of [acceptLearning, dismissLearning, undoLearning, reopenLearning]) expect(await fn(db, "acct_else", id)).toMatchObject({ ok: false, code: "not_found" });
    const results = await Promise.all([acceptLearning(db, ACCOUNT, id), acceptLearning(db, ACCOUNT, id)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await listPatterns(db, ACCOUNT)).toHaveLength(1);
  });
});

describe("automatic learning", () => {
  it("is off by default", async () => {
    await receipts();
    await startWatching(db);
    expect(await watch(db)).toMatchObject({ enabled: true, autoLearn: false });
    await wronglyLabelled();
    await wronglyLabelled();
    await look(db);
    expect(await listPatterns(db, ACCOUNT)).toEqual([]);
  });
  it("adds an exception, or a sender to a rule that cannot send", async () => {
    const ruleId = await receipts();
    await startWatching(db, true);
    await wronglyLabelled("a@x.test");
    await wronglyLabelled("a@x.test");
    for (let i = 0; i < 3; i++) await missed("b@x.test");
    await look(db);
    expect((await listPatterns(db, ACCOUNT)).sort((a, b) => a.value.localeCompare(b.value))).toEqual([{ ruleId, field: "from", value: "a@x.test", exclude: true }, { ruleId, field: "from", value: "b@x.test", exclude: false }]);
    expect((await items(db)).map((item) => item.how)).toEqual(["auto", "auto"]);
  });
  it.each<[string, Partial<Rule>]>([
    ["replies", { actions: [...LABEL, { type: "reply", params: { body: "Thanks" } }], trustLevel: "auto_all" }],
    ["forwards, even while it asks first", { actions: [...LABEL, { type: "forward", params: { to: "x@y.test" } }] }],
    ["emails leads", { kind: "lead_source", leadSource: { trustedSenders: ["f@f.test"], template: { subject: "a", body: "b" }, dailyCap: 1 } }],
  ])("never adds a sender to a rule that %s, but does add an exception to it", async (_name, extra) => {
    await receipts(extra);
    await startWatching(db, true);
    for (let i = 0; i < 3; i++) await missed("b@x.test");
    await look(db);
    expect(await listPatterns(db, ACCOUNT)).toEqual([]);
    const [item] = await items(db);
    expect(item).toMatchObject({ state: "suggested", ruleSends: true });
    // The user themselves may.
    expect(await acceptLearning(db, ACCOUNT, item!.id)).toEqual({ ok: true });
  });
  it("adds an exception to a rule that sends", async () => {
    await receipts({ actions: [...LABEL, { type: "forward", params: { to: "x@y.test" } }] });
    await startWatching(db, true);
    await wronglyLabelled();
    await wronglyLabelled();
    await look(db);
    expect(await listPatterns(db, ACCOUNT)).toMatchObject([{ exclude: true }]);
  });
});

describe("cold email and categories", () => {
  beforeEach(() => setColdModel(async () => ({ cold: true, confidence: 0.95, kind: "sales", reasons: ["Sells leads"] })));
  it("one correction of the cold-email filter is offered as 'not cold', and undone cleanly", async () => {
    await setColdFilter(db, ACCOUNT, { on: true, mode: "label" });
    await startWatching(db);
    const id = await deliver(db, { from: "sam@pitchly.test", subject: "Hi", body: "x" });
    await drain(db);
    await byHand(db, id, "remove_label", "Cold email");
    await look(db);
    const [item] = await items(db);
    expect(item).toMatchObject({ kind: "cold", exclude: true, state: "suggested", evidence: 1 });
    await acceptLearning(db, ACCOUNT, item!.id);
    expect((await listColdAllowed(db, ACCOUNT)).map((entry) => entry.email)).toEqual(["sam@pitchly.test"]);
    await undoLearning(db, ACCOUNT, item!.id);
    expect(await listColdAllowed(db, ACCOUNT)).toEqual([]);
  });
  it("the cold label put on by hand is offered as 'cold', and is never applied by itself", async () => {
    setColdModel(async () => ({ cold: false, confidence: 0.9, kind: null, reasons: ["Asks a question"] }));
    await setColdFilter(db, ACCOUNT, { on: true, mode: "label" });
    await startWatching(db, true);
    const id = await deliver(db, { from: "sam@pitchly.test", subject: "Hi", body: "x" });
    await drain(db);
    await byHand(db, id, "add_label", "Cold email");
    await look(db);
    const [item] = await items(db);
    expect(item).toMatchObject({ kind: "cold", exclude: false, state: "suggested" });
    expect(await acceptLearning(db, ACCOUNT, item!.id)).toEqual({ ok: true });
    expect((await db.query("select correction from cold_email_checks"))[0].correction).toBe("cold");
  });
  it("a label with a category's name sorts the sender, only when the user agrees, and undo puts back what was there", async () => {
    await db.query("insert into sender_categories (id, mail_account_id, name, description, color, position) values ('c1', $1, 'Suppliers', '', 'grey', 0), ('c2', $1, 'Team', '', 'grey', 1)", [ACCOUNT]);
    await startWatching(db, true);
    for (let i = 0; i < 2; i++) {
      const id = await deliver(db, { from: "pay@mill.test", subject: "Hi", body: "x" });
      await drain(db);
      await byHand(db, id, "add_label", "suppliers");
    }
    await look(db);
    const [item] = await items(db);
    expect(item).toMatchObject({ kind: "category", categoryName: "Suppliers", state: "suggested" });
    await acceptLearning(db, ACCOUNT, item!.id);
    expect(await senderCategoryName(db, ACCOUNT, "pay@mill.test")).toBe("Suppliers");
    await undoLearning(db, ACCOUNT, item!.id);
    expect(await senderCategoryName(db, ACCOUNT, "pay@mill.test")).toBeNull();
  });
});
