import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approveAction, autoModeRules, autoModeSends, enqueue, runUntilEmpty, updateAccountSettings, type Db } from "@app/db";
import { ACCOUNT, actionsFor, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const sure = (confidence = 0.96) => fakePlanner({
  classify: async (_message, rules) => ({ ruleId: rules[0]!.id, confidence, reason: "It fits" }),
  extractLead: async (message) => ({ lead: { email: message.from.email, name: "Dana", extractedBy: "model" as const } }),
});
const run = (planner = sure()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });
const priceRule = (extra = {}) => addRule(db, { name: "Prices", trustLevel: "auto_all", instructions: "Asks what it costs", actions: [{ type: "reply", params: { body: "Our prices are on the website." } }], ...extra });
const on = (extra = {}) => updateAccountSettings(db, ACCOUNT, { autoMode: true, ...extra });
const ask = (n = 1, extra = {}) => deliver(db, { from: `p${n}@client.test`, subject: "How much?", body: "What does it cost?", ...extra });

describe("auto mode in the worker", () => {
  it("is off to begin with, and sends once it is on", async () => {
    await priceRule();
    const before = await ask(1);
    await run();
    expect((await actionsFor(db, before))[0]).toMatchObject({ status: "awaiting_approval", auto_mode: false });
    await on();
    const after = await ask(2);
    await run();
    expect((await actionsFor(db, after))[0]).toMatchObject({ status: "applied", auto_mode: true, asked: false, policy_reason: expect.stringMatching(/^Auto mode/) });
    expect((await sent(db)).map((mail) => mail.to_email)).toEqual(["p2@client.test"]);
  });

  it("emails a lead who wrote in directly, and only once", async () => {
    await on();
    await addRule(db, { name: "Leads", kind: "lead_source", trustLevel: "auto_all", instructions: "Wants to hire us", leadSource: { trustedSenders: ["forms@x.test"], template: { subject: "Hi {{first_name}}", body: "Thanks" }, dailyCap: 5 } });
    const [first, second] = [await ask(1), await ask(1)];
    await run();
    const states = [(await actionsFor(db, first))[0].status, (await actionsFor(db, second))[0].status].sort();
    expect(states).toEqual(["applied", "skipped"]);
    expect(await sent(db)).toHaveLength(1);
  });

  it("stops at its limit, also for emails handled side by side", async () => {
    await on({ autoModeDailyCap: 2 });
    await priceRule();
    for (let n = 1; n <= 6; n++) await ask(n);
    await Promise.all([run(), run(), run()]);
    expect(await sent(db)).toHaveLength(2);
    expect(await autoModeSends(db, ACCOUNT)).toBe(2);
    expect(await db.query("select 1 from actions_log where status = 'awaiting_approval' and policy_reason like 'Auto mode already sent its 2%'")).toHaveLength(4);
    // Yesterday's do not count today.
    await db.query("update actions_log set queued_at = now() - interval '25 hours'");
    expect(await autoModeSends(db, ACCOUNT)).toBe(0);
  });

  it("holds what is still on its way when it is switched off, until a person approves", async () => {
    await on();
    await priceRule({ actions: [{ type: "reply", params: { body: "Our prices are on the website." }, delayMinutes: 60 }] });
    const id = await ask();
    await run();
    const action = (await actionsFor(db, id))[0];
    expect(action).toMatchObject({ status: "scheduled", auto_mode: true });
    await on({ autoMode: false });
    await db.query("update actions_log set run_at = now() - interval '1 minute', delay_minutes = 0 where id = $1", [action.id]);
    await enqueue(db, { type: "run-scheduled-action", key: "due", payload: { actionId: action.id } });
    await run();
    expect((await actionsFor(db, id))[0]).toMatchObject({ status: "awaiting_approval", asked: true, policy_reason: "Auto mode was switched off before this was sent" });
    expect(await sent(db)).toHaveLength(0);
    expect(await approveAction(db, action.id)).toBe(true);
    await run();
    expect(await sent(db)).toHaveLength(1);
  });

  it("still asks when unsure, for a forged sender, and for a rule that asks before sending", async () => {
    await on();
    await priceRule();
    const [unsure, forged] = [await ask(1), await ask(2, { authPass: false })];
    await run(sure(0.85));
    expect((await actionsFor(db, unsure))[0].policy_reason).toBe("Auto mode needs the AI to be 90% sure of the rule; it was 85% sure");
    const again = await ask(3, { authPass: false });
    await run();
    await db.query("update rules set trust_level = 'auto_reversible'");
    const asks = await ask(4);
    await run();
    for (const id of [unsure, forged, again, asks]) expect((await actionsFor(db, id))[0].status).toBe("awaiting_approval");
    expect(await sent(db)).toHaveLength(0);
    expect(await autoModeRules(db, ACCOUNT)).toMatchObject([{ name: "Prices", may_send: false }]);
  });

  it("refuses limits outside the range", async () => {
    await expect(on({ autoModeConfidence: 0.5, autoModeDailyCap: 0 })).rejects.toMatchObject({ issues: { autoModeConfidence: expect.any(String), autoModeDailyCap: expect.any(String) } });
    await expect(on({ autoMode: "yes" as unknown as boolean })).rejects.toMatchObject({ issues: { autoMode: expect.any(String) } });
  });
});
