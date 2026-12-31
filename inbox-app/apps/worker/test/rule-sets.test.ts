import {
  assignByUser, ensureCategories, findCategory,
  createLabRun, createRuleSet, deleteRuleSet, explainEmail, getAccount, listRulesForMatching, listRuleSets, QUIET_MIN_EMAILS, ruleOrderReport, runUntilEmpty, setRuleSetEnabled,
  updateAccountSettings, updateRule, updateRuleSet, getRule, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = (planner = fakePlanner()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)));
const receipts = { conditions: { subject: "receipt" }, actions: [{ type: "archive" as const }] };
const set = (ruleIds: string[], extra = {}) => ({ name: "Holiday", enabled: true, schedule: null, ruleIds, ...extra });
const active = async (now?: Date) => (await listRulesForMatching(db, ACCOUNT, now)).filter((rule) => rule.enabled).map((rule) => rule.name);

describe("rule sets", () => {
  it("keeps the rules of a set that is off from matching, and lets the next rule have the email", async () => {
    const inSet = await addRule(db, { name: "In set", ...receipts });
    const next = await addRule(db, { name: "Next", conditions: { subject: "receipt" }, actions: [{ type: "star" }] });
    const id = await createRuleSet(db, ACCOUNT, set([inSet], { enabled: false }));

    const first = await deliver(db, { from: "a@shop.test", subject: "Receipt 1", body: "x" });
    await drain();
    expect(await decisionFor(db, first)).toMatchObject({ rule_id: next });
    expect(await mailbox(db, first)).toMatchObject({ archived: false, starred: true });

    await setRuleSetEnabled(db, ACCOUNT, id, true);
    const second = await deliver(db, { from: "a@shop.test", subject: "Receipt 2", body: "x" });
    await drain();
    expect(await decisionFor(db, second)).toMatchObject({ rule_id: inSet });
    expect(await mailbox(db, second)).toMatchObject({ archived: true, starred: false });
  });

  it("does not show an AI rule of a set that is off to the model", async () => {
    const ai = await addRule(db, { name: "AI", instructions: "anything", actions: [{ type: "star" }] });
    await createRuleSet(db, ACCOUNT, set([ai], { enabled: false }));
    const strict = fakePlanner();
    const id = await deliver(db, { from: "a@shop.test", subject: "Hi", body: "x" });
    await drain(strict);
    expect(strict.calls).toEqual([]);
    expect(await decisionFor(db, id)).toMatchObject({ status: "no_match" });
  });

  it("follows its schedule in the account's time zone, and never turns on a rule that is off", async () => {
    const a = await addRule(db, { name: "A", ...receipts });
    const off = await addRule(db, { name: "Off", ...receipts, enabled: false });
    await addRule(db, { name: "Free", ...receipts });
    await updateAccountSettings(db, ACCOUNT, { timezone: "America/New_York" });
    await createRuleSet(db, ACCOUNT, set([a, off], { schedule: { start: "09:00", end: "17:00" } }));
    expect(await active(new Date("2027-01-04T13:59:00Z"))).toEqual(["Free"]);
    expect(await active(new Date("2027-01-04T14:00:00Z"))).toEqual(["A", "Free"]);
    expect((await listRuleSets(db, ACCOUNT, new Date("2027-01-04T14:00:00Z"))).sets[0]).toMatchObject({ state: { on: true, why: "in_schedule" }, nextChange: new Date("2027-01-04T22:00:00Z") });
  });

  it("applies to a dry run of all rules, but a rule tested alone is tested as if on", async () => {
    const rule = await addRule(db, { name: "In set", ...receipts });
    await createRuleSet(db, ACCOUNT, set([rule], { enabled: false }));
    await deliver(db, { from: "a@shop.test", subject: "Receipt", body: "x" });
    const run = async (ruleId: string | null) => {
      const made = await createLabRun(db, ACCOUNT, { kind: "recent", ruleId, limit: 10 });
      if ("error" in made) throw new Error(made.error);
      await drain();
      return (await db.query("select matched from lab_results where run_id = $1", [made.id])).map((row) => row.matched);
    };
    expect(await run(null)).toEqual([false]);
    expect(await run(rule)).toEqual([true]);
  });

  it("holds a rule in one set at a time, refuses other people's rules, and frees its rules when deleted", async () => {
    const a = await addRule(db, { name: "A", ...receipts });
    const one = await createRuleSet(db, ACCOUNT, set([a], { enabled: false }));
    const two = await createRuleSet(db, ACCOUNT, set([a], { name: "Work" }));
    expect((await listRuleSets(db, ACCOUNT)).sets.map((entry) => [entry.name, entry.rules.length])).toEqual([["Holiday", 0], ["Work", 1]]);
    expect(await createRuleSet(db, ACCOUNT, set(["rule_missing"], { name: "Bad" }))).toBe("unknown_rule");
    expect(await updateRuleSet(db, ACCOUNT, two, set(["rule_missing"], { name: "Changed" }))).toBe("unknown_rule");
    expect((await listRuleSets(db, ACCOUNT)).sets.map((entry) => entry.name)).toEqual(["Holiday", "Work"]);
    await expect(createRuleSet(db, ACCOUNT, set([], { name: "holiday" }))).rejects.toMatchObject({ code: "23505" });
    expect(await updateRuleSet(db, "acct_other", one, set([]))).toBe(false);

    await updateRuleSet(db, ACCOUNT, one, set([a], { enabled: false }));
    expect(await active()).toEqual([]);
    expect(await deleteRuleSet(db, "acct_other", one)).toBe(false);
    expect(await deleteRuleSet(db, ACCOUNT, one)).toBe(true);
    expect(await active()).toEqual(["A"]);
  });
});

