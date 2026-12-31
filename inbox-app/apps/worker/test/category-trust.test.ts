import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runUntilEmpty, type Db } from "@app/db";
import { ACCOUNT, actionsFor, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

/** A rule that forwards mail from "Suppliers" by itself, and a sender put in that category by `source`. */
async function forwardFor(source: "user" | "rule" | "ai", actionId: string | null = null) {
  await db.query("insert into sender_categories (id, mail_account_id, name) values ('cat', $1, 'Suppliers') on conflict do nothing", [ACCOUNT]);
  await db.query("insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at) values ('snd', $1, 'bills@supplier.test', 'supplier.test', now(), now()) on conflict do nothing", [ACCOUNT]);
  await db.query("insert into sender_category_assignments (sender_id, mail_account_id, category_id, source, action_id) values ('snd', $1, 'cat', $2, $3)", [ACCOUNT, source, actionId]);
  await addRule(db, { name: "Supplier bills", trustLevel: "auto_all", conditions: { category: "Suppliers" }, actions: [{ type: "forward", params: { to: "books@mycompany.com" } }] });
  const id = await deliver(db, { from: "bills@supplier.test", subject: "Invoice 7", body: "Attached." });
  await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
  return (await actionsFor(db, id))[0];
}
/** An earlier rule action that set the category, where `source` says how that rule was chosen. */
async function earlierAction(source: "static" | "model", reason = "Reversible action") {
  await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_name, source, reason, status) values ('d0', $1, 'old', 'old', 'bills@supplier.test', 's', 'Sort', $2, 'r', 'applied')", [ACCOUNT, source]);
  const rule = await addRule(db, { name: "Sort", enabled: false, conditions: { subject: "x" }, actions: [{ type: "archive" }] });
  await db.query("update decisions set rule_id = $1 where id = 'd0'", [rule]);
  await db.query("insert into actions_log (id, decision_id, position, type, tier, status, policy_reason, rule_id, rule_name) values ('a0', 'd0', 0, 'set_category', 1, 'applied', $2, $1, 'Sort')", [rule, reason]);
  return "a0";
}

describe("a category may only unlock automatic sending when the user or a fixed rule stands behind it", () => {
  it("sends for the user's own category and for one a fixed rule set", async () => {
    expect(await forwardFor("user")).toMatchObject({ status: "applied" });
    await reset(db);
    expect(await forwardFor("rule", await earlierAction("static"))).toMatchObject({ status: "applied" });
  });

  it("asks when the AI sorted the sender, or chose the rule that did", async () => {
    const reason = expect.stringContaining("category was chosen by a model");
    expect(await forwardFor("ai")).toMatchObject({ status: "awaiting_approval", policy_reason: reason });
    await reset(db);
    expect(await forwardFor("rule", await earlierAction("model"))).toMatchObject({ status: "awaiting_approval", policy_reason: reason });
    await reset(db);
    expect(await forwardFor("rule")).toMatchObject({ status: "awaiting_approval" }); // no record of how it was set
    expect(await sent(db)).toHaveLength(0);
  });

  it("sends again once a person approved the action that set it", async () => {
    expect(await forwardFor("rule", await earlierAction("model", "Approved by user"))).toMatchObject({ status: "applied" });
  });
});
