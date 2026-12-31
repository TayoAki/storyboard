import { recordSenderMessage, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as assign from "@/app/api/categories/assign/route";
import * as merge from "@/app/api/categories/[id]/merge/route";
import * as one from "@/app/api/categories/[id]/route";
import * as list from "@/app/api/categories/route";
import * as runs from "@/app/api/categories/runs/route";
import * as settings from "@/app/api/categories/settings/route";
import * as suggestions from "@/app/api/categories/suggestions/route";
import * as allowed from "@/app/api/cold-email/allowed/route";
import * as cold from "@/app/api/cold-email/route";
import * as coldResult from "@/app/api/cold-email/results/[id]/route";
import * as rules from "@/app/api/rules/route";
import * as sender from "@/app/api/senders/[id]/route";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, addAction, addRule, call, jobsOfType, OTHER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

async function addSender(email: string, accountId = ACCOUNT): Promise<string> {
  await recordSenderMessage(db, { accountId, messageId: `m_${email}`, from: { email }, receivedAt: new Date(), unsubscribeUrl: null, matched: false, archived: false, neededApproval: false });
  return (await db.query<{ id: string }>("select id from senders where mail_account_id = $1 and email = $2", [accountId, email]))[0]!.id;
}
const categories = async (as: "web" | "other" = "web") => (await call(list.GET, { as })).json.categories as { id: string; name: string; senders: number; recent: number }[];
const named = async (name: string, as: "web" | "other" = "web") => (await categories(as)).find((c) => c.name === name)!;

describe("categories", () => {
  it("starts with a list of its own per mailbox, and adds, renames and refuses doubles", async () => {
    expect((await categories()).map((c) => c.name)).toContain("Customers");
    expect((await named("Customers")).id).not.toBe((await named("Customers", "other")).id);
    expect((await call(list.POST, { body: { name: "  Press " } })).json.category).toMatchObject({ name: "Press", color: "grey" });
    expect((await call(list.POST, { body: { name: "press" } })).status).toBe(409);
    expect((await call(list.POST, { body: { name: "a, b" } })).status).toBe(400);
    expect((await call(list.POST, { body: { name: "x", color: "#fff" } })).status).toBe(400);

    const ruleId = await addRule(db, ACCOUNT, "Press rule", { conditions: { category: "Press, Team" } });
    const theirs = await addRule(db, OTHER, "Their rule", { conditions: { category: "Press" } });
    const { id } = await named("Press");
    expect((await call(one.PATCH, { method: "PATCH", params: { id }, body: { name: "Journalists" } })).json).toMatchObject({ ok: true, rulesUpdated: 1 });
    expect((await db.query("select conditions from rules where id = $1", [ruleId]))[0].conditions).toEqual({ category: "Journalists, Team" });
    expect((await db.query("select conditions from rules where id = $1", [theirs]))[0].conditions).toEqual({ category: "Press" });
    expect((await call(one.PATCH, { method: "PATCH", params: { id }, body: {} })).status).toBe(400);
    const refused = await call(one.DELETE, { method: "DELETE", params: { id } });
    expect(refused).toMatchObject({ status: 409, json: { error: expect.stringContaining("Press rule") } });
  });

  it("assigns only the caller's senders, to the caller's categories", async () => {
    const mine = await addSender("ann@shop.test");
    const theirs = await addSender("bob@else.test", OTHER);
    const team = (await named("Team")).id;
    const foreign = (await named("Team", "other")).id;
    expect((await call(assign.POST, { body: { senderIds: [mine, theirs], categoryId: team } })).json).toMatchObject({ changed: 1 });
    expect(await named("Team")).toMatchObject({ senders: 1, recent: 1 });
    expect(await db.query("select 1 from sender_category_assignments where sender_id = $1", [theirs])).toHaveLength(0);
    expect((await call(assign.POST, { body: { senderIds: [theirs], categoryId: team } })).status).toBe(404);
    expect((await call(assign.POST, { body: { senderIds: [mine], categoryId: foreign } })).status).toBe(404);
    expect((await call(assign.POST, { body: { senderIds: [], categoryId: team } })).status).toBe(400);
    expect((await call(sender.GET, { params: { id: mine } })).json.sender.category).toMatchObject({ name: "Team", source: "user" });
    await call(assign.POST, { body: { senderIds: [mine], categoryId: null } });
    expect((await call(sender.GET, { params: { id: mine } })).json.sender.category).toMatchObject({ name: null, source: "user" });
    await call(assign.POST, { body: { senderIds: [mine], release: true } });
    expect((await call(sender.GET, { params: { id: mine } })).json.sender.category).toBeNull();
  });

  it("merges only within one mailbox", async () => {
    const id = (await named("Team")).id;
    const into = (await named("Personal")).id;
    const foreign = (await named("Personal", "other")).id;
    expect((await call(merge.POST, { params: { id }, body: { into: foreign } })).status).toBe(404);
    expect((await call(merge.POST, { as: "other", params: { id }, body: { into: foreign } })).status).toBe(404);
    expect((await call(merge.POST, { params: { id }, body: { into: id } })).status).toBe(400);
    expect((await call(merge.POST, { params: { id }, body: { into } })).status).toBe(200);
    expect(await named("Team")).toBeUndefined();
    expect(await named("Team", "other")).toBeDefined();
  });

  it("queues one run at a time and saves the automatic setting", async () => {
    expect((await call(runs.POST, { body: { scope: "uncategorised" } })).status).toBe(409);
    await addSender("ann@shop.test");
    expect((await call(runs.POST, { body: { scope: "everything" } })).status).toBe(400);
    const run = await call(runs.POST, { body: { scope: "uncategorised" } });
    expect(run.json).toMatchObject({ ok: true, total: 1 });
    expect(await jobsOfType(db, "categories-run")).toMatchObject([{ payload: { accountId: ACCOUNT, runId: run.json.id } }]);
    expect((await call(runs.POST, { body: { scope: "uncategorised" } })).status).toBe(409);
    expect((await call(settings.PUT, { method: "PUT", body: { autoNew: "yes" } })).status).toBe(400);
    expect((await call(settings.PUT, { method: "PUT", body: { autoNew: true } })).status).toBe(200);
    expect(await db.query("select mail_account_id from sender_category_settings where auto_new")).toEqual([{ mail_account_id: ACCOUNT }]);
  });

  it("decides the caller's own suggestions, and counts them in the sidebar", async () => {
    const senderId = await addSender("ann@shop.test");
    const categoryId = (await named("Suppliers")).id;
    await db.query("insert into sender_category_suggestions (id, mail_account_id, sender_id, category_id, confidence) values ('g1', $1, $2, $3, 0.6)", [ACCOUNT, senderId, categoryId]);
    expect((await navBadges(ACCOUNT, db)).categorySuggestions?.count).toBe(1);
    expect((await navBadges(OTHER, db)).categorySuggestions?.count).toBe(0);
    expect((await call(suggestions.POST, { as: "other", body: { ids: ["g1"], decision: "accept" } })).status).toBe(404);
    expect((await call(suggestions.POST, { body: { ids: ["g1"], decision: "maybe" } })).status).toBe(400);
    expect((await call(suggestions.POST, { body: { ids: ["g1"], decision: "accept" } })).json).toMatchObject({ changed: 1 });
    expect(await named("Suppliers")).toMatchObject({ senders: 1 });
  });

  it("lets a rule set a category", async () => {
    const made = await call(rules.POST, { body: { name: "Sort", conditions: { subject: "invoice" }, actions: [{ type: "set_category", params: { category: "Suppliers" } }] } });
    expect(made.status).toBe(200);
    expect((await db.query("select actions from rules where name = 'Sort'"))[0].actions).toEqual([{ type: "set_category", params: { category: "Suppliers" } }]);
  });
});

describe("cold email", () => {
  it("is off until asked for, and keeps its settings in its rule", async () => {
    await addRule(db, ACCOUNT, "Mine");
    expect((await call(cold.GET)).json.filter).toMatchObject({ on: false, exists: false });
    expect((await call(cold.PUT, { method: "PUT", body: { place: "first" } })).status).toBe(409);
    expect((await call(cold.PUT, { method: "PUT", body: { on: true, mode: "delete" } })).status).toBe(400);
    expect((await call(cold.PUT, { method: "PUT", body: { on: true, mode: "ask" } })).json.filter).toMatchObject({ on: true, mode: "ask", place: 2 });
    expect((await call(cold.PUT, { method: "PUT", body: { place: "first" } })).json.filter).toMatchObject({ mode: "ask", place: 1 });
    expect((await call(cold.GET, { as: "other" })).json.filter).toMatchObject({ on: false, exists: false, rules: 0 });
  });

  it("records a correction and queues the undo", async () => {
    const { decisionId, messageId, actionId } = await addAction(db, ACCOUNT, { status: "applied", inverse: { op: "unarchive", messageId: "x" } });
    await db.query(
      "insert into cold_email_checks (id, mail_account_id, message_id, decision_id, sender_email, subject, verdict, decided_by, acted, action_ids) values ('c1', $1, $2, $3, 'sam@pitchly.test', 's', 'cold', 'model', true, $4)",
      [ACCOUNT, messageId, decisionId, [actionId]],
    );
    expect((await call(coldResult.POST, { params: { id: "c1" }, body: { cold: "no" } })).status).toBe(400);
    expect((await call(coldResult.POST, { params: { id: "c1" }, body: { cold: false } })).json).toMatchObject({ ok: true, email: "sam@pitchly.test" });
    expect(await jobsOfType(db, "cold-email-revert")).toMatchObject([{ payload: { accountId: ACCOUNT, email: "sam@pitchly.test" } }]);
    expect((await call(allowed.GET)).json.allowed).toMatchObject([{ email: "sam@pitchly.test", source: "correction" }]);
    expect((await call(allowed.GET, { as: "other" })).json.allowed).toEqual([]);
  });

  it("adds a full address only", async () => {
    expect((await call(allowed.POST, { body: { email: "@pitchly.test" } })).status).toBe(400);
    expect((await call(allowed.POST, { body: { email: "Kim@Pitchly.test" } })).json).toMatchObject({ added: true });
    expect((await call(allowed.POST, { body: { email: "kim@pitchly.test" } })).json).toMatchObject({ added: false });
  });
});