describe("explaining an email", () => {
  const explain = async (id: string) => (await explainEmail(db, (await getAccount(db, ACCOUNT))!, id))!;

  it("shows the fixed checks, the stored AI reason and what changed since, without a model", async () => {
    const fixed = await addRule(db, { name: "Fixed", conditions: { from: "@else.test" }, actions: [{ type: "star" }] });
    const category = await addRule(db, { name: "By category", conditions: { category: "Customers" }, actions: [{ type: "star" }] });
    const ai = await addRule(db, { name: "AI", instructions: "bills", actions: [{ type: "star" }] });
    const id = await deliver(db, { from: "a@shop.test", subject: "Hello", body: "Please pay" });
    await drain(fakePlanner({ classify: async () => ({ ruleId: ai, confidence: 0.9, reason: "It asks for payment", usage: { model: "m", tokensIn: 1, tokensOut: 1 } }) }));
    await updateRule(db, ACCOUNT, fixed, { ...(await getRule(db, ACCOUNT, fixed))!, conditions: { from: "@shop.test" }, continueMatching: true });

    const result = await explain(id);
    expect(result).toMatchObject({ unreadable: null, decision: { usedAi: true }, stored: [{ ruleId: ai, source: "model", reason: "It asks for payment" }] });
    expect(result.steps.map((step) => [step.rule.id, step.outcome, step.changedSince])).toEqual([[fixed, "match", true], [category, "no", false], [ai, "ai", false]]);
    expect(await explainEmail(db, { ...(await getAccount(db, ACCOUNT))!, id: "acct_other" }, id)).toBeNull();
  });

  it("knows the sender's category, even when the email is gone", async () => {
    const rule = await addRule(db, { name: "By category", conditions: { category: "team" }, actions: [{ type: "star" }] });
    const id = await deliver(db, { from: "a@shop.test", subject: "Hello", body: "x" });
    await drain();
    await ensureCategories(db, ACCOUNT);
    const [sender] = await db.query("select id from senders where mail_account_id = $1 and email = 'a@shop.test'", [ACCOUNT]);
    await assignByUser(db, ACCOUNT, [sender.id], (await findCategory(db, ACCOUNT, "Team"))!.id);
    await db.query("delete from sandbox_messages where id = $1", [id]);
    expect((await explain(id)).steps).toMatchObject([{ rule: { id: rule }, outcome: "match", checks: [{ field: "category", wanted: "team", found: "Team", ok: true }] }]);
  });

  it("still checks sender and subject when the email is gone, and names the set that keeps a rule off", async () => {
    const bySubject = await addRule(db, { name: "Subject", ...receipts, continueMatching: true });
    const byBody = await addRule(db, { name: "Body", conditions: { body: "thanks" }, actions: [{ type: "star" }] });
    const id = await deliver(db, { from: "a@shop.test", subject: "Receipt", body: "thanks" });
    await drain();
    await createRuleSet(db, ACCOUNT, set([byBody], { enabled: false }));
    await db.query("delete from sandbox_messages where id = $1", [id]);
    const result = await explain(id);
    expect(result.unreadable).toMatch(/could not be opened/);
    expect(result.steps).toMatchObject([{ rule: { id: bySubject }, outcome: "match", offBecauseOf: null }, { rule: { id: byBody, enabled: true }, outcome: "off", offBecauseOf: "Holiday" }]);
  });
});

describe("the order report", () => {
  it("combines proof, shared mail and rules that stay quiet, and does not judge on too little mail", async () => {
    const wide = await addRule(db, { name: "Wide", conditions: { from: "@shop.test" }, actions: [{ type: "star" }] });
    const narrow = await addRule(db, { name: "Narrow", conditions: { from: "a@shop.test" }, actions: [{ type: "archive" }] });
    const quiet = await addRule(db, { name: "Quiet", conditions: { from: "@rare.test" }, actions: [{ type: "star" }] });
    const fresh = await addRule(db, { name: "Fresh", conditions: { from: "@new.test" }, actions: [{ type: "star" }] });
    await deliver(db, { from: "a@shop.test", subject: "Hi", body: "x" });
    await drain();
    // Age three of the rules, as if they had been there for months.
    await db.query("update rules set created_at = now() - interval '60 days' where id <> $1", [fresh]);
    await db.query("update rule_versions set created_at = now() - interval '60 days' where rule_id <> $1", [fresh]);

    const little = await ruleOrderReport(db, ACCOUNT);
    expect(little.findings).toEqual([{ kind: "unreachable", ruleId: narrow, byIds: [wide], side: "above" }]);
    expect(little.shared).toEqual([{ ruleId: wide, otherId: narrow, together: 0, missed: 1 }]);
    expect(little).toMatchObject({ handledRecently: 1, quiet: [], sample: { emails: 1 } });

    for (let i = 0; i < QUIET_MIN_EMAILS; i++) {
      await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ($1,$2,$1,$1,'x@y.test','s','r','no_match')", [`d${i}`, ACCOUNT]);
    }
    expect((await ruleOrderReport(db, ACCOUNT)).quiet.map((entry) => entry.ruleId)).toEqual([narrow, quiet]);

    // A rule in a set that is switched off no longer blocks the others.
    await createRuleSet(db, ACCOUNT, set([wide], { enabled: false }));
    expect((await ruleOrderReport(db, ACCOUNT)).findings).toEqual([]);
  });
});
