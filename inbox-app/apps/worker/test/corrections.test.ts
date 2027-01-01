import { correctDecision, correctionOptions, listSenders, applySenderAction, runUntilEmpty, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = (planner = fakePlanner()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });
const label = (name: string) => ({ type: "label" as const, params: { label: name } });
const mail = { from: "billing@shop.test", subject: "Sale invoice", body: "Hello" };
const matched = async (id: string) => (await db.query("select m.rule_name, m.source from decision_matches m join decisions d on d.id = m.decision_id where d.message_id = $1", [id]));

describe("Wrong choice?", () => {
  it("takes back the wrong rule, does the right one, and teaches both", async () => {
    await addRule(db, { name: "Promos", conditions: { subject: "sale" }, actions: [label("Promo"), { type: "archive" }] });
    const bills = await addRule(db, { name: "Bills", conditions: { subject: "never this" }, actions: [label("Bills"), { type: "star" }] });
    const id = await deliver(db, mail);
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: true, labels: ["Promo"] });
    const decision = await decisionFor(db, id);
    expect(await correctionOptions(db, ACCOUNT, decision.id)).toMatchObject({ from: "billing@shop.test", domain: "shop.test", used: [{ name: "Promos" }], rules: [{ name: "Promos" }, { name: "Bills" }] });

    expect(await correctDecision(db, ACCOUNT, decision.id, { ruleId: bills, reach: "domain" })).toEqual({ ok: true, never: ["Promos"], always: "Bills" });
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: false, labels: ["Bills"], starred: true });
    expect(await matched(id)).toEqual([{ rule_name: "Bills", source: "user" }]);
    expect(await decisionFor(db, id)).toMatchObject({ rule_id: bills, source: "user", status: "applied", corrected_from: "Promos" });

    // The next one from the same company goes right by itself.
    const next = await deliver(db, { ...mail, from: "other@shop.test" });
    await drain();
    expect(await matched(next)).toEqual([{ rule_name: "Bills", source: "pattern" }]);

    // And back again: no rule.
    expect(await correctDecision(db, ACCOUNT, decision.id, { ruleId: null, reach: "once" })).toEqual({ ok: true, never: [], always: null });
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: false, labels: [], starred: false });
    expect(await matched(id)).toEqual([]);
  });

  it("changes no rule for one email only, and works when nothing had matched", async () => {
    const bills = await addRule(db, { name: "Bills", conditions: { subject: "nope" }, actions: [label("Bills")] });
    const id = await deliver(db, mail);
    await drain();
    const decision = await decisionFor(db, id);
    expect(await correctDecision(db, ACCOUNT, decision.id, { ruleId: null, reach: "once" })).toMatchObject({ ok: false, code: "not_applicable" });
    await correctDecision(db, ACCOUNT, decision.id, { ruleId: bills, reach: "once" });
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ labels: ["Bills"] });
    expect(await db.query("select 1 from sender_patterns")).toEqual([]);
    // A second run of the same job repeats nothing.
    await db.query("update jobs set status = 'queued', run_at = now() where type = 'correct-decision'");
    await drain();
    expect(await actionsFor(db, id)).toHaveLength(1);
  });

  it("never sends by itself, and cancels what the wrong rule still had waiting", async () => {
    await addRule(db, { name: "Ask", conditions: { subject: "sale" }, trustLevel: "suggest", actions: [label("Maybe")] });
    const reply = await addRule(db, { name: "Answer", conditions: { subject: "nope" }, trustLevel: "auto_all", actions: [{ type: "reply", params: { body: "Thanks" } }] });
    const id = await deliver(db, mail);
    await drain();
    await correctDecision(db, ACCOUNT, (await decisionFor(db, id)).id, { ruleId: reply, reach: "sender" });
    await drain();
    expect((await actionsFor(db, id)).map((a) => [a.type, a.status])).toEqual([["label", "cancelled"], ["reply", "awaiting_approval"]]);
    expect(await sent(db)).toEqual([]);
  });

  it("refuses a whole public mail service, other mailboxes, and rules that are gone", async () => {
    const promos = await addRule(db, { name: "Promos", conditions: { subject: "sale" }, actions: [label("Promo")] });
    const id = await deliver(db, { ...mail, from: "ann@gmail.com" });
    await drain();
    const decision = await decisionFor(db, id);
    expect(await correctionOptions(db, ACCOUNT, decision.id)).toMatchObject({ domain: null });
    expect(await correctDecision(db, ACCOUNT, decision.id, { ruleId: null, reach: "domain" })).toMatchObject({ ok: false });
    expect(await correctDecision(db, "acct_other", decision.id, { ruleId: null, reach: "once" })).toMatchObject({ code: "not_found" });
    expect(await correctDecision(db, ACCOUNT, decision.id, { ruleId: "gone", reach: "once" })).toMatchObject({ code: "not_found" });
    expect(await correctDecision(db, ACCOUNT, decision.id, { ruleId: promos, reach: "once" })).toMatchObject({ code: "not_applicable" });
  });

  it("takes a sender off the list of stopped ones", async () => {
    await deliver(db, mail);
    await drain();
    const [sender] = await listSenders(db, ACCOUNT);
    await applySenderAction(db, ACCOUNT, [sender!.id], "block");
    const id = await deliver(db, { ...mail, subject: "Again" });
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: true });
    await correctDecision(db, ACCOUNT, (await decisionFor(db, id)).id, { ruleId: null, reach: "sender" });
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: false });
    expect((await listSenders(db, ACCOUNT))[0]).toMatchObject({ blocked: false });
  });
});
